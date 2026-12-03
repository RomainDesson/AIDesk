import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AgentState, WorkerInfo } from '../../shared/types.ts';
import { createEventBatcher, formatEventBatch, type WorkerEvent, workerEvent } from './workerEvents.ts';

const worker = (state: AgentState, changes: Partial<WorkerInfo> = {}): WorkerInfo => ({
    kind: 'worker',
    id: 'w00000001',
    title: 'Fix Pay badge tooltip',
    cwd: '~/code/acme-app',
    ticketKeys: ['ABC-6897'],
    model: 'default',
    createdBy: 'dispatcher',
    state,
    pendingPrompts: [],
    lastText: 'Tests are green, committed on hd/ABC-6897.',
    costUsd: 0,
    createdAt: 0,
    lastActivity: 0,
    ...changes,
});

const finished: WorkerEvent = {
    id: 'w00000001',
    title: 'Fix Pay badge tooltip',
    state: 'idle',
    cwd: '~/code/acme-app',
    lastText: 'Tests are green, committed on hd/ABC-6897.',
};

const failed: WorkerEvent = {
    id: 'w00000002',
    title: 'Add Pay column to the alert list',
    state: 'error',
    cwd: '~/code/acme-lib',
    lastText: 'Looking at the failing test.',
};

/** A clock the test moves by hand: timers fire only on `advance`. */
const fakeClock = () => {
    let now = 0;
    let timers: { at: number; callback: () => void }[] = [];
    return {
        setTimer: (callback: () => void, ms: number) => {
            timers.push({ at: now + ms, callback });
        },
        advance: (ms: number) => {
            now += ms;
            const due = timers.filter((timer) => timer.at <= now);
            timers = timers.filter((timer) => timer.at > now);
            due.forEach((timer) => timer.callback());
        },
    };
};

/** A batcher on the fake clock, with a dispatcher whose busy state the test sets. */
const setup = () => {
    const clock = fakeClock();
    const sent: WorkerEvent[][] = [];
    let busy = false;
    const batcher = createEventBatcher({
        windowMs: 20_000,
        setTimer: clock.setTimer,
        isBusy: () => busy,
        send: (events) => {
            sent.push(events);
        },
    });
    return {
        batcher,
        clock,
        sent,
        setBusy: (value: boolean) => {
            busy = value;
        },
    };
};

describe('worker events', () => {
    describe('changes that wake the dispatcher', () => {
        it('should report a finished turn when a running worker goes idle', () => {
            // Given
            const previous = worker('running');

            // When
            const event = workerEvent(previous, worker('idle'));

            // Then
            assert.equal(event?.state, 'idle');
        });

        it('should report a waiting question with the worker, its last message and the question summary', () => {
            // Given
            const previous = worker('running');
            const current = worker('requires_action', {
                pendingPrompts: [
                    { requestId: 'r1', toolName: 'AskUserQuestion', summary: 'AskUserQuestion: Which branch is the target?', needsWorkerView: true },
                ],
            });

            // When
            const event = workerEvent(previous, current);

            // Then
            assert.deepEqual(event, {
                id: 'w00000001',
                title: 'Fix Pay badge tooltip',
                state: 'requires_action',
                cwd: '~/code/acme-app',
                lastText: 'Tests are green, committed on hd/ABC-6897.',
                question: 'AskUserQuestion: Which branch is the target?',
            });
        });

        it('should report a worker that fails', () => {
            // Given
            const previous = worker('running');

            // When
            const event = workerEvent(previous, worker('error'));

            // Then
            assert.equal(event?.state, 'error');
        });

        it('should report a stop nobody asked for', () => {
            // Given
            const previous = worker('running');

            // When
            const event = workerEvent(previous, worker('stopped'));

            // Then
            assert.equal(event?.state, 'stopped');
        });
    });

    describe('changes that stay quiet', () => {
        it('should not report a stop the user or the dispatcher asked for', () => {
            // Given
            const previous = worker('running');

            // When
            const event = workerEvent(previous, worker('stopped'), { stopRequested: true });

            // Then
            assert.equal(event, undefined);
        });

        it('should not report an idle worker that works again', () => {
            // Given
            const previous = worker('idle');

            // When
            const event = workerEvent(previous, worker('running'));

            // Then
            assert.equal(event, undefined);
        });

        it('should not report a worker whose state did not change', () => {
            // Given
            const previous = worker('requires_action');

            // When
            const event = workerEvent(previous, worker('requires_action'));

            // Then
            assert.equal(event, undefined);
        });
    });

    describe('the message for the dispatcher', () => {
        it('should start with the [événements] mark, then one line per event', () => {
            // Given
            // A Claude answer usually spans several lines: the event still fits on one.
            const events = [{ ...finished, lastText: 'Tests are green.\nCommitted on hd/ABC-6897.' }, failed];

            // When
            const lines = formatEventBatch(events).split('\n');

            // Then
            assert.equal(lines.length, 3);
            assert.match(lines[0] ?? '', /^\[événements\]/);
            assert.ok(['w00000001', 'Fix Pay badge tooltip', 'idle'].every((part) => lines[1]?.includes(part)), lines[1]);
            assert.ok(['w00000002', 'Add Pay column to the alert list', 'error'].every((part) => lines[2]?.includes(part)), lines[2]);
        });

        it('should cut the last message to 300 characters', () => {
            // Given
            const event = { ...finished, lastText: 'a'.repeat(400) };

            // When
            const message = formatEventBatch([event]);

            // Then
            assert.ok(message.includes(`${'a'.repeat(299)}…`), message);
        });

        it('should add the summary of the pending question', () => {
            // Given
            const event: WorkerEvent = { ...finished, state: 'requires_action', question: 'AskUserQuestion: Which branch is the target?' };

            // When
            const lines = formatEventBatch([event]).split('\n');

            // Then
            assert.ok(lines[1]?.includes('AskUserQuestion: Which branch is the target?'), lines[1]);
        });
    });

    describe('batches', () => {
        it('should send the events of one 20 s window together', () => {
            // Given
            const { batcher, clock, sent } = setup();
            batcher.push(finished);
            clock.advance(10_000);

            // When
            batcher.push(failed);
            clock.advance(10_000);

            // Then
            assert.deepEqual(sent, [[finished, failed]]);
        });

        it('should hold the batch while the dispatcher is busy, then send it when it is free', () => {
            // Given
            const { batcher, clock, sent, setBusy } = setup();
            setBusy(true);
            batcher.push(finished);
            clock.advance(20_000);
            const sentWhileBusy = [...sent];

            // When
            setBusy(false);
            batcher.dispatcherFree();

            // Then
            assert.deepEqual(sentWhileBusy, []);
            assert.deepEqual(sent, [[finished]]);
        });

        it('should send nothing for a window without events', () => {
            // Given
            const { batcher, clock, sent } = setup();
            batcher.push(finished);
            clock.advance(20_000);

            // When
            clock.advance(20_000);
            batcher.dispatcherFree();

            // Then
            assert.deepEqual(sent, [[finished]]);
        });
    });
});
