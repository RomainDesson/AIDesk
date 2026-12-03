import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { guessEpicKey, guessFeatureName, listDocs, readDoc } from './featureDocs.ts';

let root: string;
let folder: string;

beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-docs-'));
    folder = path.join(root, 'pay');
    await mkdir(path.join(folder, 'PRD'), { recursive: true });
    await writeFile(path.join(folder, 'CONTEXT.md'), '# Pay Feature — Context\n\nEPIC **ABC-5168**, discovery ABD-149.');
    await writeFile(path.join(folder, 'PRD', 'ABC-5567.md'), '# PRD');
    await writeFile(path.join(folder, '.DS_Store'), '');
    await writeFile(path.join(root, 'secret.txt'), 'outside');
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('feature docs', () => {
    describe('listing', () => {
        it('should list files with their kind and ticket key, hidden files skipped', async () => {
            // Given
            const target = folder;

            // When
            const docs = await listDocs(target);

            // Then
            assert.deepEqual(
                docs.map(({ path: p, kind, ticketKey }) => ({ path: p, kind, ticketKey })),
                [
                    { path: 'CONTEXT.md', kind: 'markdown', ticketKey: undefined },
                    { path: 'PRD/ABC-5567.md', kind: 'markdown', ticketKey: 'ABC-5567' },
                ],
            );
        });
    });

    describe('reading', () => {
        it('should read a file inside the folder', async () => {
            // Given
            const relative = 'PRD/ABC-5567.md';

            // When
            const doc = await readDoc(folder, relative);

            // Then
            assert.equal(doc.content, '# PRD');
        });

        it('should refuse a path that climbs out of the folder', async () => {
            // Given
            const relative = '../secret.txt';

            // When
            const attempt = readDoc(folder, relative);

            // Then
            await assert.rejects(attempt, /outside the feature folder/);
        });

        it('should refuse a symlink that points out of the folder', async () => {
            // Given
            await symlink(path.join(root, 'secret.txt'), path.join(folder, 'link.txt'));

            // When
            const attempt = readDoc(folder, 'link.txt');

            // Then
            await assert.rejects(attempt, /outside the feature folder/);
        });
    });

    describe('guessing from CONTEXT.md', () => {
        it('should find the epic key and the feature name', () => {
            // Given
            const context = '# Pay Feature — Context\n\nAcme Pay Management (V1). Premium license. EPIC **ABC-5168**, discovery **ABD-149**.';

            // When
            const guesses = { epic: guessEpicKey(context), name: guessFeatureName(context) };

            // Then
            assert.deepEqual(guesses, { epic: 'ABC-5168', name: 'Pay Feature' });
        });
    });
});
