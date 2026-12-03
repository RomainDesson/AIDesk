import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { findLinks, linkifyTree, safeUrl, type LinkTargets } from './linkify.ts';

const TARGETS: LinkTargets = {
    jiraSiteUrl: 'https://acme.atlassian.net',
    homeDir: '/home/dev',
    cwd: '~/code/hive-desk',
    repo: 'acme/app',
};

/** Each link as `text → href`, easier to read in a failure than offsets. */
const linksIn = (text: string, targets: LinkTargets = TARGETS) =>
    findLinks(text, targets).map(({ start, end, href }) => `${text.slice(start, end)} → ${href}`);

describe('auto-links in agent text', () => {
    describe('Jira tickets', () => {
        it('should link a ticket key to the configured Jira site', () => {
            // Given
            const text = 'Done for ABC-8150, see the PR.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['ABC-8150 → https://acme.atlassian.net/browse/ABC-8150']);
        });

        it('should leave standards and CVEs alone', () => {
            // Given
            const text = 'Fixes CVE-2024-1234, keeps UTF-8 and SHA-256 hashes.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, []);
        });

        it('should not link keys when no Jira site is known', () => {
            // Given
            const text = 'ABC-8150';

            // When
            const links = linksIn(text, { ...TARGETS, jiraSiteUrl: undefined });

            // Then
            assert.deepEqual(links, []);
        });
    });

    describe('pull requests', () => {
        it('should link owner/repo#123 to GitHub', () => {
            // Given
            const text = 'Opened dev/aidesk#12.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['dev/aidesk#12 → https://github.com/dev/aidesk/pull/12']);
        });

        it("should link a bare #123 to the worker's repo", () => {
            // Given
            const text = 'PR #10456 is green.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['#10456 → https://github.com/acme/app/pull/10456']);
        });

        it('should leave a bare #123 alone when the repo is unknown', () => {
            // Given
            const text = 'PR #10456 is green.';

            // When
            const links = linksIn(text, { ...TARGETS, repo: undefined });

            // Then
            assert.deepEqual(links, []);
        });

        it('should not read HTML entities or words as PR numbers', () => {
            // Given
            const text = 'A&#39;s item#2 and #12abc';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, []);
        });
    });

    describe('URLs', () => {
        it('should keep the closing punctuation out of a URL', () => {
            // Given
            const text = 'See https://github.com/acme/app/pull/10456.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['https://github.com/acme/app/pull/10456 → https://github.com/acme/app/pull/10456']);
        });

        it('should not link a ticket key or a path inside a URL', () => {
            // Given
            const text = 'https://acme.atlassian.net/browse/ABC-8150';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, [`${text} → ${text}`]);
        });
    });

    describe('file paths', () => {
        it('should open an absolute path at its line in VS Code', () => {
            // Given
            const text = 'Changed /home/dev/code/hive-desk/src/web/App.tsx:42 only.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, [
                '/home/dev/code/hive-desk/src/web/App.tsx:42 → vscode://file/home/dev/code/hive-desk/src/web/App.tsx:42',
            ]);
        });

        it('should expand a home path', () => {
            // Given
            const text = 'Stored in ~/.hive-desk/features.json.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['~/.hive-desk/features.json → vscode://file/home/dev/.hive-desk/features.json']);
        });

        it("should resolve a relative path against the worker's folder, keeping the start line of a range", () => {
            // Given
            const text = 'See src/web/../core/paths.ts:12-20, then ./README.md';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, [
                'src/web/../core/paths.ts:12-20 → vscode://file/home/dev/code/hive-desk/src/core/paths.ts:12',
                './README.md → vscode://file/home/dev/code/hive-desk/README.md',
            ]);
        });

        it('should encode accents in the editor URL', () => {
            // Given
            const text = '/home/dev/Desktop/é.md';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, ['/home/dev/Desktop/é.md → vscode://file/home/dev/Desktop/%C3%A9.md']);
        });

        it('should leave relative paths alone without a folder to resolve them', () => {
            // Given
            const text = 'See src/web/App.tsx';

            // When
            const links = linksIn(text, { ...TARGETS, cwd: undefined });

            // Then
            assert.deepEqual(links, []);
        });

        it('should not take folders, routes, numbers, domains or package names for files', () => {
            // Given
            const text = 'In ~/code/hive-desk, GET /api/workers, 1.5/2.5, github.com/a/b.js, react-dom/client and and/or.';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, []);
        });

        it('should link the whole path when it names a ticket', () => {
            // Given
            const text = '~/.claude/features/pay/ABC-8150.md';

            // When
            const links = linksIn(text);

            // Then
            assert.deepEqual(links, [`${text} → vscode://file/home/dev/.claude/features/pay/ABC-8150.md`]);
        });
    });

    describe('allowed URLs', () => {
        it('should keep web, mail, relative and VS Code file links', () => {
            // Given
            const urls = ['https://github.com', 'http://127.0.0.1:4317', 'mailto:a@b.c', '/workers/w1', '#top', 'vscode://file/home/dev/a.ts:3'];

            // When
            const kept = urls.map(safeUrl);

            // Then
            assert.deepEqual(kept, urls);
        });

        it('should drop scripts, data and other app links, however they are written', () => {
            // Given
            const urls = [
                'javascript:alert(1)',
                'JavaScript:alert(1)',
                'java\nscript:alert(1)',
                ' javascript:alert(1)',
                'data:text/html,<script>alert(1)</script>',
                'vscode://vscode.git/clone?url=https://evil.example',
                'file:///etc/passwd',
            ];

            // When
            const kept = urls.map(safeUrl);

            // Then
            assert.deepEqual(kept, urls.map(() => undefined));
        });
    });

    describe('markdown tree', () => {
        const text = (value: string) => ({ type: 'text', value });

        it('should split a text node around its links', () => {
            // Given
            const tree = { type: 'root', children: [{ type: 'paragraph', children: [text('Fixed ABC-8150 in #10456.')] }] };

            // When
            linkifyTree(tree, TARGETS);

            // Then
            assert.deepEqual(tree.children[0]?.children, [
                text('Fixed '),
                { type: 'link', url: 'https://acme.atlassian.net/browse/ABC-8150', children: [text('ABC-8150')] },
                text(' in '),
                { type: 'link', url: 'https://github.com/acme/app/pull/10456', children: [text('#10456')] },
                text('.'),
            ]);
        });

        it('should wrap a code span that is exactly a path, and leave a command quoting one as code', () => {
            // Given
            const path = { type: 'inlineCode', value: 'src/web/App.tsx:42' };
            const command = { type: 'inlineCode', value: 'npm test src/web/App.tsx' };
            const tree = { type: 'root', children: [{ type: 'paragraph', children: [path, text(' '), command] }] };

            // When
            linkifyTree(tree, TARGETS);

            // Then
            assert.deepEqual(tree.children[0]?.children, [
                { type: 'link', url: 'vscode://file/home/dev/code/hive-desk/src/web/App.tsx:42', children: [path] },
                text(' '),
                command,
            ]);
        });

        it('should leave existing links and code blocks untouched', () => {
            // Given
            const link = { type: 'link', url: 'https://example.com', children: [text('ABC-8150')] };
            const block = { type: 'code', value: 'ABC-8150 src/web/App.tsx' };
            const tree = { type: 'root', children: [{ type: 'paragraph', children: [link] }, block] };
            const before = structuredClone(tree);

            // When
            linkifyTree(tree, TARGETS);

            // Then
            assert.deepEqual(tree, before);
        });
    });
});
