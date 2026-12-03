import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { configFile, loadConfig, saveConfig } from './config.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-config-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

describe('config', () => {
    describe('jira', () => {
        it('should leave the Jira site URL empty when config.json has none', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({}));

            // When
            const config = await loadConfig();

            // Then
            assert.equal(config.jira.siteUrl, '');
        });
    });

    describe('modules', () => {
        it('should turn every module on when config.json has no modules', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ featuresRoot: '~/notes/features' }));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.modules, { jira: true, github: true, features: true, artifacts: true });
        });

        it('should keep the other modules on when config.json turns only some off', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ modules: { jira: false } }));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.modules, { jira: false, github: true, features: true, artifacts: true });
        });

        it('should read back the modules it saved', async () => {
            // Given
            const modules = { jira: false, github: true, features: false, artifacts: true };

            // When
            await saveConfig({ ...(await loadConfig()), modules });

            // Then
            assert.deepEqual((await loadConfig()).modules, modules);
        });
    });

    describe('roles', () => {
        it('should give each role its default model and effort when config.json has no roles', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({}));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.roles, {
                orchestrator: { model: 'sonnet', effort: 'medium' },
                split: { model: 'opus', effort: 'high' },
                worker: { model: 'sonnet', effort: 'medium' },
                brief: { model: 'haiku', effort: 'low' },
            });
        });

        it('should read back the roles it saved, fable included', async () => {
            // Given
            const roles = {
                orchestrator: { model: 'fable', effort: 'low' },
                split: { model: 'default', effort: 'medium' },
                worker: { model: 'opus', effort: 'high' },
                brief: { model: 'sonnet', effort: 'high' },
            } as const;

            // When
            await saveConfig({ ...(await loadConfig()), roles });

            // Then
            assert.deepEqual((await loadConfig()).roles, roles);
        });

        it('should keep a saved dispatcherModel that differs from the old default as the orchestrator model', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ dispatcherModel: 'opus' }));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.roles.orchestrator, { model: 'opus', effort: 'medium' });
        });

        it('should keep a saved workerModel that differs from the old default as the worker model', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ workerModel: 'opus' }));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.roles.worker, { model: 'opus', effort: 'medium' });
        });

        it('should apply the new worker default when the saved workerModel is the old default', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ workerModel: 'default' }));

            // When
            const config = await loadConfig();

            // Then
            assert.deepEqual(config.roles.worker, { model: 'sonnet', effort: 'medium' });
        });

        it('should not write the legacy dispatcherModel and workerModel back', async () => {
            // Given
            await writeFile(configFile(), JSON.stringify({ dispatcherModel: 'opus', workerModel: 'opus' }));

            // When
            await saveConfig(await loadConfig());

            // Then
            const saved = JSON.parse(await readFile(configFile(), 'utf8')) as Record<string, unknown>;
            assert.equal('dispatcherModel' in saved, false);
            assert.equal('workerModel' in saved, false);
        });
    });
});
