/**
 * The part of mcp-jira AIDesk uses, copied from its sources.
 * mcp-jira is optional (personal installs go without it), so its types must compile without the package.
 * TypeScript always prefers these declarations, even when mcp-jira is installed.
 */

declare module 'mcp-jira/src/adf.ts' {
    export const adfToText: (node: unknown) => string;
}

declare module 'mcp-jira/src/config.ts' {
    export type JiraConfig = {
        siteUrl: string;
        email: string;
        defaultProjectKey: string | undefined;
        authMode: 'scoped' | 'classic';
        cloudId: string | undefined;
        keychainService: string;
    };
    export const readConfig: (env?: NodeJS.ProcessEnv) => JiraConfig;
}

declare module 'mcp-jira/src/keychain.ts' {
    export type TokenSource = () => Promise<string>;
    export const keychainTokenSource: (service: string, account: string) => TokenSource;
}

declare module 'mcp-jira/src/jira-client.ts' {
    import type { JiraConfig } from 'mcp-jira/src/config.ts';
    import type { TokenSource } from 'mcp-jira/src/keychain.ts';

    type Named = { name: string } | null;
    type User = { accountId?: string | null; displayName: string } | null;
    type LinkedIssue = { key: string; fields?: { summary?: string | null; status?: Named } | null };

    export type JiraIssue = {
        key: string;
        fields: {
            summary?: string | null;
            status?: Named;
            issuetype?: Named;
            priority?: Named;
            assignee?: User;
            reporter?: User;
            labels?: string[] | null;
            fixVersions?: { name: string }[] | null;
            components?: { name: string }[] | null;
            parent?: LinkedIssue | null;
            description?: unknown;
            created?: string | null;
            updated?: string | null;
            issuelinks?:
                | { type: { inward: string; outward: string }; inwardIssue?: LinkedIssue | null; outwardIssue?: LinkedIssue | null }[]
                | null;
            subtasks?: LinkedIssue[] | null;
            comment?: { total?: number | null; comments: { author?: User; created?: string | null; body?: unknown }[] } | null;
        };
    };
    export type JiraSearchResult = { issues: JiraIssue[]; nextPageToken?: string | null; isLast?: boolean | null };
    export type JiraUser = { accountId: string; displayName: string };

    export type JiraClient = {
        getIssue: (issueKey: string) => Promise<JiraIssue>;
        search: (jql: string, maxResults: number, nextPageToken: string | undefined) => Promise<JiraSearchResult>;
        getCurrentUser: () => Promise<JiraUser>;
        browseUrl: (issueKey: string) => string;
    };
    export const createJiraClient: (options: { config: JiraConfig; getToken: TokenSource }) => JiraClient;
}
