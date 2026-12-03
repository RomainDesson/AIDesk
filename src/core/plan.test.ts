import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { addPlanEntries, loadPlan, type PlanEntry, readyToStart, savePlan } from './plan.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-plan-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

const entry = (ticket: string, overrides: Partial<PlanEntry> = {}): PlanEntry => ({
    ticket,
    base: 'develop',
    branch: `hd/${ticket}`,
    after: [],
    status: 'queued',
    ...overrides,
});

describe('ticket plan', () => {
    describe('storage', () => {
        it('should be empty when there is no plan file', async () => {
            // Given
            await rm(path.join(home, 'plan.json'), { force: true });

            // When
            const plan = await loadPlan();

            // Then
            assert.deepEqual(plan, []);
        });

        it('should give back the saved entries, from plan.json in the data folder', async () => {
            // Given
            const saved = [
                entry('HD-21', { title: 'Reaction rules', status: 'done', workerId: 'w00000001', note: 'Merged.' }),
                entry('HD-22', { after: ['HD-21'] }),
            ];

            // When
            await savePlan(saved);

            // Then
            await assert.doesNotReject(access(path.join(home, 'plan.json')));
            assert.deepEqual(await loadPlan(), saved);
        });
    });

    describe('entries saved with a version', () => {
        it('should still load, without the version', async () => {
            // Given
            const old = { ticket: 'HD-21', version: '5.7', branch: 'hd/HD-21', after: [], status: 'queued' };
            await writeFile(path.join(home, 'plan.json'), JSON.stringify({ version: 1, entries: [old] }));

            // When
            const plan = await loadPlan();

            // Then
            assert.deepEqual(plan, [{ ticket: 'HD-21', branch: 'hd/HD-21', after: [], status: 'queued' }]);
        });
    });

    describe('base of an entry', () => {
        it('should be saved and given back when there is one', async () => {
            // Given
            const saved = [entry('HD-21', { base: 'release/1.2' })];

            // When
            await savePlan(saved);

            // Then
            assert.deepEqual(await loadPlan(), saved);
        });
    });

    describe('plan of a project', () => {
        it('should be stored in plans/<slug>.json in the data folder', async () => {
            // Given
            const saved = [entry('ABC-1', { title: 'Alerts export' })];

            // When
            await savePlan(saved, 'bee-hive');

            // Then
            await assert.doesNotReject(access(path.join(home, 'plans', 'bee-hive.json')));
            assert.deepEqual(await loadPlan('bee-hive'), saved);
        });
    });

    describe('adding entries', () => {
        it('should append the new entries after the existing ones', async () => {
            // Given
            await savePlan([entry('HD-21')]);

            // When
            await addPlanEntries([entry('HD-22', { after: ['HD-21'] }), entry('HD-23', { after: ['HD-22'] })]);

            // Then
            assert.deepEqual(await loadPlan(), [
                entry('HD-21'),
                entry('HD-22', { after: ['HD-21'] }),
                entry('HD-23', { after: ['HD-22'] }),
            ]);
        });
    });

    describe('what can start now', () => {
        it('should keep the queued tickets whose dependencies are all done', () => {
            // Given
            const plan = [
                entry('HD-20', { status: 'done' }),
                entry('HD-21', { status: 'running', after: ['HD-20'] }),
                entry('HD-22', { after: ['HD-20'] }),
                entry('HD-23', { after: ['HD-20', 'HD-21'] }),
                entry('HD-15'),
            ];

            // When
            const ready = readyToStart(plan);

            // Then
            assert.deepEqual(
                ready.map((item) => item.ticket),
                ['HD-22', 'HD-15'],
            );
        });
    });
});
