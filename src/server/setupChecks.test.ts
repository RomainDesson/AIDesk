import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { artifactHookInSettings, jiraSiteUrlMissing, setupCommands } from './setupChecks.ts';

const HOME = '/home/dev';

describe('setup checks', () => {
    describe('commands to copy', () => {
        it('should name the AIDesk folder as ~/… when it is under the home folder', () => {
            // Given
            const repoRoot = '/home/dev/work/desk-checkout';

            // When
            const commands = setupCommands(repoRoot, HOME);

            // Then
            assert.deepEqual(commands, {
                hookCommand: '~/work/desk-checkout/bin/capture-artifact',
                skillLinkCommand: 'ln -s ~/work/desk-checkout/skills/hive-sync-artifacts ~/.claude/skills/hive-sync-artifacts',
                featuresMcpCommand:
                    'claude mcp add --scope user features -- ~/work/desk-checkout/node_modules/.bin/tsx ~/work/desk-checkout/src/mcp/index.ts',
            });
        });

        it('should name the AIDesk folder by its absolute path when it is outside the home folder', () => {
            // Given
            const repoRoot = '/opt/desk-checkout';

            // When
            const commands = setupCommands(repoRoot, HOME);

            // Then
            assert.deepEqual(commands, {
                hookCommand: '/opt/desk-checkout/bin/capture-artifact',
                skillLinkCommand: 'ln -s /opt/desk-checkout/skills/hive-sync-artifacts ~/.claude/skills/hive-sync-artifacts',
                featuresMcpCommand:
                    'claude mcp add --scope user features -- /opt/desk-checkout/node_modules/.bin/tsx /opt/desk-checkout/src/mcp/index.ts',
            });
        });
    });

    describe('artifact capture hook check', () => {
        it('should recognise the capture hook at the real AIDesk folder', () => {
            // Given
            const settings = {
                hooks: {
                    PostToolUse: [
                        { matcher: 'Artifact', hooks: [{ type: 'command', command: '~/work/desk-checkout/bin/capture-artifact' }] },
                    ],
                },
            };

            // When
            const installed = artifactHookInSettings(settings);

            // Then
            assert.equal(installed, true);
        });
    });

    describe('Jira site URL check', () => {
        it('should ask to fill the site URL when the jira module is on and the URL is empty', () => {
            // Given
            const config = { modules: { jira: true }, jira: { siteUrl: '' } };

            // When
            const missing = jiraSiteUrlMissing(config);

            // Then
            assert.equal(missing, true);
        });

        it('should not ask when the jira module is off', () => {
            // Given
            const config = { modules: { jira: false }, jira: { siteUrl: '' } };

            // When
            const missing = jiraSiteUrlMissing(config);

            // Then
            assert.equal(missing, false);
        });

        it('should not ask when the site URL is filled', () => {
            // Given
            const config = { modules: { jira: true }, jira: { siteUrl: 'https://acme.atlassian.net' } };

            // When
            const missing = jiraSiteUrlMissing(config);

            // Then
            assert.equal(missing, false);
        });
    });
});
