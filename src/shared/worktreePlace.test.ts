import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { worktreePlace } from './worktreePlace.ts';

describe('place of a worker folder', () => {
    describe('worktree of a ticket', () => {
        it('should read the ticket of a worktree, without any version', () => {
            // Given
            const cwd = '/home/dev/code/acme-app.worktrees/ABC-12';

            // When
            const place = worktreePlace(cwd);

            // Then
            assert.deepEqual(place, { ticket: 'ABC-12' });
        });

        it('should read the ticket from a sub-folder of a worktree', () => {
            // Given
            const cwd = '/home/dev/code/acme-app.worktrees/ABC-201/frontend/web';

            // When
            const place = worktreePlace(cwd);

            // Then
            assert.deepEqual(place, { ticket: 'ABC-201' });
        });

        it('should read a ~/ path like the absolute path', () => {
            // Given
            const cwd = '~/code/acme-app.worktrees/ABC-12';

            // When
            const place = worktreePlace(cwd);

            // Then
            assert.deepEqual(place, { ticket: 'ABC-12' });
        });
    });

    describe('folder that is not a ticket worktree', () => {
        it('should find nothing for a folder named like the old version folders', () => {
            // Given
            const cwd = '/home/dev/code/Project-57';

            // When
            const place = worktreePlace(cwd);

            // Then
            assert.equal(place, undefined);
        });
    });
});
