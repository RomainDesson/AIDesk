import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';

import { toRawSession } from './sessions.ts';

const info = (overrides: Partial<SDKSessionInfo>): SDKSessionInfo => ({
    sessionId: 'ce7777af-e5f6-4893-9b14-b2a03f926a5c',
    summary: 'A session',
    lastModified: 0,
    ...overrides,
});

describe('session ticket keys', () => {
    it('should read the keys of a terminal session in its first prompt', () => {
        // Given
        const session = info({ firstPrompt: 'Fix the Pay badge tooltip, see ABC-6897' });

        // When
        const { ticketKeys } = toRawSession(session);

        // Then
        assert.deepEqual(ticketKeys, ['ABC-6897']);
    });

    it("should use a worker's tags instead of the tickets its brief quotes", () => {
        // Given
        const session = info({ firstPrompt: 'Exclude uuid: it is already being handled in ABC-8639 by another worker.' });

        // When
        const { ticketKeys } = toRawSession(session, []);

        // Then
        assert.deepEqual(ticketKeys, []);
    });

    it("should keep the branch key next to a worker's tags", () => {
        // Given
        const session = info({ gitBranch: 'fix/abc-7000-timeout', firstPrompt: 'Unlike ABC-8639, keep the old API' });

        // When
        const { ticketKeys } = toRawSession(session, ['ABC-6897']);

        // Then
        assert.deepEqual(ticketKeys, ['ABC-7000', 'ABC-6897']);
    });
});
