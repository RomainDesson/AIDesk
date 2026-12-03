import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { contractHome, HOME } from '../core/paths.ts';
import { featuresMcpCommand } from './agents/featuresMcp.ts';

const execFileAsync = promisify(execFile);

const CLAUDE_SETTINGS = path.join(HOME, '.claude', 'settings.json');
export const SYNC_SKILL_PATH = path.join(HOME, '.claude', 'skills', 'hive-sync-artifacts', 'SKILL.md');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** True when Claude Code settings have a PostToolUse hook on Artifact running our capture script, wherever it lives. */
export const artifactHookInSettings = (settings: unknown) => {
    const postToolUse = isRecord(settings) && isRecord(settings.hooks) ? settings.hooks.PostToolUse : undefined;
    return (
        Array.isArray(postToolUse) &&
        postToolUse.some(
            (entry) =>
                isRecord(entry) &&
                typeof entry.matcher === 'string' &&
                entry.matcher.includes('Artifact') &&
                Array.isArray(entry.hooks) &&
                entry.hooks.some((hook) => isRecord(hook) && String(hook.command ?? '').includes('capture-artifact')),
        )
    );
};

/** True when ~/.claude/settings.json has the capture hook. */
export const artifactHookInstalled = async () => {
    try {
        return artifactHookInSettings(JSON.parse(await readFile(CLAUDE_SETTINGS, 'utf8')));
    } catch {
        return false;
    }
};

export const syncSkillInstalled = () =>
    access(SYNC_SKILL_PATH).then(
        () => true,
        () => false,
    );

let mcpCheck: { at: number; value: Promise<boolean> } | undefined;

/** Asks the Claude Code CLI itself; cached for a minute because it starts a process. */
export const featuresMcpRegistered = () => {
    if (!mcpCheck || Date.now() - mcpCheck.at > 60_000) {
        mcpCheck = {
            at: Date.now(),
            value: execFileAsync('claude', ['mcp', 'get', 'features'], { timeout: 15_000 }).then(
                () => true,
                () => false,
            ),
        };
    }
    return mcpCheck.value;
};

/** True when the jira module is on but the Jira site URL is blank: Settings asks to fill it. */
export const jiraSiteUrlMissing = ({ modules, jira }: { modules: { jira: boolean }; jira: { siteUrl: string } }) =>
    modules.jira && jira.siteUrl.trim() === '';

const quote = (value: string) => (/^[\w./~-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);

const shellCommand = (words: string[]) => words.map(quote).join(' ');

/** Setup commands to copy, naming the AIDesk checkout at `appRoot` as `~/…` when it is under `home`. */
export const setupCommands = (appRoot: string, home: string) => {
    const shown = (file: string) => contractHome(file, home);
    const mcp = featuresMcpCommand(appRoot);
    return {
        hookCommand: shown(path.join(appRoot, 'bin', 'capture-artifact')),
        skillLinkCommand: shellCommand(['ln', '-s', shown(path.join(appRoot, 'skills', 'hive-sync-artifacts')), '~/.claude/skills/hive-sync-artifacts']),
        featuresMcpCommand: shellCommand(['claude', 'mcp', 'add', '--scope', 'user', 'features', '--', shown(mcp.command), ...mcp.args.map(shown)]),
    };
};
