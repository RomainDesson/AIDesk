import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { splitTicketKeys } from './prTitle.ts';

describe('splitTicketKeys', () => {
    it('should cut the Jira keys out of a PR title', () => {
        // Given
        const title = '(CLONE) [ABC-8670] chore: upgrade d3-color, see ABC-8669';

        // When
        const parts = splitTicketKeys(title);

        // Then
        assert.deepEqual(parts, [
            { text: '(CLONE) [' },
            { text: 'ABC-8670', ticketKey: 'ABC-8670' },
            { text: '] chore: upgrade d3-color, see ' },
            { text: 'ABC-8669', ticketKey: 'ABC-8669' },
        ]);
    });

    it('should leave standards and lowercase words alone', () => {
        // Given
        const title = 'Fix CVE-2024-1234 in acme-57 (UTF-8)';

        // When
        const parts = splitTicketKeys(title);

        // Then
        assert.deepEqual(parts, [{ text: title }]);
    });

    it('should give nothing for an empty title', () => {
        // Given
        const title = '';

        // When
        const parts = splitTicketKeys(title);

        // Then
        assert.deepEqual(parts, []);
    });
});
