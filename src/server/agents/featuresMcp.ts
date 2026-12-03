import path from 'node:path';

import type { McpStdioServerConfig } from '@anthropic-ai/claude-agent-sdk';

import { APP_ROOT } from '../../core/paths.ts';

/** The features MCP server of the checkout at `appRoot`. Same entry point you can register in Claude Code. */
export const featuresMcpCommand = (appRoot = APP_ROOT) => ({
    command: path.join(appRoot, 'node_modules', '.bin', 'tsx'),
    args: [path.join(appRoot, 'src', 'mcp', 'index.ts')],
});

/**
 * Variables the features server needs whatever launches it: the data folder (tests use another one) and the
 * corporate CA bundle (Zscaler), without which Jira calls fail with UNABLE_TO_GET_ISSUER_CERT_LOCALLY.
 */
const FORWARDED_ENV = ['AIDESK_HOME', 'HIVE_DESK_HOME', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_FILE'];

export const featuresMcpServer = (): McpStdioServerConfig => {
    const env = Object.fromEntries(
        FORWARDED_ENV.flatMap((name) => (process.env[name] ? [[name, process.env[name] as string]] : [])),
    );
    return { type: 'stdio', ...featuresMcpCommand(), ...(Object.keys(env).length > 0 && { env }) };
};

/** Read-only tools of the features server, auto-allowed for workers. Write tools prompt the user. */
export const FEATURES_READ_TOOLS = [
    'mcp__features__list_features',
    'mcp__features__get_feature',
    'mcp__features__get_feature_tickets',
    'mcp__features__read_feature_doc',
    'mcp__features__list_my_tickets',
    'mcp__features__list_my_prs',
];
