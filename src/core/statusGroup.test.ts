import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_STATUS_PATTERNS } from './config.ts';
import { createStatusGrouper } from './statusGroup.ts';

describe('status grouping with the default patterns', () => {
    const group = createStatusGrouper(DEFAULT_STATUS_PATTERNS);

    it('should put French and English closed statuses in done', () => {
        // Given
        const statuses = ['Terminé(e)', 'Done', 'Closed', 'Annulé'];

        // When
        const groups = statuses.map(group);

        // Then
        assert.deepEqual(groups, ['done', 'done', 'done', 'done']);
    });

    it('should put active statuses in doing', () => {
        // Given
        const statuses = ['En cours', 'In Progress', 'Code Review', 'Bloqué', 'To validate'];

        // When
        const groups = statuses.map(group);

        // Then
        assert.deepEqual(groups, ['doing', 'doing', 'doing', 'doing', 'doing']);
    });

    it('should default everything else to todo', () => {
        // Given
        const statuses = ['À faire', 'Backlog', 'Ready for dev', undefined];

        // When
        const groups = statuses.map(group);

        // Then
        assert.deepEqual(groups, ['todo', 'todo', 'todo', 'todo']);
    });
});
