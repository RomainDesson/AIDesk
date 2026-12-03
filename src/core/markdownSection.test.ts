import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { markdownSection, readMarkdownSection } from './markdownSection.ts';

const DECISIONS = 'Decisions that need the user';

let root: string;

beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-markdown-section-'));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('markdown section', () => {
    describe('extracting a section', () => {
        it('should give the text under the heading, up to the next ## heading', () => {
            // Given
            const text = [
                '# Personal coding conventions',
                '',
                '## Git',
                '',
                '- Ask which branch is the target before a merge.',
                '',
                '## Decisions that need the user',
                '',
                'Stop before any of these decisions and let the user decide:',
                '',
                '- **Customers:** an API change; a migration.',
                '- **Code quality:** a new dependency; a workaround.',
                '',
                '## Documentation',
                '',
                '- Co-locate the docs with the code.',
            ].join('\n');

            // When
            const section = markdownSection(text, DECISIONS);

            // Then
            assert.equal(
                section,
                [
                    'Stop before any of these decisions and let the user decide:',
                    '',
                    '- **Customers:** an API change; a migration.',
                    '- **Code quality:** a new dependency; a workaround.',
                ].join('\n'),
            );
        });

        it('should give no section when the heading is absent', () => {
            // Given
            const text = ['## Git', '', '- Ask which branch is the target before a merge.', ''].join('\n');

            // When
            const section = markdownSection(text, DECISIONS);

            // Then
            assert.equal(section, undefined);
        });
    });

    describe('reading a section from a file', () => {
        it('should read the section from the file', async () => {
            // Given
            const file = path.join(root, 'CLAUDE.md');
            await writeFile(
                file,
                ['## Git', '', '- Ask which branch is the target.', '', '## Decisions that need the user', '', '- **Customers:** an API change.', ''].join('\n'),
            );

            // When
            const section = await readMarkdownSection(file, DECISIONS);

            // Then
            assert.equal(section, '- **Customers:** an API change.');
        });

        it('should give no section, without an error, when the file is missing', async () => {
            // Given
            const file = path.join(root, 'missing', 'CLAUDE.md');

            // When
            const section = await readMarkdownSection(file, DECISIONS);

            // Then
            assert.equal(section, undefined);
        });

        it('should give no section, without an error, when the file cannot be read for another reason than missing', async () => {
            // Given
            const folder = path.join(root, 'CLAUDE.md');
            await mkdir(folder);

            // When
            const section = await readMarkdownSection(folder, DECISIONS);

            // Then
            assert.equal(section, undefined);
        });
    });
});
