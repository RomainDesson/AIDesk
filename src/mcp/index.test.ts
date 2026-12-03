import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { configFile, type AppConfig } from '../core/config.ts';
import { featuresMcpCommand } from '../server/agents/featuresMcp.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-features-mcp-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

const allModules: AppConfig['modules'] = { jira: true, github: true, features: true, artifacts: true };

/** What the features server offers, launched as Claude Code does, with these modules in config.json. */
const offeredBy = async (modules: AppConfig['modules']) => {
    await writeFile(configFile(), JSON.stringify({ modules }));
    const client = new Client({ name: 'hive-desk-test', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ ...featuresMcpCommand(), env: { HIVE_DESK_HOME: home } }));
    try {
        const { tools } = await client.listTools();
        return { tools: new Set(tools.map((tool) => tool.name)), instructions: client.getInstructions() ?? '' };
    } finally {
        await client.close();
    }
};

/** Every tool the server offers with every module on, but these. */
const everyToolBut = async (...names: string[]) => {
    const { tools } = await offeredBy(allModules);
    return new Set([...tools].filter((name) => !names.includes(name)));
};

describe('features MCP server', () => {
    describe('tools offered by module', () => {
        it('should offer every tool but list_my_tickets, and not mention it in its instructions, when jira is off', async () => {
            // Given
            const modules = { ...allModules, jira: false };

            // When
            const offered = await offeredBy(modules);

            // Then
            assert.deepEqual(offered.tools, await everyToolBut('list_my_tickets'));
            assert.doesNotMatch(offered.instructions, /list_my_tickets/);
        });

        it('should offer every tool but list_my_prs, and not mention it in its instructions, when github is off', async () => {
            // Given
            const modules = { ...allModules, github: false };

            // When
            const offered = await offeredBy(modules);

            // Then
            assert.deepEqual(offered.tools, await everyToolBut('list_my_prs'));
            assert.doesNotMatch(offered.instructions, /list_my_prs/);
        });
    });
});
