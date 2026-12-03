import { open, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { DocContent, DocEntry, DocKind } from '../shared/types.ts';
import { expandHome, isInside } from './paths.ts';
import { extractTicketKeys } from './ticketKeys.ts';

const MAX_DEPTH = 5;
const MAX_ENTRIES = 1_000;
export const MAX_TEXT_BYTES = 1_000_000;

const MARKDOWN = new Set(['.md', '.mdx', '.markdown']);
const TEXT = new Set(['.txt', '.json', '.yaml', '.yml', '.csv', '.html', '.ts', '.tsx', '.js', '.scala', '.sql', '.log']);
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']);

export const IMAGE_TYPES: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
};

export const docKind = (file: string): DocKind => {
    const extension = path.extname(file).toLowerCase();
    if (MARKDOWN.has(extension)) {
        return 'markdown';
    }
    if (TEXT.has(extension)) {
        return 'text';
    }
    if (IMAGE.has(extension)) {
        return 'image';
    }
    return 'other';
};

const CONTEXT_FILES = ['CONTEXT.md', 'README.md'];

/** Lists the folder recursively (hidden files skipped), newest first within each directory. */
export const listDocs = async (folder: string): Promise<DocEntry[]> => {
    const root = await realpath(expandHome(folder));
    const entries: DocEntry[] = [];

    const walk = async (directory: string, depth: number) => {
        if (depth > MAX_DEPTH || entries.length >= MAX_ENTRIES) {
            return;
        }
        const children = await readdir(directory, { withFileTypes: true });
        for (const child of children) {
            if (child.name.startsWith('.') || entries.length >= MAX_ENTRIES) {
                continue;
            }
            const absolute = path.join(directory, child.name);
            if (child.isDirectory()) {
                await walk(absolute, depth + 1);
            } else if (child.isFile()) {
                const info = await stat(absolute);
                const relative = path.relative(root, absolute).split(path.sep).join('/');
                entries.push({
                    path: relative,
                    size: info.size,
                    modifiedAt: info.mtimeMs,
                    kind: docKind(child.name),
                    ticketKey: extractTicketKeys(path.basename(child.name))[0],
                });
            }
        }
    };

    await walk(root, 0);
    return entries.sort((a, b) => a.path.localeCompare(b.path));
};

/**
 * Resolves a relative path inside the feature folder.
 * Symlinks are resolved first so nothing outside the folder can be reached.
 */
export const resolveDocPath = async (folder: string, relative: string) => {
    const root = await realpath(expandHome(folder));
    const candidate = path.resolve(root, relative);
    if (!isInside(root, candidate)) {
        throw new Error('Path is outside the feature folder');
    }
    const resolved = await realpath(candidate);
    if (!isInside(root, resolved) || resolved === root) {
        throw new Error('Path is outside the feature folder');
    }
    return resolved;
};

export const readDoc = async (folder: string, relative: string): Promise<DocContent> => {
    const file = await resolveDocPath(folder, relative);
    const kind = docKind(file);
    if (kind === 'image' || kind === 'other') {
        return { path: relative, kind, content: '', truncated: false };
    }
    const handle = await open(file, 'r');
    try {
        const { size } = await handle.stat();
        const length = Math.min(size, MAX_TEXT_BYTES);
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, 0);
        return { path: relative, kind, content: buffer.toString('utf8'), truncated: size > MAX_TEXT_BYTES };
    } finally {
        await handle.close();
    }
};

export const findContextDoc = (docs: DocEntry[]) =>
    CONTEXT_FILES.map((name) => docs.find((doc) => doc.path === name)).find(Boolean);

/** "EPIC **ABC-123**" or "Epic: ABC-123" in CONTEXT.md. A suggestion only: the user confirms it. */
export const guessEpicKey = (context: string) =>
    /\bepic\b[^A-Z\n]{0,12}([A-Z][A-Z0-9_]+-\d+)/i.exec(context)?.[1];

/** First markdown heading, without a trailing "— Context". */
export const guessFeatureName = (context: string) =>
    /^#\s+(.+)$/m
        .exec(context)?.[1]
        ?.replace(/\s*[—-]\s*context\s*$/i, '')
        .trim();
