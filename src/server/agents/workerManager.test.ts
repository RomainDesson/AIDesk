import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { AppConfig } from '../../core/config.ts';
import { loadWorkerRecords, saveWorkerRecords, type WorkerRecord } from '../../core/workersStore.ts';
import { featuresMcpServer } from './featuresMcp.ts';
import { createWorkerManager, modelOptions, workerMcpServers } from './workerManager.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-worker-manager-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

describe('worker manager', () => {
    describe('messages from the dispatcher', () => {
        it('should resume the worker for a message carrying /approve-, like any other message', async () => {
            // Given
            await saveWorkerRecords([
                {
                    id: 'w00000001',
                    title: 'Fix Pay badge tooltip',
                    cwd: home,
                    ticketKeys: [],
                    model: 'default',
                    createdBy: 'dispatcher',
                    createdAt: 1,
                    lastActivity: 1,
                    lastState: 'stopped',
                    costUsd: 0,
                    dismissed: false,
                },
            ]);
            // Resuming a stopped worker reads the config first: stop there, before a Claude process is launched.
            const workers = await createWorkerManager(async () => {
                throw new Error('Resuming the worker');
            });

            // When
            const attempt = workers.send('w00000001', '/approve-design', 'dispatcher');

            // Then
            await assert.rejects(attempt, /Resuming the worker/);
        });
    });

    describe('restart', () => {
        it('should resume at start a worker that was running a minute ago', async () => {
            // Given
            await saveWorkerRecords([
                {
                    id: 'w00000001',
                    title: 'Fix Pay badge tooltip',
                    cwd: home,
                    ticketKeys: [],
                    model: 'default',
                    createdBy: 'dispatcher',
                    createdAt: 1,
                    lastActivity: Date.now() - 60_000,
                    lastState: 'running',
                    costUsd: 0,
                    dismissed: false,
                },
            ]);
            let configReads = 0;

            // When
            // Resuming a worker reads the config first: hold it there, before a Claude process is launched.
            const workers = await createWorkerManager(() => {
                configReads += 1;
                return new Promise<AppConfig>(() => undefined);
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            // Saves into the temp home now, so no delayed save lands after it is removed.
            await workers.stopAll();

            // Then
            assert.equal(configReads, 1);
        });
    });

    describe('expired sessions', () => {
        // Its session was deleted by Claude Code (older than 30 days): the empty Claude Code home below has no session at all.
        const stoppedWorker = (): WorkerRecord => ({
            id: 'w00000001',
            sessionId: 'ce7777af-e5f6-4893-9b14-b2a03f926a5c',
            title: 'Fix Pay badge tooltip',
            cwd: home,
            ticketKeys: ['ABC-6897'],
            model: 'default',
            createdBy: 'dispatcher',
            createdAt: 1,
            lastActivity: 1,
            lastState: 'stopped',
            lastText: 'Done.',
            costUsd: 0.42,
            dismissed: false,
        });

        beforeEach(() => {
            // Claude Code reads its sessions under CLAUDE_CONFIG_DIR: the temp home holds none.
            process.env.CLAUDE_CONFIG_DIR = home;
        });

        afterEach(() => {
            delete process.env.CLAUDE_CONFIG_DIR;
        });

        it('should remove from the board at start a stopped worker whose Claude Code session no longer exists', async () => {
            // Given
            await saveWorkerRecords([stoppedWorker()]);

            // When
            const workers = await createWorkerManager(async () => {
                throw new Error('No worker should start');
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            // Saves into the temp home now, so no delayed save lands after it is removed.
            await workers.stopAll();

            // Then
            assert.deepEqual(
                workers.list().map((worker) => worker.id),
                [],
            );
        });

        it('should keep the expired worker in workers.json, only marked as dismissed', async () => {
            // Given
            const expired = stoppedWorker();
            await saveWorkerRecords([expired]);

            // When
            const workers = await createWorkerManager(async () => {
                throw new Error('No worker should start');
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            // Saves into the temp home now, so no delayed save lands after it is removed.
            await workers.stopAll();

            // Then
            assert.deepEqual(await loadWorkerRecords(), [{ ...expired, dismissed: true }]);
        });
    });

    describe('MCP servers', () => {
        const allModules: AppConfig['modules'] = { jira: true, github: true, features: true, artifacts: true };

        it('should give the worker the features MCP when features is on', () => {
            // Given
            const modules = allModules;

            // When
            const servers = workerMcpServers(modules);

            // Then
            assert.deepEqual(servers, { features: featuresMcpServer() });
        });

        it('should give the worker no features MCP when features is off', () => {
            // Given
            const modules = { ...allModules, features: false };

            // When
            const servers = workerMcpServers(modules);

            // Then
            assert.deepEqual(servers, {});
        });
    });

    describe('model and effort', () => {
        it('should give the SDK query the model and the effort of the worker', () => {
            // Given
            const worker = { model: 'opus', effort: 'high' } as const;

            // When
            const options = modelOptions(worker);

            // Then
            assert.equal(options.model, 'opus');
            assert.equal(options.effort, 'high');
        });
    });
});
