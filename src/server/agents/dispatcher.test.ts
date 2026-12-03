import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import os from 'node:os';
import path from 'node:path';

import { dispatcherStateFile, EXPIRED_CONVERSATION_NOTICE, isNewDay, NEW_DAY_NOTICE, resumeTarget } from './dispatcher.ts';

/** Looks a Claude Code session up like `getSession`: undefined once Claude Code has deleted it. */
const sessionsOnDisk =
    (...ids: string[]) =>
    async (sessionId: string) =>
        ids.includes(sessionId) ? { id: sessionId } : undefined;

describe('dispatcher', () => {
    describe('state file', () => {
        const home = path.join(os.tmpdir(), 'hive-desk-dispatcher-state');

        it('should be dispatcher.json for the Général, as before', () => {
            // Given
            process.env.HIVE_DESK_HOME = home;

            // When
            const file = dispatcherStateFile();

            // Then
            assert.equal(file, path.join(home, 'dispatcher.json'));
        });

        it('should be orchestrators/<slug>.json for a project', () => {
            // Given
            process.env.HIVE_DESK_HOME = home;

            // When
            const file = dispatcherStateFile('bee-hive');

            // Then
            assert.equal(file, path.join(home, 'orchestrators', 'bee-hive.json'));
        });
    });

    describe('resume at start', () => {
        it('should start a new conversation when no session was saved', async () => {
            // Given
            const lookup = sessionsOnDisk('ce7777af-e5f6-4893-9b14-b2a03f926a5c');

            // When
            const target = await resumeTarget(undefined, lookup);

            // Then
            assert.equal(target.sessionId, undefined);
            assert.equal(target.expired, false);
        });

        it('should resume the saved session when it still exists', async () => {
            // Given
            const lookup = sessionsOnDisk('ce7777af-e5f6-4893-9b14-b2a03f926a5c');

            // When
            const target = await resumeTarget('ce7777af-e5f6-4893-9b14-b2a03f926a5c', lookup);

            // Then
            assert.equal(target.sessionId, 'ce7777af-e5f6-4893-9b14-b2a03f926a5c');
            assert.equal(target.expired, false);
        });

        it('should start a new conversation, marked expired, when the saved session is gone', async () => {
            // Given
            const lookup = sessionsOnDisk();

            // When
            const target = await resumeTarget('ce7777af-e5f6-4893-9b14-b2a03f926a5c', lookup);

            // Then
            assert.equal(target.sessionId, undefined);
            assert.equal(target.expired, true);
        });

        it('should resume the saved session as today when the session check fails', async () => {
            // Given
            const lookup = async (): Promise<unknown> => {
                throw new Error('Cannot read the Claude Code sessions');
            };

            // When
            const target = await resumeTarget('ce7777af-e5f6-4893-9b14-b2a03f926a5c', lookup);

            // Then
            assert.equal(target.sessionId, 'ce7777af-e5f6-4893-9b14-b2a03f926a5c');
            assert.equal(target.expired, false);
        });
    });

    describe('expired conversation notice', () => {
        it('should explain in one line that Claude Code deleted the previous conversation', () => {
            // Given
            const expected = 'Conversation précédente expirée (Claude Code efface les sessions de plus de 30 jours) : nouvelle conversation.';

            // When
            const notice = EXPIRED_CONVERSATION_NOTICE;

            // Then
            assert.equal(notice, expected);
        });
    });

    describe('one conversation per day', () => {
        it('should keep the conversation on the day it started', () => {
            // Given
            const startedOn = '2026-12-03';

            // When
            const newDay = isNewDay(startedOn, '2026-12-03');

            // Then
            assert.equal(newDay, false);
        });

        it('should start a new conversation on the first message of another day', () => {
            // Given
            const startedOn = '2026-12-02';

            // When
            const newDay = isNewDay(startedOn, '2026-12-03');

            // Then
            assert.equal(newDay, true);
        });

        it('should tell the Desk with a notice line of its own', () => {
            // Given
            const notice = NEW_DAY_NOTICE;

            // When
            const isLine = typeof notice === 'string' && notice.length > 0 && !notice.includes('\n');

            // Then
            assert.equal(isLine, true);
            assert.notEqual(notice, EXPIRED_CONVERSATION_NOTICE);
        });
    });
});
