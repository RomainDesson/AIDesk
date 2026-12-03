import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractBranchTicketKeys, extractTicketKeys, workerTicketKeys } from './ticketKeys.ts';

describe('ticket keys', () => {
    describe('in branch names', () => {
        it('should find the key of a conventional branch', () => {
            // Given
            const branch = 'feat/ABC-5567/pay-rules-list';

            // When
            const keys = extractBranchTicketKeys(branch);

            // Then
            assert.deepEqual(keys, ['ABC-5567']);
        });

        it('should normalise a lowercase key glued to the description', () => {
            // Given
            const branch = 'fix/abc-567-analyzer-timeout';

            // When
            const keys = extractBranchTicketKeys(branch);

            // Then
            assert.deepEqual(keys, ['ABC-567']);
        });

        it('should not read a word glued to a number as a key', () => {
            // Given
            const branch = 'temp/cve-qa-testing-58';

            // When
            const keys = extractBranchTicketKeys(branch);

            // Then
            assert.deepEqual(keys, []);
        });

        it('should find nothing on a release branch', () => {
            // Given
            const branch = 'release/5.7';

            // When
            const keys = extractBranchTicketKeys(branch);

            // Then
            assert.deepEqual(keys, []);
        });
    });

    describe('in free text', () => {
        it('should only match uppercase keys, once each', () => {
            // Given
            const text = 'Work on ABC-7126 in acme-57, then ABC-7126 again and ABD-149';

            // When
            const keys = extractTicketKeys(text);

            // Then
            assert.deepEqual(keys, ['ABC-7126', 'ABD-149']);
        });
    });

    describe('of a worker', () => {
        it('should find the key in the title', () => {
            // Given
            const title = 'Upgrade uuid to 11.1.1 (ABC-8639)';

            // When
            const keys = workerTicketKeys({ title });

            // Then
            assert.deepEqual(keys, ['ABC-8639']);
        });

        it('should ignore a ticket another worker handles, quoted in the task', () => {
            // Given
            const worker = {
                title: 'Frontend CVE artifact: pick next cheap upgrade',
                task: 'Exclude uuid: it is already being handled in ABC-8639 by another worker.',
            };

            // When
            const keys = workerTicketKeys(worker);

            // Then
            assert.deepEqual(keys, []);
        });

        it('should normalise the given tickets and merge them with the title key', () => {
            // Given
            const worker = { title: 'Fix Pay badge tooltip (ABC-6897)', tickets: ['abc-6897', 'ABC-7000'] };

            // When
            const keys = workerTicketKeys(worker);

            // Then
            assert.deepEqual(keys, ['ABC-6897', 'ABC-7000']);
        });
    });
});
