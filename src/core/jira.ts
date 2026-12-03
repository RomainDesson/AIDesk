import type { adfToText } from 'mcp-jira/src/adf.ts';
import type { readConfig } from 'mcp-jira/src/config.ts';
import type { createJiraClient, JiraClient, JiraIssue } from 'mcp-jira/src/jira-client.ts';
import type { keychainTokenSource } from 'mcp-jira/src/keychain.ts';

import type { StatusGroup, TicketDetail, TicketLink, TicketSummary } from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import { createStatusGrouper } from './statusGroup.ts';
import { TICKET_KEY } from './ticketKeys.ts';

const CACHE_TTL_MS = 5 * 60_000;
const SEARCH_PAGE = 100;
const MAX_CHILDREN = 1_000;
/** Keys per `parent in (…)` query, to keep the JQL short. */
const PARENT_CHUNK = 50;

export type JiraService = {
    getTicket: (key: string, refresh?: boolean) => Promise<TicketDetail>;
    /** Children of an epic (rank order) followed by their sub-tasks. */
    getEpicTickets: (epicKey: string, refresh?: boolean) => Promise<TicketSummary[]>;
    getTickets: (keys: string[], refresh?: boolean) => Promise<TicketSummary[]>;
    /** Cached epic tickets only, never calls Jira (for fast list views). */
    peekEpicTickets: (epicKey: string) => TicketSummary[] | undefined;
    /** Open tickets assigned to you, all projects, most recently updated first. */
    getMyOpenTickets: (refresh?: boolean) => Promise<TicketSummary[]>;
    whoAmI: () => Promise<string>;
};

/** What AIDesk uses from mcp-jira. */
export type JiraModule = {
    adfToText: typeof adfToText;
    readConfig: typeof readConfig;
    createJiraClient: typeof createJiraClient;
    keychainTokenSource: typeof keychainTokenSource;
};

const MCP_JIRA_MISSING = "mcp-jira n'est pas installé (voir INSTALL.md)";

/** mcp-jira is optional (personal installs go without it): load it on first use only. */
const importMcpJira = async (): Promise<JiraModule> => {
    const [{ adfToText }, { readConfig }, { createJiraClient }, { keychainTokenSource }] = await Promise.all([
        import('mcp-jira/src/adf.ts'),
        import('mcp-jira/src/config.ts'),
        import('mcp-jira/src/jira-client.ts'),
        import('mcp-jira/src/keychain.ts'),
    ]);
    return { adfToText, readConfig, createJiraClient, keychainTokenSource };
};

/** Loads mcp-jira, or says it isn't installed. */
export const loadMcpJira = async (load: () => Promise<JiraModule> = importMcpJira) => {
    try {
        return await load();
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
            throw new Error(MCP_JIRA_MISSING);
        }
        throw error;
    }
};

/** Jira decides what "open" means through the status category, whatever the status names. */
export const MY_OPEN_TICKETS_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';
const MAX_MY_TICKETS = 200;

type CacheEntry<T> = { at: number; value: Promise<T>; settled?: T };

const createCache = () => {
    const entries = new Map<string, CacheEntry<unknown>>();
    const get = <T>(key: string, refresh: boolean, load: () => Promise<T>): Promise<T> => {
        const hit = entries.get(key) as CacheEntry<T> | undefined;
        if (hit && !refresh && Date.now() - hit.at < CACHE_TTL_MS) {
            return hit.value;
        }
        const entry: CacheEntry<T> = { at: Date.now(), value: load() };
        entry.value.then(
            (value) => {
                entry.settled = value;
            },
            () => {
                // Never keep a failure: the next call retries.
                if (entries.get(key) === entry) {
                    entries.delete(key);
                }
            },
        );
        entries.set(key, entry);
        return entry.value;
    };
    const peek = <T>(key: string) => (entries.get(key) as CacheEntry<T> | undefined)?.settled;
    return { get, peek };
};

const linkOf = (relation: string, issue: { key: string; fields?: { summary?: string | null; status?: { name: string } | null } | null }): TicketLink => ({
    relation,
    key: issue.key,
    summary: issue.fields?.summary ?? undefined,
    status: issue.fields?.status?.name ?? undefined,
});

export const createJiraService = async (
    config: AppConfig,
    { load }: { load?: () => Promise<JiraModule> } = {},
): Promise<JiraService> => {
    const { adfToText, readConfig, createJiraClient, keychainTokenSource } = await loadMcpJira(load);
    // Reuse mcp-jira's validation: the token can only ever be sent to an Atlassian Cloud site.
    const jiraConfig = readConfig({
        JIRA_SITE_URL: config.jira.siteUrl,
        JIRA_EMAIL: config.jira.email,
        JIRA_AUTH_MODE: config.jira.authMode,
        ...(config.jira.cloudId && { JIRA_CLOUD_ID: config.jira.cloudId }),
        JIRA_KEYCHAIN_SERVICE: config.jira.keychainService,
    });
    const client: JiraClient = createJiraClient({
        config: jiraConfig,
        getToken: keychainTokenSource(jiraConfig.keychainService, jiraConfig.email),
    });
    const groupStatus: (status: string | undefined) => StatusGroup = createStatusGrouper(config.statusPatterns);
    const cache = createCache();

    const toSummary = (issue: JiraIssue): TicketSummary => {
        const status = issue.fields.status?.name ?? 'Unknown';
        return {
            key: issue.key,
            summary: issue.fields.summary ?? '',
            type: issue.fields.issuetype?.name ?? 'Issue',
            status,
            statusGroup: groupStatus(status),
            priority: issue.fields.priority?.name ?? undefined,
            assignee: issue.fields.assignee?.displayName ?? undefined,
            parentKey: issue.fields.parent?.key ?? undefined,
            parentSummary: issue.fields.parent?.fields?.summary ?? undefined,
            updated: issue.fields.updated ?? undefined,
            url: client.browseUrl(issue.key),
        };
    };

    const toDetail = (issue: JiraIssue): TicketDetail => ({
        ...toSummary(issue),
        description: issue.fields.description ? adfToText(issue.fields.description) : '',
        reporter: issue.fields.reporter?.displayName ?? undefined,
        labels: issue.fields.labels ?? [],
        fixVersions: (issue.fields.fixVersions ?? []).map((version) => version.name),
        components: (issue.fields.components ?? []).map((component) => component.name),
        created: issue.fields.created ?? undefined,
        links: (issue.fields.issuelinks ?? []).flatMap((link) => [
            ...(link.outwardIssue ? [linkOf(link.type.outward, link.outwardIssue)] : []),
            ...(link.inwardIssue ? [linkOf(link.type.inward, link.inwardIssue)] : []),
        ]),
        subtasks: (issue.fields.subtasks ?? []).map((subtask) => linkOf('subtask', subtask)),
        comments: (issue.fields.comment?.comments ?? []).map((comment) => ({
            author: comment.author?.displayName ?? 'Unknown',
            created: comment.created ?? undefined,
            body: comment.body ? adfToText(comment.body) : '',
        })),
    });

    const searchAll = async (jql: string) => {
        const issues: JiraIssue[] = [];
        let token: string | undefined;
        do {
            const page = await client.search(jql, SEARCH_PAGE, token);
            issues.push(...page.issues);
            token = page.isLast ? undefined : (page.nextPageToken ?? undefined);
        } while (token && issues.length < MAX_CHILDREN);
        return issues;
    };

    const assertKey = (key: string) => {
        // Keys end up inside JQL: only accept the strict key shape.
        if (!TICKET_KEY.test(key)) {
            throw new Error(`"${key}" is not a Jira key`);
        }
    };

    return {
        getTicket: (key, refresh = false) => {
            assertKey(key);
            return cache.get(`ticket:${key}`, refresh, async () => toDetail(await client.getIssue(key)));
        },
        getEpicTickets: (epicKey, refresh = false) => {
            assertKey(epicKey);
            return cache.get(`epic:${epicKey}`, refresh, async () => {
                const children = (await searchAll(`parent = ${epicKey} ORDER BY rank ASC`)).map(toSummary);
                // Work often happens on sub-tasks (epic → story → sub-task): fetch that level too.
                const keys = children.map((child) => child.key);
                const chunks = Array.from({ length: Math.ceil(keys.length / PARENT_CHUNK) }, (_, index) =>
                    keys.slice(index * PARENT_CHUNK, (index + 1) * PARENT_CHUNK),
                );
                const subtasks = (
                    await Promise.all(chunks.map((chunk) => searchAll(`parent in (${chunk.join(', ')}) ORDER BY rank ASC`)))
                ).flat();
                return [...children, ...subtasks.map(toSummary)];
            });
        },
        getTickets: async (keys, refresh = false) => {
            if (keys.length === 0) {
                return [];
            }
            keys.forEach(assertKey);
            const sorted = [...keys].sort();
            return cache.get(`tickets:${sorted.join(',')}`, refresh, async () =>
                (await searchAll(`key in (${sorted.join(', ')}) ORDER BY key ASC`)).map(toSummary),
            );
        },
        peekEpicTickets: (epicKey) => cache.peek<TicketSummary[]>(`epic:${epicKey}`),
        getMyOpenTickets: (refresh = false) =>
            cache.get('mine', refresh, async () => (await searchAll(MY_OPEN_TICKETS_JQL)).slice(0, MAX_MY_TICKETS).map(toSummary)),
        whoAmI: async () => (await client.getCurrentUser()).displayName,
    };
};
