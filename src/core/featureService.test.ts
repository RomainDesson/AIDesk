import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { Feature, TicketSummary } from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import { buildTicketIndex, countProgress, createFeatureService, linkSession, titleMatchesFeature } from './featureService.ts';
import type { JiraService } from './jira.ts';
import { createFeature } from './registry.ts';
import type { RawSession } from './sessions.ts';

const feature = (overrides: Partial<Feature>): Feature => ({
    slug: 'pay',
    name: 'Pay Management',
    aliases: ['PAY'],
    epic: 'ABC-5168',
    repos: [],
    artifacts: [],
    sessions: [],
    extraTickets: [],
    archived: false,
    createdAt: '2026-10-14T00:00:00.000Z',
    updatedAt: '2026-10-14T00:00:00.000Z',
    ...overrides,
});

const ticket = (key: string, statusGroup: TicketSummary['statusGroup']): TicketSummary => ({
    key,
    summary: key,
    type: 'Story',
    status: statusGroup,
    statusGroup,
    url: `https://example.atlassian.net/browse/${key}`,
});

const session = (overrides: Partial<RawSession>): RawSession => ({
    id: 's1',
    title: 'session',
    lastModified: 0,
    ticketKeys: [],
    ...overrides,
});

describe('feature service', () => {
    describe('session linking', () => {
        it('should link a session whose branch names a child ticket of the epic', () => {
            // Given
            const features = [feature({})];
            const index = buildTicketIndex(features, new Map([['pay', ['ABC-5567']]]));

            // When
            const linked = linkSession(session({ ticketKeys: ['ABC-5567'] }), features, index);

            // Then
            assert.deepEqual(linked.features, [{ slug: 'pay', reason: 'ticket' }]);
        });

        it('should report a pinned session once, as pinned', () => {
            // Given
            const features = [feature({ sessions: ['s1'] })];
            const index = buildTicketIndex(features, new Map());

            // When
            const linked = linkSession(session({ ticketKeys: ['ABC-5168'] }), features, index);

            // Then
            assert.deepEqual(linked.features, [{ slug: 'pay', reason: 'pinned' }]);
        });

        it('should link through an extra ticket outside the epic', () => {
            // Given
            const features = [feature({ extraTickets: ['ABC-9999'] })];
            const index = buildTicketIndex(features, new Map());

            // When
            const linked = linkSession(session({ ticketKeys: ['ABC-9999'] }), features, index);

            // Then
            assert.deepEqual(linked.features, [{ slug: 'pay', reason: 'ticket' }]);
        });

        it('should leave an unrelated session unlinked', () => {
            // Given
            const features = [feature({})];
            const index = buildTicketIndex(features, new Map([['pay', ['ABC-5567']]]));

            // When
            const linked = linkSession(session({ ticketKeys: ['ABC-1'] }), features, index);

            // Then
            assert.deepEqual(linked.features, []);
        });
    });

    describe('artifact suggestions', () => {
        it('should match an alias as a whole word only', () => {
            // Given
            const pay = feature({});

            // When
            const matches = ['The Pay Module Refactor', 'Payroll digest', 'ABC-5168 · overview'].map((title) =>
                titleMatchesFeature(title, pay),
            );

            // Then
            assert.deepEqual(matches, [true, false, true]);
        });
    });

    describe('progress', () => {
        it('should count tickets per status group', () => {
            // Given
            const tickets = [ticket('A-1', 'done'), ticket('A-2', 'done'), ticket('A-3', 'doing'), ticket('A-4', 'todo')];

            // When
            const progress = countProgress(tickets);

            // Then
            assert.deepEqual(progress, { todo: 1, doing: 1, done: 2, total: 4 });
        });
    });

    describe('my tickets', () => {
        it('should link each ticket to its feature, through its parent when needed, in progress first', async () => {
            // Given
            const home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-mine-'));
            process.env.HIVE_DESK_HOME = home;
            try {
                await createFeature({ slug: 'pay', name: 'Pay Management', epic: 'ABC-5168' });
                const jira = {
                    getEpicTickets: async () => [ticket('ABC-5566', 'done')],
                    getMyOpenTickets: async () => [
                        { ...ticket('ABC-9000', 'todo') },
                        // A brand-new sub-task, not in the cached epic tree yet: its parent is.
                        { ...ticket('ABC-9001', 'doing'), parentKey: 'ABC-5566' },
                        { ...ticket('ABC-5566', 'todo') },
                    ],
                } as unknown as JiraService;
                const service = createFeatureService({ getConfig: async () => ({}) as AppConfig, getJira: async () => jira });

                // When
                const { tickets, jiraError } = await service.myTickets();

                // Then
                assert.equal(jiraError, undefined);
                assert.deepEqual(
                    tickets.map((item) => [item.key, item.features]),
                    [
                        ['ABC-9001', ['pay']],
                        ['ABC-9000', []],
                        ['ABC-5566', ['pay']],
                    ],
                );
            } finally {
                delete process.env.HIVE_DESK_HOME;
                await rm(home, { recursive: true, force: true });
            }
        });

        it('should report a Jira failure', async () => {
            // Given
            const service = createFeatureService({
                getConfig: async () => ({}) as AppConfig,
                getJira: async () => {
                    throw new Error('Jira is not configured');
                },
            });

            // When
            const result = await service.myTickets();

            // Then
            assert.deepEqual(result.tickets, []);
            assert.equal(result.jiraError, 'Jira is not configured');
        });
    });
});
