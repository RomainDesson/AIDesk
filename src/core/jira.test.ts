import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';

import { configSchema } from './config.ts';
import type { JiraModule } from './jira.ts';

/**
 * This whole file runs as if mcp-jira were not installed: Node can't resolve the package.
 * So no test can reach the real Jira or the Keychain, even through a broken seam.
 */
register(
    `data:text/javascript,${encodeURIComponent(`
export const resolve = (specifier, context, nextResolve) =>
    nextResolve(specifier === 'mcp-jira' || specifier.startsWith('mcp-jira/') ? specifier.replace('mcp-jira', 'mcp-jira-not-installed') : specifier, context);
`)}`,
);

/** Imported after the hook above: mcp-jira is missing for it. */
const importJira = () => import('./jira.ts');

const config = configSchema.parse({});

/** What AIDesk uses from mcp-jira, faked: no Keychain, no network. */
const fakeMcpJira = {
    adfToText: () => '',
    readConfig: () => ({}),
    keychainTokenSource: () => async () => 'fake-token',
    createJiraClient: () => ({ getCurrentUser: async () => ({ displayName: 'Ada Lovelace' }) }),
} as unknown as JiraModule;

describe('jira', () => {
    describe('mcp-jira installed', () => {
        it('should answer Jira calls through the mcp-jira module it loads', async () => {
            // Given
            const { createJiraService } = await importJira();
            const jira = await createJiraService(config, { load: async () => fakeMcpJira });

            // When
            const user = await jira.whoAmI();

            // Then
            assert.equal(user, 'Ada Lovelace');
        });
    });

    describe('mcp-jira missing', () => {
        it("should answer « mcp-jira n'est pas installé (voir INSTALL.md) » instead of crashing", async () => {
            // Given
            const { createJiraService } = await importJira();
            const missing = async (): Promise<JiraModule> => {
                throw Object.assign(new Error("Cannot find package 'mcp-jira'"), { code: 'ERR_MODULE_NOT_FOUND' });
            };

            // When
            const connecting = (async () => (await createJiraService(config, { load: missing })).whoAmI())();

            // Then
            await assert.rejects(connecting, { message: "mcp-jira n'est pas installé (voir INSTALL.md)" });
        });
    });
});
