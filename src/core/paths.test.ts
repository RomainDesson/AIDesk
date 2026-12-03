import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { appEnv, resolveDataDir } from './paths.ts';

const home = os.homedir();

describe('appEnv', () => {
    it('reads AIDESK_<NAME> first', () => {
        // Given
        const env = { AIDESK_PORT: '4000', HIVE_DESK_PORT: '3000' };

        // When
        const value = appEnv('PORT', env);

        // Then
        assert.equal(value, '4000');
    });

    it('falls back to the old HIVE_DESK_<NAME>', () => {
        // Given
        const env = { HIVE_DESK_PORT: '3000' };

        // When
        const value = appEnv('PORT', env);

        // Then
        assert.equal(value, '3000');
    });
});

describe('resolveDataDir', () => {
    it('uses AIDESK_HOME first', () => {
        // Given
        const env = { AIDESK_HOME: '/data/new', HIVE_DESK_HOME: '/data/old' };

        // When
        const dir = resolveDataDir(env, () => true);

        // Then
        assert.equal(dir, path.resolve('/data/new'));
    });

    it('uses HIVE_DESK_HOME when AIDESK_HOME is not set', () => {
        // Given
        const env = { HIVE_DESK_HOME: '/data/old' };

        // When
        const dir = resolveDataDir(env, () => true);

        // Then
        assert.equal(dir, path.resolve('/data/old'));
    });

    it('keeps ~/.hive-desk when it exists', () => {
        // Given
        const exists = (p: string) => p === path.join(home, '.hive-desk');

        // When
        const dir = resolveDataDir({}, exists);

        // Then
        assert.equal(dir, path.join(home, '.hive-desk'));
    });

    it('uses ~/.aidesk when ~/.hive-desk does not exist', () => {
        // Given
        const exists = () => false;

        // When
        const dir = resolveDataDir({}, exists);

        // Then
        assert.equal(dir, path.join(home, '.aidesk'));
    });
});
