import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { WorkerInfo } from '../../shared/types.ts';
import { liveStatus } from './liveStatus.ts';

const NOW = Date.parse('2026-10-15T10:00:00Z');

const worker = (overrides: Partial<WorkerInfo>): WorkerInfo => ({
    kind: 'worker',
    id: 'w00000001',
    title: 'Fix Pay tooltip',
    cwd: '~',
    ticketKeys: [],
    model: 'default',
    createdBy: 'dispatcher',
    state: 'running',
    pendingPrompts: [],
    costUsd: 0,
    createdAt: NOW,
    lastActivity: NOW,
    ...overrides,
});

const prompt = (requestId: string) => ({ requestId, toolName: 'Bash', summary: 'Bash: ls', needsWorkerView: false });

describe('live status of a worker chip', () => {
    it('should say "Working" while the worker runs', () => {
        // Given
        const running = worker({ state: 'running' });

        // When
        const status = liveStatus(running, NOW);

        // Then
        assert.deepEqual(status, { key: 'working', label: 'Working', dot: 'running' });
    });

    it('should count the prompts waiting for you, even when the SDK still reports running', () => {
        // Given
        const waiting = worker({ state: 'running', pendingPrompts: [prompt('a'), prompt('b')] });

        // When
        const status = liveStatus(waiting, NOW);

        // Then
        assert.equal(status.key, 'needs-you');
        assert.equal(status.label, 'Needs you (2)');
    });

    it('should say how long ago an idle worker replied', () => {
        // Given
        const idle = worker({ state: 'idle', lastActivity: NOW - 3 * 60_000 });

        // When
        const status = liveStatus(idle, NOW);

        // Then
        assert.equal(status.label, 'Replied · 3m');
    });

    it('should switch to hours after an hour', () => {
        // Given
        const idle = worker({ state: 'idle', lastActivity: NOW - 2 * 3_600_000 });

        // When
        const status = liveStatus(idle, NOW);

        // Then
        assert.equal(status.label, 'Replied · 2h');
    });

    it('should report stopped and error as such', () => {
        // Given
        const stopped = worker({ state: 'stopped' });
        const failed = worker({ state: 'error' });

        // When
        const labels = [liveStatus(stopped, NOW).label, liveStatus(failed, NOW).label];

        // Then
        assert.deepEqual(labels, ['Stopped', 'Error']);
    });
});
