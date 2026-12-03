/** What auto-links need to know: where tickets live, and the folder and repo the text talks about. */
export type LinkTargets = {
    jiraSiteUrl?: string | undefined;
    homeDir?: string | undefined;
    /** Folder that relative paths start from (`~` allowed). */
    cwd?: string | undefined;
    /** GitHub `owner/name` that a bare `#123` refers to. */
    repo?: string | undefined;
};

export type LinkMatch = { start: number; end: number; href: string };

type Rule = { pattern: RegExp; href: (match: RegExpExecArray, targets: LinkTargets) => string | undefined };

const EDITOR_PREFIX = 'vscode://file/';

/** Shaped like Jira keys, but standards and versions: `CVE-2024-1234` must not open Jira. */
const NOT_JIRA = new Set(['AES', 'CVE', 'CWE', 'ECMA', 'ES', 'GPT', 'HTTP', 'ISO', 'MD', 'PEP', 'RFC', 'RSA', 'SHA', 'SSL', 'TLS', 'UTF', 'WCAG']);

/** Letters of any language: file names can have accents. */
const WORD = String.raw`\p{L}\p{N}_`;
/** A file name with an extension (`a.ts`, `CONTEXT.md`), not a dot folder (`.claude`) nor a number (`2.5`). */
const FILE = String.raw`[${WORD}.@+-]*[${WORD}@+-]\.[A-Za-z][A-Za-z0-9]*`;
const DIRS = String.raw`(?:/[${WORD}.@+-]+)*`;
/** Absolute paths only under these roots: `/api/workers` is a route, not a file. */
const ROOTS = String.raw`(?:~|/(?:Users|home|private|tmp|var|opt|etc|Volumes))`;
const RELATIVE = String.raw`(?:\.\.?/)?[${WORD}.@+-]+${DIRS}`;
const PATH = new RegExp(
    String.raw`(?<![${WORD}/.~:@-])(${ROOTS}${DIRS}/${FILE}|${RELATIVE}/${FILE})(?::(\d+)(?:[:-]\d+)?)?(?![${WORD}/])`,
    'gu',
);
/** `github.com/owner/repo` without its scheme reads as a relative path: it is not one. */
const DOMAIN = /^[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;

const pullUrl = (repo: string, number: string | undefined) => `https://github.com/${repo}/pull/${number}`;

const expandHome = (path: string, homeDir: string | undefined) => {
    if (path !== '~' && !path.startsWith('~/')) {
        return path;
    }
    return homeDir ? `${homeDir.replace(/\/+$/, '')}${path.slice(1)}` : undefined;
};

/** Resolves `.` and `..` without node:path (this runs in the browser). */
const normalize = (path: string) => {
    const parts: string[] = [];
    for (const part of path.split('/')) {
        if (part === '..') {
            parts.pop();
        } else if (part && part !== '.') {
            parts.push(part);
        }
    }
    return `/${parts.join('/')}`;
};

const absolutePath = (path: string, { homeDir, cwd }: LinkTargets) => {
    if (path.startsWith('/') || path.startsWith('~')) {
        return expandHome(path, homeDir);
    }
    const base = cwd ? expandHome(cwd, homeDir) : undefined;
    if (!base?.startsWith('/') || DOMAIN.test(path.split('/')[0] ?? '')) {
        return undefined;
    }
    return normalize(`${base}/${path}`);
};

export const editorUrl = (path: string, line?: string) => `vscode://file${encodeURI(path)}${line ? `:${line}` : ''}`;

const RULES: Rule[] = [
    {
        // Ends on a character that cannot close a sentence: "see https://x.y/z." keeps its period out.
        pattern: /\bhttps?:\/\/[^\s<>`"'()[\]{}]*[^\s<>`"'()[\]{}.,;:!?]/g,
        href: (match) => match[0],
    },
    {
        pattern: /(?<![\w/.-])([A-Za-z0-9][\w.-]*\/[\w.-]+)#(\d+)\b/g,
        href: (match) => pullUrl(match[1] ?? '', match[2]),
    },
    {
        pattern: /(?<![\w&#/])#(\d+)(?![\w-])/g,
        href: (match, { repo }) => (repo ? pullUrl(repo, match[1]) : undefined),
    },
    {
        pattern: /\b([A-Z][A-Z0-9_]+)-\d+\b/g,
        href: (match, { jiraSiteUrl }) =>
            jiraSiteUrl && !NOT_JIRA.has(match[1] ?? '') ? `${jiraSiteUrl.replace(/\/+$/, '')}/browse/${match[0]}` : undefined,
    },
    {
        pattern: PATH,
        href: (match, targets) => {
            const path = absolutePath(match[1] ?? '', targets);
            return path ? editorUrl(path, match[2]) : undefined;
        },
    },
];

/** Tickets, PRs, URLs and file paths found in plain text, without overlaps, in reading order. */
export const findLinks = (text: string, targets: LinkTargets): LinkMatch[] => {
    const candidates = RULES.flatMap(({ pattern, href }) =>
        [...text.matchAll(pattern)].flatMap((match) => {
            const url = href(match, targets);
            return url ? [{ start: match.index, end: match.index + match[0].length, href: url }] : [];
        }),
    ).sort((a, b) => a.start - b.start || b.end - a.end);

    const links: LinkMatch[] = [];
    for (const candidate of candidates) {
        if (candidate.start >= (links.at(-1)?.end ?? 0)) {
            links.push(candidate);
        }
    }
    return links;
};

export const isEditorUrl = (url: string) => url.startsWith(EDITOR_PREFIX);

/**
 * Only web pages, mail and files opened in VS Code: no `javascript:`, `data:` or other app links (`vscode://some.extension/…`).
 * Like react-markdown's default, the scheme is whatever comes before the first colon, so `java\nscript:` is refused too.
 */
export const safeUrl = (url: string) => {
    const colon = url.indexOf(':');
    const relative = colon === -1 || [url.indexOf('/'), url.indexOf('?'), url.indexOf('#')].some((index) => index !== -1 && index < colon);
    if (relative || ['http', 'https', 'mailto'].includes(url.slice(0, colon).toLowerCase()) || isEditorUrl(url)) {
        return url;
    }
    return undefined;
};

// ─── Markdown tree (mdast) ──────────────────────────────────────────────

/** The few mdast fields this plugin reads and writes. */
type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

/** Already links, or code blocks: left as they are. */
const SKIPPED = new Set(['link', 'linkReference', 'definition', 'code', 'html']);

const splitText = (node: MdNode, targets: LinkTargets): MdNode[] => {
    const text = node.value ?? '';
    const links = findLinks(text, targets);
    if (links.length === 0) {
        return [node];
    }
    const nodes: MdNode[] = [];
    let cursor = 0;
    for (const { start, end, href } of links) {
        if (start > cursor) {
            nodes.push({ type: 'text', value: text.slice(cursor, start) });
        }
        nodes.push({ type: 'link', url: href, children: [{ type: 'text', value: text.slice(start, end) }] });
        cursor = end;
    }
    if (cursor < text.length) {
        nodes.push({ type: 'text', value: text.slice(cursor) });
    }
    return nodes;
};

/** `` `src/a.ts:12` `` becomes a link when the whole code span is one; a command quoting a path stays code. */
const linkCode = (node: MdNode, targets: LinkTargets): MdNode => {
    const value = node.value ?? '';
    const [link] = findLinks(value, targets);
    const whole = link && link.start === value.length - value.trimStart().length && link.end === value.trimEnd().length;
    return whole ? { type: 'link', url: link.href, children: [node] } : node;
};

export const linkifyTree = (tree: MdNode, targets: LinkTargets) => {
    const walk = (node: MdNode) => {
        if (!node.children || SKIPPED.has(node.type)) {
            return;
        }
        node.children = node.children.flatMap((child) => {
            if (child.type === 'text') {
                return splitText(child, targets);
            }
            if (child.type === 'inlineCode') {
                return [linkCode(child, targets)];
            }
            walk(child);
            return [child];
        });
    };
    walk(tree);
};

/** Remark plugin: links what agents mention in plain text. */
export const remarkLinkify = (targets: LinkTargets) => (tree: MdNode) => linkifyTree(tree, targets);
