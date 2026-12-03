import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { loadConfig, type AppConfig } from '../core/config.ts';
import { readDoc } from '../core/featureDocs.ts';
import { createFeatureService } from '../core/featureService.ts';
import { createGithubService } from '../core/github.ts';
import { createJiraService, loadMcpJira, type JiraService } from '../core/jira.ts';
import { createFeature, listFeatures, updateFeature } from '../core/registry.ts';
import { formatFeature, formatFeatureList, formatMyPrs, formatMyTickets, ticketTable } from './format.ts';

/** The server's instructions mention only the tools it offers: list_my_tickets needs jira, list_my_prs needs github. */
const instructions = (modules: AppConfig['modules']) =>
    [
        "AIDesk features. A feature is a unit of work the user tracks: a Jira epic and its child tickets, a local docs folder (CONTEXT.md, PRD/, source/…), linked claude.ai artifacts and related Claude Code sessions.",
        'When the user refers to a feature by name ("feature billing", "the billing work", "on bosse sur la feature X"), by epic key or by ticket key, call get_feature first (list_features when unsure of the name), then read_feature_doc for specific local docs.',
        "Follow the rules written in the feature's CONTEXT.md (for example which source of truth wins over Jira). Use the jira MCP server for full ticket details and any Jira write.",
        'create_feature and update_feature change the AIDesk registry: use them only when the user asked to register or edit a feature.',
        ...(modules.jira
            ? [
                  'list_my_tickets gives the open Jira tickets assigned to the user, with the feature owning each one: use it when the user says "my tickets", "what is assigned to me", "what is on my plate".',
              ]
            : []),
        ...(modules.github
            ? [
                  'list_my_prs gives the open GitHub PRs the user authored or is assigned to, with merge, review, comment and CI state: use it when the user says "my PRs", "which PRs are red", "what is waiting for review".',
              ]
            : []),
    ].join(' ');

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });

const run = async (work: () => Promise<string>) => {
    try {
        return text(await work());
    } catch (error) {
        return { ...text(`Error: ${error instanceof Error ? error.message : String(error)}`), isError: true };
    }
};

const main = async () => {
    const config = await loadConfig();
    let jira: JiraService | undefined;
    const features = createFeatureService({
        getConfig: async () => config,
        getJira: async () => {
            if (!config.jira.email) {
                // Setting the email can't help while mcp-jira is missing: say that first.
                await loadMcpJira();
                throw new Error('Jira is not configured in AIDesk settings.');
            }
            jira ??= await createJiraService(config);
            return jira;
        },
    });
    const github = createGithubService();

    const resolveOrThrow = async (reference: string) => {
        const feature = await features.resolve(reference);
        if (!feature) {
            const known = (await listFeatures()).map((item) => `${item.name} (${item.slug})`).join(', ');
            throw new Error(`No feature matches "${reference}". Known features: ${known || 'none'}.`);
        }
        return feature;
    };

    const server = new McpServer({ name: 'features', version: '0.1.0' }, { instructions: instructions(config.modules) });
    const featureArg = z
        .string()
        .trim()
        .min(1)
        .describe('Feature slug, name, alias, Jira epic key, or the key of one of its tickets');

    server.registerTool(
        'list_features',
        {
            title: 'List features',
            description: 'List the features the user tracks in AIDesk: name, slug, aliases, Jira epic and progress.',
            inputSchema: { includeArchived: z.boolean().optional() },
            annotations: { readOnlyHint: true },
        },
        ({ includeArchived }) =>
            run(async () => {
                const summaries = await features.listSummaries();
                return formatFeatureList(summaries.filter((feature) => includeArchived || !feature.archived));
            }),
    );

    server.registerTool(
        'get_feature',
        {
            title: 'Get a feature',
            description:
                'Full context of one feature: Jira epic and description, every child ticket with status and local docs, the CONTEXT.md of its docs folder, linked artifacts and recent Claude Code sessions.',
            inputSchema: { feature: featureArg, refresh: z.boolean().optional().describe('Bypass the 5-minute Jira cache') },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        ({ feature, refresh }) =>
            run(async () => {
                const { slug } = await resolveOrThrow(feature);
                const detail = await features.getDetail(slug, refresh ?? false);
                if (!detail) {
                    throw new Error(`Feature ${slug} disappeared`);
                }
                return formatFeature(detail);
            }),
    );

    server.registerTool(
        'get_feature_tickets',
        {
            title: 'List the tickets of a feature',
            description: 'Tickets of a feature (epic children plus extra tickets), optionally filtered by status group.',
            inputSchema: {
                feature: featureArg,
                status: z.enum(['todo', 'doing', 'done', 'open', 'all']).optional().describe('open = todo + doing'),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        ({ feature, status = 'all' }) =>
            run(async () => {
                const { slug } = await resolveOrThrow(feature);
                const detail = await features.getDetail(slug);
                if (!detail) {
                    throw new Error(`Feature ${slug} disappeared`);
                }
                const tickets = detail.tickets.filter((ticket) => {
                    if (status === 'all') {
                        return true;
                    }
                    if (status === 'open') {
                        return ticket.statusGroup !== 'done';
                    }
                    return ticket.statusGroup === status;
                });
                return `${tickets.length} ticket(s) for ${detail.feature.name} (filter: ${status})\n\n${ticketTable(tickets)}`;
            }),
    );

    if (config.modules.jira) {
        server.registerTool(
            'list_my_tickets',
            {
                title: "List the user's tickets",
                description:
                    'Open Jira tickets assigned to the user, all projects (statusCategory != Done), in progress first, each with the AIDesk feature that owns it.',
                inputSchema: {
                    status: z.enum(['all', 'doing', 'todo']).optional().describe('doing = in progress, todo = the rest'),
                    refresh: z.boolean().optional().describe('Bypass the 5-minute Jira cache'),
                },
                annotations: { readOnlyHint: true, openWorldHint: true },
            },
            ({ status, refresh }) => run(async () => formatMyTickets(await features.myTickets(refresh ?? false), status ?? 'all')),
        );
    }

    if (config.modules.github) {
        server.registerTool(
            'list_my_prs',
            {
                title: "List the user's PRs",
                description:
                    'Open GitHub PRs the user authored or is assigned to (through the gh CLI), most recently updated first: repo, base branch, draft, merge state (conflicts, behind base), reviews, comments and unresolved threads, CI state with failed check names.',
                inputSchema: { refresh: z.boolean().optional().describe('Bypass the 20-second cache') },
                annotations: { readOnlyHint: true, openWorldHint: true },
            },
            ({ refresh }) => run(async () => formatMyPrs(await github.myPrs(refresh ?? false))),
        );
    }

    server.registerTool(
        'read_feature_doc',
        {
            title: 'Read a local feature doc',
            description: "Read one file of the feature's local docs folder (path relative to the folder, as listed by get_feature).",
            inputSchema: { feature: featureArg, path: z.string().trim().min(1) },
            annotations: { readOnlyHint: true },
        },
        ({ feature, path }) =>
            run(async () => {
                const resolved = await resolveOrThrow(feature);
                if (!resolved.folder) {
                    throw new Error(`Feature ${resolved.slug} has no docs folder`);
                }
                const doc = await readDoc(resolved.folder, path);
                if (doc.kind === 'image' || doc.kind === 'other') {
                    return `${path} is not a text file. Open it from ${resolved.folder}/${path} if your tools can.`;
                }
                return doc.truncated ? `${doc.content}\n\n… (truncated)` : doc.content;
            }),
    );

    const list = z.array(z.string().trim().min(1)).max(20);
    const describeFeature = (feature: Awaited<ReturnType<typeof createFeature>>) =>
        [
            `**${feature.name}** (slug \`${feature.slug}\`)`,
            feature.epic ? `epic ${feature.epic}` : 'no epic',
            feature.folder ? `folder ${feature.folder}` : 'no folder',
            feature.aliases.length > 0 ? `aliases ${feature.aliases.join(', ')}` : '',
            feature.repos.length > 0 ? `repos ${feature.repos.join(', ')}` : '',
        ]
            .filter(Boolean)
            .join(' · ');

    server.registerTool(
        'create_feature',
        {
            title: 'Register a feature',
            description:
                'Register a new feature in AIDesk (its registry only: create the docs folder and CONTEXT.md yourself first). Fails if the slug exists.',
            inputSchema: {
                slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).describe('Short kebab-case id, e.g. "time-metrics"'),
                name: z.string().trim().min(1),
                epic: z.string().optional().describe('Jira epic key, e.g. ABC-123'),
                aliases: list.optional(),
                folder: z.string().optional().describe('Docs folder, ~-prefixed, e.g. ~/.claude/features/time-metrics'),
                repos: list.optional(),
                extraTickets: list.optional(),
            },
            annotations: { readOnlyHint: false, destructiveHint: false },
        },
        (input) => run(async () => `Registered ${describeFeature(await createFeature(input))}`),
    );

    server.registerTool(
        'update_feature',
        {
            title: 'Edit a feature',
            description: 'Change fields of a registered feature. Lists replace the old values; a blank epic or folder clears it.',
            inputSchema: {
                feature: featureArg,
                name: z.string().trim().min(1).optional(),
                epic: z.string().optional(),
                aliases: list.optional(),
                folder: z.string().optional(),
                repos: list.optional(),
                extraTickets: list.optional(),
                archived: z.boolean().optional(),
            },
            annotations: { readOnlyHint: false, destructiveHint: false },
        },
        ({ feature, ...patch }) =>
            run(async () => {
                const { slug } = await resolveOrThrow(feature);
                return `Updated ${describeFeature(await updateFeature(slug, patch))}`;
            }),
    );

    // stdout carries the MCP protocol: diagnostics go to stderr only.
    await server.connect(new StdioServerTransport());
};

main().catch((error: unknown) => {
    console.error(`[aidesk features] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
