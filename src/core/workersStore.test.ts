import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
    hasExpired,
    loadWorkerRecords,
    restoredState,
    RESUME_AFTER_RESTART_MESSAGE,
    saveWorkerRecords,
    shouldResumeAfterRestart,
    type WorkerRecord,
} from './workersStore.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-workers-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

const record = (overrides: Partial<WorkerRecord>): WorkerRecord => ({
    id: 'w00000001',
    title: 'Fix Pay badge tooltip',
    cwd: '/tmp',
    ticketKeys: ['ABC-6897'],
    model: 'default',
    createdBy: 'dispatcher',
    createdAt: 1,
    lastActivity: 1,
    lastState: 'running',
    costUsd: 0,
    dismissed: false,
    ...overrides,
});

describe('workers store', () => {
    it('should give back what was saved', async () => {
        // Given
        const saved = [record({ sessionId: 'abc', lastText: 'Done.' })];

        // When
        await saveWorkerRecords(saved);

        // Then
        assert.deepEqual(await loadWorkerRecords(), saved);
    });

    it('should mark a worker that was running as stopped after a restart, and keep errors', () => {
        // Given
        const running = record({ lastState: 'requires_action' });
        const failed = record({ lastState: 'error' });

        // When
        const restored = [restoredState(running), restoredState(failed)];

        // Then
        assert.deepEqual(
            restored.map((item) => item.lastState),
            ['stopped', 'error'],
        );
    });

    it('should keep the most recent workers first', async () => {
        // Given
        const older = record({ id: 'w00000001', lastActivity: 1 });
        const newer = record({ id: 'w00000002', lastActivity: 2 });

        // When
        await saveWorkerRecords([older, newer]);

        // Then
        assert.deepEqual(
            (await loadWorkerRecords()).map((item) => item.id),
            ['w00000002', 'w00000001'],
        );
    });

    describe('resume after a restart', () => {
        const MINUTE = 60_000;
        const now = Date.UTC(2026, 11, 3, 12);

        it('should resume a worker that was running, starting or waiting for an answer less than an hour ago', () => {
            // Given
            const interrupted = (['running', 'starting', 'requires_action'] as const).map((lastState) =>
                record({ lastState, lastActivity: now - 5 * MINUTE }),
            );

            // When
            const resumed = interrupted.map((item) => shouldResumeAfterRestart(item, now));

            // Then
            assert.deepEqual(resumed, [true, true, true]);
        });

        it('should not resume a worker whose last activity is more than an hour old', () => {
            // Given
            const old = (['running', 'starting', 'requires_action'] as const).map((lastState) =>
                record({ lastState, lastActivity: now - 120 * MINUTE }),
            );

            // When
            const resumed = old.map((item) => shouldResumeAfterRestart(item, now));

            // Then
            assert.deepEqual(resumed, [false, false, false]);
        });

        it('should not resume a worker that was idle, stopped or failed', () => {
            // Given
            const settled = (['idle', 'stopped', 'error'] as const).map((lastState) =>
                record({ lastState, lastActivity: now - 5 * MINUTE }),
            );

            // When
            const resumed = settled.map((item) => shouldResumeAfterRestart(item, now));

            // Then
            assert.deepEqual(resumed, [false, false, false]);
        });

        it('should never resume a worker removed from the board', () => {
            // Given
            const dismissed = record({ lastState: 'running', lastActivity: now - 5 * MINUTE, dismissed: true });

            // When
            const resumed = shouldResumeAfterRestart(dismissed, now);

            // Then
            assert.equal(resumed, false);
        });

        it('should ask the resumed worker to pick up where it left off', () => {
            // Given
            const expected =
                "AIDesk a redémarré pendant que tu travaillais. Reprends où tu en étais ; si tu attendais une réponse de l'utilisateur, repose ta question.";

            // When
            const message = RESUME_AFTER_RESTART_MESSAGE;

            // Then
            assert.equal(message, expected);
        });

        it('should still restore a worker cut off a moment ago as stopped, without changing its fields', () => {
            // Given
            const interrupted = record({ lastState: 'running', lastActivity: now - 5 * MINUTE });

            // When
            const restored = restoredState(interrupted);

            // Then
            assert.deepEqual(restored, { ...interrupted, lastState: 'stopped' });
        });
    });

    describe('expired sessions', () => {
        const MINUTE = 60_000;
        const now = Date.UTC(2026, 11, 3, 12);
        const sessionId = 'ce7777af-e5f6-4893-9b14-b2a03f926a5c';

        it('should not expire a worker whose session still exists', () => {
            // Given
            const stopped = record({ sessionId, lastState: 'stopped' });
            const sessionExists = true;

            // When
            const expired = hasExpired(stopped, sessionExists, now);

            // Then
            assert.equal(expired, false);
        });

        it('should not expire a worker that has no session yet', () => {
            // Given
            const withoutSession = record({ sessionId: undefined, lastState: 'stopped' });
            const sessionExists = false;

            // When
            const expired = hasExpired(withoutSession, sessionExists, now);

            // Then
            assert.equal(expired, false);
        });

        it('should never expire a worker that resumes after the restart, even when its session is not found', () => {
            // Given
            const interrupted = record({ sessionId, lastState: 'running', lastActivity: now - 5 * MINUTE });
            const sessionExists = false;

            // When
            const expired = hasExpired(interrupted, sessionExists, now);

            // Then
            assert.equal(expired, false);
        });
    });
});
