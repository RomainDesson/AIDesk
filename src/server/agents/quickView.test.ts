import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { StoredBrief } from '../../core/briefsStore.ts';
import type { AppConfig } from '../../core/config.ts';
import type { TranscriptMessage, WorkerInfo } from '../../shared/types.ts';
import { createQuickView } from './quickView.ts';

const worker: WorkerInfo = {
    kind: 'worker',
    id: 'w00000001',
    sessionId: 'session-1',
    title: 'Fix Pay badge tooltip',
    cwd: '~/code/acme-app',
    ticketKeys: [],
    model: 'default',
    createdBy: 'dispatcher',
    state: 'idle',
    pendingPrompts: [],
    costUsd: 0,
    createdAt: 0,
    lastActivity: 0,
};

const said = (uuid: string, text: string): TranscriptMessage => ({ uuid, role: 'assistant', parentToolUseId: null, blocks: [{ kind: 'text', text }] });

/** A quick view over a fake transcript, a fake brief writer that counts its calls, and an in-memory store. */
const setup = (initial: TranscriptMessage[]) => {
    let transcript = initial;
    let writes = 0;
    const briefs = new Map<string, StoredBrief>();
    const quickView = createQuickView({
        workers: { get: () => worker },
        getConfig: async () => ({}) as AppConfig,
        readTranscript: async () => transcript,
        write: async () => {
            writes += 1;
            await new Promise((resolve) => setTimeout(resolve, 10));
            return { markdown: `**Status:** brief #${writes}`, model: 'claude-sonnet-5-5', costUsd: 0.01 };
        },
        store: { get: async (id) => briefs.get(id), save: async (brief) => void briefs.set(brief.workerId, brief) },
    });
    return {
        quickView,
        grow: (next: TranscriptMessage) => {
            transcript = [...transcript, next];
        },
        writes: () => writes,
    };
};

describe('worker quick view', () => {
    it('should be stale when the worker has a transcript but no brief yet', async () => {
        // Given
        const { quickView } = setup([said('a', 'Working on it.')]);

        // When
        const view = await quickView.view('w00000001');

        // Then
        assert.equal(view.stale, true);
        assert.equal(view.brief, undefined);
        assert.equal(view.facts.lastAnswer, 'Working on it.');
    });

    it('should not write anything for a worker that has not started', async () => {
        // Given
        const { quickView, writes } = setup([]);

        // When
        const view = await quickView.refresh('w00000001');

        // Then
        assert.equal(view.stale, false);
        assert.equal(writes(), 0);
    });

    it('should write once, then serve the cached brief until the worker does something new', async () => {
        // Given
        const { quickView, grow, writes } = setup([said('a', 'Working on it.')]);
        await quickView.refresh('w00000001');

        // When
        const unchanged = await quickView.refresh('w00000001');
        grow(said('b', 'Done.'));
        const afterNewWork = await quickView.view('w00000001');

        // Then
        assert.equal(writes(), 1);
        assert.equal(unchanged.stale, false);
        assert.equal(unchanged.brief?.markdown, '**Status:** brief #1');
        assert.equal(afterNewWork.stale, true);
    });

    it('should write a single brief when the panel is opened twice at once', async () => {
        // Given
        const { quickView, writes } = setup([said('a', 'Working on it.')]);

        // When
        await Promise.all([quickView.refresh('w00000001'), quickView.refresh('w00000001')]);

        // Then
        assert.equal(writes(), 1);
    });

    it('should rewrite a fresh brief when forced', async () => {
        // Given
        const { quickView, writes } = setup([said('a', 'Working on it.')]);
        await quickView.refresh('w00000001');

        // When
        const forced = await quickView.refresh('w00000001', true);

        // Then
        assert.equal(writes(), 2);
        assert.equal(forced.brief?.markdown, '**Status:** brief #2');
    });
});
