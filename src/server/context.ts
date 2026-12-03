import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { loadConfig, saveConfig, type AppConfig } from '../core/config.ts';
import { createFeatureService } from '../core/featureService.ts';
import { branchOf, githubRepoOf, isRepo } from '../core/gitRepo.ts';
import { createGithubService } from '../core/github.ts';
import { createJiraService, loadMcpJira, type JiraService } from '../core/jira.ts';
import { listProjects, type Project } from '../core/projects.ts';
import { listAllSessions } from '../core/sessions.ts';
import { createDispatcher } from './agents/dispatcher.ts';
import type { HiveDeps } from './agents/hiveTools.ts';
import { createOrchestrators } from './agents/orchestrators.ts';
import { createQuickView } from './agents/quickView.ts';
import { createWorkerManager } from './agents/workerManager.ts';
import { createUsageProbe } from './usage.ts';

const execFileAsync = promisify(execFile);

/** Long-lived services of the server. The Jira client is rebuilt when its settings change. */
export const createAppContext = async () => {
    let config: AppConfig = await loadConfig();
    let jira: { key: string; service: JiraService } | undefined;

    const getConfig = async () => config;

    const getJira = async () => {
        if (!config.jira.email) {
            // Setting the email can't help while mcp-jira is missing: say that first.
            await loadMcpJira();
            throw new Error('Jira is not configured: set your Atlassian email in Settings.');
        }
        const key = JSON.stringify([config.jira, config.statusPatterns]);
        if (jira?.key !== key) {
            jira = { key, service: await createJiraService(config) };
        }
        return jira.service;
    };

    const setConfig = async (next: AppConfig) => {
        config = await saveConfig(next);
        return config;
    };

    const features = createFeatureService({ getConfig, getJira });
    const github = createGithubService();
    const workers = await createWorkerManager(getConfig);
    const hiveDeps: HiveDeps = {
        workers,
        features,
        github,
        getJira,
        getConfig,
        listSessions: () => listAllSessions(),
        git: { exec: (file, args, options) => execFileAsync(file, args, options) },
        shell: { exec: (command, options) => execFileAsync('/bin/sh', ['-c', command], options) },
    };
    const orchestrators = createOrchestrators({
        createDispatcher: (project?: Project) => createDispatcher({ getConfig, hiveDeps, project }),
        listProjects,
        onWorkerEvent: workers.onEvent,
    });

    const usage = createUsageProbe(getConfig);
    const quickView = createQuickView({ workers, getConfig });

    const git = { branchOf, githubRepoOf, isRepo };
    const sessionFolders = async () => [...new Set((await listAllSessions()).flatMap((session) => (session.cwd ? [session.cwd] : [])))];

    return { getConfig, setConfig, getJira, features, github, workers, orchestrators, usage, quickView, git, sessionFolders };
};

export type AppContext = Awaited<ReturnType<typeof createAppContext>>;
