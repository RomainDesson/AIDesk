import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRepoLookup, parseGithubRepo } from './gitRepo.ts';

describe('GitHub repo of a folder', () => {
    describe('reading the origin remote', () => {
        it('should read an SSH remote', () => {
            // Given
            const remote = 'git@github.com:acme/app.git\n';

            // When
            const repo = parseGithubRepo(remote);

            // Then
            assert.equal(repo, 'acme/app');
        });

        it('should read an HTTPS remote, with or without .git', () => {
            // Given
            const remotes = ['https://github.com/dev/aidesk.git', 'https://github.com/dev/aidesk'];

            // When
            const repos = remotes.map(parseGithubRepo);

            // Then
            assert.deepEqual(repos, ['dev/aidesk', 'dev/aidesk']);
        });

        it('should read an ssh:// remote', () => {
            // Given
            const remote = 'ssh://git@github.com/acme/lib.git';

            // When
            const repo = parseGithubRepo(remote);

            // Then
            assert.equal(repo, 'acme/lib');
        });

        it('should ignore remotes that are not on GitHub', () => {
            // Given
            const remote = 'git@gitlab.com:team/project.git';

            // When
            const repo = parseGithubRepo(remote);

            // Then
            assert.equal(repo, undefined);
        });
    });

    describe('background lookup', () => {
        it('should answer undefined first, then the repo once found, looking each folder up once', async () => {
            // Given
            const looked: string[] = [];
            let found = 0;
            const repoOf = createRepoLookup(
                () => found++,
                async (cwd) => {
                    looked.push(cwd);
                    return 'acme/app';
                },
            );

            // When
            const first = repoOf('/repo');
            await new Promise((resolve) => setImmediate(resolve));
            const second = repoOf('/repo');

            // Then
            assert.equal(first, undefined);
            assert.equal(second, 'acme/app');
            assert.deepEqual(looked, ['/repo']);
            assert.equal(found, 1);
        });

        it('should not signal anything for a folder without a GitHub remote', async () => {
            // Given
            let found = 0;
            const repoOf = createRepoLookup(
                () => found++,
                async () => undefined,
            );

            // When
            repoOf('/not-a-repo');
            await new Promise((resolve) => setImmediate(resolve));

            // Then
            assert.equal(repoOf('/not-a-repo'), undefined);
            assert.equal(found, 0);
        });
    });
});
