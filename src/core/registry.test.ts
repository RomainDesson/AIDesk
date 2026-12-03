import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
    createFeature,
    deleteFeature,
    listFeatures,
    matchFeature,
    registryFile,
    setArtifactLinked,
    setSessionPinned,
    updateFeature,
} from './registry.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-registry-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

const pay = { slug: 'pay', name: 'Pay Management', aliases: ['PAY'], epic: 'abc-5168', folder: '~/.claude/features/pay' };

describe('feature registry', () => {
    describe('creation', () => {
        it('should store a feature with an uppercased epic and empty link lists', async () => {
            // Given
            const input = pay;

            // When
            const created = await createFeature(input);

            // Then
            assert.equal(created.epic, 'ABC-5168');
            assert.deepEqual(created.sessions, []);
            assert.deepEqual(created.artifacts, []);
            assert.equal((await listFeatures()).length, 1);
        });

        it('should refuse a duplicate slug', async () => {
            // Given
            await createFeature(pay);

            // When
            const attempt = createFeature({ ...pay, name: 'Other' });

            // Then
            await assert.rejects(attempt, /already exists/);
        });

        it('should refuse an epic that is not a Jira key', async () => {
            // Given
            const input = { ...pay, epic: 'not a key' };

            // When
            const attempt = createFeature(input);

            // Then
            await assert.rejects(attempt);
        });

        it('should write the registry file with owner-only permissions', async () => {
            // Given
            await createFeature(pay);

            // When
            const { mode } = await import('node:fs/promises').then((fs) => fs.stat(registryFile()));

            // Then
            assert.equal(mode & 0o777, 0o600);
        });
    });

    describe('updates', () => {
        it('should clear the epic when the patch sends a blank value', async () => {
            // Given
            await createFeature(pay);

            // When
            const updated = await updateFeature('pay', { epic: '' });

            // Then
            assert.equal(updated.epic, undefined);
            assert.doesNotMatch(await readFile(registryFile(), 'utf8'), /ABC-5168/);
        });

        it('should keep fields absent from the patch', async () => {
            // Given
            await createFeature(pay);

            // When
            const updated = await updateFeature('pay', { name: 'Pay v1' });

            // Then
            assert.equal(updated.name, 'Pay v1');
            assert.equal(updated.epic, 'ABC-5168');
        });

        it('should not lose concurrent pins', async () => {
            // Given
            await createFeature(pay);

            // When
            await Promise.all(['a', 'b', 'c', 'd'].map((id) => setSessionPinned('pay', id, true)));

            // Then
            const [feature] = await listFeatures();
            assert.deepEqual([...(feature?.sessions ?? [])].sort(), ['a', 'b', 'c', 'd']);
        });

        it('should unlink an artifact', async () => {
            // Given
            await createFeature(pay);
            await setArtifactLinked('pay', 'https://claude.ai/artifact/abc', true);

            // When
            const updated = await setArtifactLinked('pay', 'https://claude.ai/artifact/abc', false);

            // Then
            assert.deepEqual(updated.artifacts, []);
        });

        it('should delete a feature', async () => {
            // Given
            await createFeature(pay);

            // When
            await deleteFeature('pay');

            // Then
            assert.deepEqual(await listFeatures(), []);
        });
    });

    describe('matching a reference', () => {
        it('should resolve slug, name, alias and epic, case-insensitively', async () => {
            // Given
            const features = [await createFeature(pay)];

            // When
            const references = ['pay', 'pay management', 'feature PAY', 'abc-5168'].map(
                (reference) => matchFeature(features, reference)?.slug,
            );

            // Then
            assert.deepEqual(references, ['pay', 'pay', 'pay', 'pay']);
        });

        it('should return nothing for an unknown reference', async () => {
            // Given
            const features = [await createFeature(pay)];

            // When
            const match = matchFeature(features, 'time metrics');

            // Then
            assert.equal(match, undefined);
        });
    });
});
