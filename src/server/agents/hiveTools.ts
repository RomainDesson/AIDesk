import { mkdir } from 'node:fs/promises';

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import type { AppConfig } from '../../core/config.ts';
import type { FeatureService } from '../../core/featureService.ts';
import type { JiraService } from '../../core/jira.ts';
import { createLocalTicket, setLocalTicketStatus, ticketFile } from '../../core/localTickets.ts';
import { contractHome, existingDirectories, expandHome } from '../../core/paths.ts';
import { addPlanEntries, loadPlan, type PlanEntry, type PlanEntryPatch, readyToStart, updatePlanEntry } from '../../core/plan.ts';
import { listProjects, projectOf, type Project } from '../../core/projects.ts';
import type { RawSession } from '../../core/sessions.ts';
import { extractTicketKeys, TICKET_KEY } from '../../core/ticketKeys.ts';
import { projectTicketWorktreeDir, type RunFile } from '../../core/worktree.ts';
import type { AgentModel, AppModule, Feature, FeatureDetail, FeatureSummary, MyPrsDto, MyTicketsDto, WorkerInfo } from '../../shared/types.ts';
import { formatFeatureList, formatMyPrs, formatMyTickets, ticketTable } from '../../mcp/format.ts';
import { registerFeatureBrief, splitBrief, ticketBrief } from './prompts.ts';
import type { MessageSource, StartWorkerInput } from './workerManager.ts';

/** What the dispatcher tools need. Narrow on purpose: tests pass fakes. */
export type HiveDeps = {
    workers: {
        list: () => WorkerInfo[];
        get: (id: string) => WorkerInfo;
        start: (input: StartWorkerInput) => Promise<WorkerInfo>;
        send: (id: string, text: string, from: MessageSource) => Promise<{ resumed: boolean }>;
        stop: (id: string) => void;
        /** Stops the worker and removes it from the board. */
        dismiss: (id: string) => void;
    };
    features: {
        listSummaries: () => Promise<FeatureSummary[]>;
        getDetail: (slug: string) => Promise<FeatureDetail | undefined>;
        resolve: (reference: string) => Promise<Feature | undefined>;
        myTickets: (refresh?: boolean) => Promise<MyTicketsDto>;
    };
    github: { myPrs: (refresh?: boolean) => Promise<MyPrsDto> };
    getJira: () => Promise<Pick<JiraService, 'getTicket'>>;
    getConfig: () => Promise<Pick<AppConfig, 'featuresRoot' | 'roles'>>;
    listSessions: () => Promise<RawSession[]>;
    /** Runs git, for the worktrees of the tickets of a project. */
    git: { exec: RunFile };
    /** Runs a command line through `/bin/sh -c`: the setup command of a project. Rejects like exec: the error carries `stderr`, and `killed` past the timeout. */
    shell: { exec: (command: string, options: { cwd: string; timeout: number }) => Promise<{ stdout: string; stderr: string }> };
};

const MAX_LISTED_WORKERS = 30;
const MAX_OPEN_TICKETS = 25;
const EXCERPT = 220;

const ago = (time: number) => {
    const minutes = Math.round((Date.now() - time) / 60_000);
    if (minutes < 1) {
        return 'just now';
    }
    if (minutes < 60) {
        return `${minutes} min ago`;
    }
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

const excerpt = (text: string | undefined, max = EXCERPT) => {
    const line = (text ?? '').replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const TITLE_WORDS = 6;

/** The first words of a text, for a worker title. */
const firstWords = (text: string) => {
    const words = text.trim().split(/\s+/);
    return words.length > TITLE_WORDS ? `${words.slice(0, TITLE_WORDS).join(' ')}…` : words.join(' ');
};

const STATE_LABEL: Record<WorkerInfo['state'], string> = {
    requires_action: 'needs the user',
    running: 'running',
    starting: 'starting',
    idle: 'idle (turn finished)',
    stopped: 'stopped (resumes on message)',
    error: 'error',
};

export const formatWorkerLine = (worker: WorkerInfo) => {
    const facts = [
        STATE_LABEL[worker.state],
        worker.featureSlug ? `feature ${worker.featureSlug}` : '',
        worker.ticketKeys.length > 0 ? `tickets ${worker.ticketKeys.join(', ')}` : '',
        worker.cwd,
        `active ${ago(worker.lastActivity)}`,
    ].filter(Boolean);
    const prompts = worker.pendingPrompts.map((prompt) => `\n  waiting for the user: ${prompt.summary}`).join('');
    const last = worker.lastText ? `\n  last said: "${excerpt(worker.lastText)}"` : '';
    return `- ${worker.id} «${worker.title}» · ${facts.join(' · ')}${prompts}${last}`;
};

const workerRef = (worker: WorkerInfo) => `${worker.id} «${worker.title}»`;

/** A worker in these states is still working: its worktree must not be removed under it. */
const BUSY_STATES: WorkerInfo['state'][] = ['running', 'starting', 'requires_action'];

/** Marks what the dispatcher writes to a worker, so the worker tells it apart from the user's own messages. */
const fromDispatcher = (text: string) => `[orchestrateur] ${text}`;

/** A ticket as the dispatcher gives it to plan_add: queued, no dependency unless told. */
type PlanInput = { ticket: string; base?: string | undefined; branch: string; title?: string | undefined; after?: string[] | undefined };

const formatPlanLine = (entry: PlanEntry) => {
    const facts = [
        entry.status,
        entry.branch,
        entry.base ? `from ${entry.base}` : '',
        entry.after.length > 0 ? `after ${entry.after.join(', ')}` : '',
        entry.workerId ? `worker ${entry.workerId}` : '',
        entry.note ? `note: ${entry.note}` : '',
    ].filter(Boolean);
    return `- ${entry.ticket}${entry.title ? ` «${entry.title}»` : ''} · ${facts.join(' · ')}`;
};

/** A ticket of a project: its key and branch trimmed. Throws the reason when something is off. */
const parseProjectTicket = ({ ticket, branch }: { ticket: string; branch: string }) => {
    const parsed = { ticket: ticket.trim().toUpperCase(), branch: branch.trim() };
    if (!TICKET_KEY.test(parsed.ticket)) {
        throw new Error(`"${ticket}" is not a ticket key`);
    }
    if (!parsed.branch) {
        throw new Error('the branch is empty');
    }
    return parsed;
};

/** The ticket whose worktree (`<root>.worktrees/KEY`) holds this folder, if any. */
const projectTicketOf = (root: string, cwd: string) => {
    const prefix = `${root}.worktrees/`;
    const key = cwd.startsWith(prefix) ? cwd.slice(prefix.length).split('/')[0] : undefined;
    return key && TICKET_KEY.test(key) ? key : undefined;
};

/** What a failed command printed on stderr, else the message of its error. */
const failureOf = (error: unknown) => {
    const stderr = typeof error === 'object' && error !== null && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr.trim() : '';
    return stderr || (error instanceof Error ? error.message : String(error));
};

const wasKilled = (error: unknown) => typeof error === 'object' && error !== null && 'killed' in error && error.killed === true;

/** Only an orchestrator of a project has a folder to create worktrees and start the split in. */
const projectOnly = (tool: string, nothing: string) =>
    new Error(`${tool} works only in the orchestrator of a project: ask the user to pick the project on the Desk and talk to its orchestrator. ${nothing}`);

/** `updatePlanEntry` throws for a ticket the plan does not have: start_ticket and finish_ticket check first. */
const isPlanned = async (ticket: string, project?: string) => (await loadPlan(project)).some((entry) => entry.ticket === ticket);

/** `project`: the tools of that project's orchestrator. Its workers start in the project, its plan is the project's. */
export const createHiveHandlers = (deps: HiveDeps, project?: Project) => {
    const plan = project?.slug;
    const featuresRoot = async () => expandHome((await deps.getConfig()).featuresRoot);

    /** The project holding the worker's folder. This orchestrator's own project counts even when it is not registered. */
    const projectOfWorker = async (worker: WorkerInfo) => projectOf(project ? [project, ...(await listProjects())] : await listProjects(), expandHome(worker.cwd));

    /** The worker, refused when this orchestrator's project is not the one holding its folder. */
    const ownWorker = async (workerId: string) => {
        const worker = deps.workers.get(workerId);
        const owner = project && (await projectOfWorker(worker));
        if (project && owner?.slug !== project.slug) {
            throw new Error(`${workerRef(worker)} is ${owner ? `in the project ${owner.name}` : 'outside any project'}, not in ${project.name}. Nothing done.`);
        }
        return worker;
    };

    const gitFile = 'git';
    const GIT_TIMEOUT = 60_000;
    const git = async (args: string[]) => {
        try {
            return (await deps.git.exec(gitFile, args, { timeout: GIT_TIMEOUT })).stdout.trim();
        } catch (error) {
            throw new Error(failureOf(error));
        }
    };

    const SETUP_TIMEOUT = 10 * 60_000;

    /** Runs the setup command of the project in the new worktree. A failure leaves the worktree: the user decides what to do with it. */
    const runSetup = async (command: string, ticket: string, cwd: string) => {
        try {
            await deps.shell.exec(command, { cwd, timeout: SETUP_TIMEOUT });
        } catch (error) {
            const reason = wasKilled(error) ? 'it did not finish in 10 minutes' : failureOf(error);
            throw new Error(`The worktree of ${ticket} is created in ${cwd}, but its setup command \`${command}\` failed: ${reason}. No worker started; the worktree is left as it is.`);
        }
    };

    return {
        list_workers: async () => {
            const all = deps.workers.list();
            const workers = project ? (await Promise.all(all.map(async (worker) => ((await projectOfWorker(worker))?.slug === project.slug ? worker : undefined)))).filter((worker) => worker !== undefined) : all;
            if (workers.length === 0) {
                return 'No workers yet.';
            }
            const shown = workers.slice(0, MAX_LISTED_WORKERS);
            return [`${workers.length} worker(s):`, ...shown.map(formatWorkerLine)].join('\n');
        },

        get_worker: async ({ workerId }: { workerId: string }) => {
            const worker = await ownWorker(workerId);
            return [
                formatWorkerLine(worker),
                `  created by ${worker.createdBy}${worker.sessionId ? ` · session ${worker.sessionId}` : ''} · cost $${worker.costUsd.toFixed(2)}`,
                worker.task ? `  task: ${excerpt(worker.task, 1_500)}` : '',
                worker.lastText ? `  full last message: ${worker.lastText}` : '',
            ]
                .filter(Boolean)
                .join('\n');
        },

        start_worker: async (input: {
            title: string;
            task: string;
            cwd?: string | undefined;
            feature?: string | undefined;
            tickets?: string[] | undefined;
            resumeSessionId?: string | undefined;
        }) => {
            const cwd = input.cwd ?? project?.root;
            if (!cwd) {
                throw new Error('cwd is missing: give the folder where the work happens');
            }
            const { worker: role } = (await deps.getConfig()).roles;
            const worker = await deps.workers.start({
                title: input.title,
                task: fromDispatcher(input.task),
                cwd,
                featureSlug: input.feature,
                ticketKeys: input.tickets,
                model: role.model,
                effort: role.effort,
                createdBy: 'dispatcher',
                resumeSessionId: input.resumeSessionId,
            });
            return `Started worker ${workerRef(worker)} in ${worker.cwd}.`;
        },

        /** A git worktree next to the project root, from `base` or the branch the root is on, then the setup command of the project. */
        start_ticket: async (input: {
            ticket: string;
            branch: string;
            base?: string | undefined;
            brief?: string | undefined;
            model?: AgentModel | undefined;
        }) => {
            if (!project) {
                throw projectOnly('start_ticket', 'Nothing started.');
            }
            const { ticket, branch } = parseProjectTicket(input);
            const { worker: role } = (await deps.getConfig()).roles;
            const local = project.tickets === 'local';
            const file = local ? ticketFile(project.slug, ticket) : undefined;
            const base = input.base?.trim() || (await git(['-C', project.root, 'branch', '--show-current']));
            if (!base) {
                throw new Error(`${project.root} is not on a branch (detached HEAD): give a base. Nothing created`);
            }
            const cwd = projectTicketWorktreeDir(project.root, ticket);
            await git(['-C', project.root, 'worktree', 'add', cwd, '-b', branch, base]);
            const setupCommand = project.setupCommand?.trim();
            if (setupCommand) {
                await runSetup(setupCommand, ticket, cwd);
            }
            const worker = await deps.workers.start({
                title: ticket,
                task: fromDispatcher(ticketBrief({ ticket, branch, brief: input.brief, file, delivery: project.delivery, baseBranch: base })),
                cwd,
                ticketKeys: [ticket],
                model: input.model ?? role.model,
                effort: role.effort,
                createdBy: 'dispatcher',
            });
            if (local) {
                await setLocalTicketStatus(project.slug, ticket, 'doing');
            }
            const planned = await isPlanned(ticket, plan);
            if (planned) {
                await updatePlanEntry(ticket, { status: 'running', workerId: worker.id }, plan);
            }
            return `Created the worktree on ${branch} (from ${base})${setupCommand ? `, ran \`${setupCommand}\`` : ''} and started worker ${workerRef(worker)} in ${worker.cwd}.${planned ? ` ${ticket} is running in the plan.` : ''}`;
        },

        finish_ticket: async ({ workerId }: { workerId: string }) => {
            if (!project) {
                throw projectOnly('finish_ticket', 'Nothing removed.');
            }
            const worker = await ownWorker(workerId);
            if (BUSY_STATES.includes(worker.state)) {
                throw new Error(`${workerRef(worker)} is still working (${STATE_LABEL[worker.state]}). Nothing removed.`);
            }
            const projectTicket = projectTicketOf(project.root, worker.cwd);
            if (!projectTicket) {
                throw new Error(`${workerRef(worker)} is not in the worktree of a ticket (${worker.cwd}). Nothing removed.`);
            }
            if (project.delivery === 'merge') {
                const ticketBranch = await git(['-C', worker.cwd, 'branch', '--show-current']);
                await git(['-C', project.root, 'merge', '--ff-only', ticketBranch]);
            }
            await git(['-C', project.root, 'worktree', 'remove', projectTicketWorktreeDir(project.root, projectTicket)]);
            if (project.tickets === 'local') {
                await setLocalTicketStatus(project.slug, projectTicket, 'done');
            }
            deps.workers.dismiss(workerId);
            const planned = await isPlanned(projectTicket, plan);
            if (planned) {
                await updatePlanEntry(projectTicket, { status: 'done' }, plan);
            }
            return `Removed the worktree of ${projectTicket} and the worker ${workerRef(worker)}.${planned ? ` ${projectTicket} is done in the plan.` : ''}`;
        },

        create_ticket: async ({ title, body }: { title: string; body: string }) => {
            if (project?.tickets !== 'local') {
                throw new Error('create_ticket only works in the orchestrator of a project with local tickets');
            }
            const key = await createLocalTicket(project.slug, { title: title.trim(), body });
            return `Created ${key}: ${title.trim()}.`;
        },

        plan_add: async ({ entries }: { entries: PlanInput[] }) => {
            const added = entries.map((entry): PlanEntry => {
                const base = entry.base?.trim();
                return {
                    ...parseProjectTicket(entry),
                    ...(base && { base }),
                    ...(entry.title && { title: entry.title }),
                    after: entry.after ?? [],
                    status: 'queued',
                };
            });
            await addPlanEntries(added, plan);
            return `Added to the plan, queued: ${added.map((entry) => entry.ticket).join(', ')}.`;
        },

        plan_status: async () => {
            const entries = await loadPlan(plan);
            if (entries.length === 0) {
                return 'The plan is empty.';
            }
            const ready = readyToStart(entries).map((entry) => entry.ticket);
            return [
                `${entries.length} ticket(s) in the plan:`,
                ...entries.map(formatPlanLine),
                `Can start now: ${ready.length > 0 ? ready.join(', ') : 'none'}`,
            ].join('\n');
        },

        plan_update: async ({ ticket, status, workerId, note }: { ticket: string } & PlanEntryPatch) => {
            const patch: PlanEntryPatch = {
                ...(status && { status }),
                ...(workerId && { workerId }),
                ...(note !== undefined && { note }),
            };
            await updatePlanEntry(ticket, patch, plan);
            return `Updated ${ticket} in the plan.`;
        },

        split_task: async (input: { source: string }) => {
            if (!project) {
                throw projectOnly('split_task', 'Nothing started.');
            }
            const source = input.source.trim();
            if (!source) {
                throw new Error('the source is empty: give a ticket key, a feature name or a text');
            }
            const { split } = (await deps.getConfig()).roles;
            const worker = await deps.workers.start({
                title: `Découpage · ${firstWords(source)}`,
                task: fromDispatcher(splitBrief({ source, tickets: project.tickets === 'local' ? 'local' : undefined })),
                cwd: project.root,
                ticketKeys: extractTicketKeys(source),
                model: split.model,
                effort: split.effort,
                createdBy: 'dispatcher',
            });
            return `Started worker ${workerRef(worker)} in ${worker.cwd}.`;
        },

        send_to_worker: async ({ workerId, message }: { workerId: string; message: string }) => {
            const worker = await ownWorker(workerId);
            const { resumed } = await deps.workers.send(workerId, fromDispatcher(message), 'dispatcher');
            return `Sent to ${workerRef(worker)}${resumed ? ' (it was stopped: resumed)' : ''}.`;
        },

        stop_worker: async ({ workerId }: { workerId: string }) => {
            const worker = await ownWorker(workerId);
            deps.workers.stop(workerId);
            return `Stopped ${workerRef(worker)}. It resumes if it gets a message.`;
        },

        register_feature: async ({ key, hint }: { key: string; hint?: string | undefined }) => {
            const ticketKey = key.trim().toUpperCase();
            if (!TICKET_KEY.test(ticketKey)) {
                throw new Error(`"${key}" is not a Jira key`);
            }
            const owner = await deps.features.resolve(ticketKey);
            if (owner) {
                return `${ticketKey} already belongs to the feature «${owner.name}» (slug ${owner.slug}${owner.epic ? `, epic ${owner.epic}` : ''}). Nothing started.`;
            }
            const root = await featuresRoot();
            await mkdir(root, { recursive: true });
            const worker = await deps.workers.start({
                title: `Register feature ${ticketKey}`,
                task: fromDispatcher(registerFeatureBrief({ key: ticketKey, hint, featuresRoot: contractHome(root) })),
                cwd: root,
                ticketKeys: [ticketKey],
                createdBy: 'dispatcher',
            });
            return `Started worker ${workerRef(worker)} in ${worker.cwd}.`;
        },

        list_features: async () => formatFeatureList(await deps.features.listSummaries()),

        list_my_tickets: async ({ status }: { status?: 'all' | 'doing' | 'todo' | undefined }) =>
            formatMyTickets(await deps.features.myTickets(), status ?? 'all'),

        list_my_prs: async () => formatMyPrs(await deps.github.myPrs()),

        get_feature: async ({ feature }: { feature: string }) => {
            const resolved = await deps.features.resolve(feature);
            if (!resolved) {
                return `No feature matches "${feature}".\n\n${formatFeatureList(await deps.features.listSummaries())}`;
            }
            const detail = await deps.features.getDetail(resolved.slug);
            if (!detail) {
                return `Feature ${resolved.slug} disappeared.`;
            }
            const open = detail.tickets.filter((ticket) => ticket.statusGroup !== 'done');
            const workers = deps.workers.list().filter((worker) => worker.featureSlug === resolved.slug);
            return [
                `# ${resolved.name} (slug ${resolved.slug})`,
                detail.epic ? `Epic ${detail.epic.key}: ${detail.epic.summary} · ${detail.epic.status}` : 'No epic.',
                resolved.folder ? `Docs folder: ${resolved.folder}` : 'No docs folder.',
                `Repos: ${resolved.repos.length > 0 ? resolved.repos.join(', ') : 'none set (use list_repos or ask the user)'}`,
                `Progress: ${detail.progress.done}/${detail.progress.total} done, ${detail.progress.doing} in progress, ${detail.progress.todo} to do.`,
                ...(detail.jiraError ? [`Jira error: ${detail.jiraError}`] : []),
                '',
                `## Open tickets (${open.length})`,
                ticketTable(open.slice(0, MAX_OPEN_TICKETS)),
                '',
                `## Workers on this feature (${workers.length})`,
                workers.length > 0 ? workers.map(formatWorkerLine).join('\n') : 'None.',
            ].join('\n');
        },

        get_ticket: async ({ key }: { key: string }) => {
            const ticketKey = key.trim().toUpperCase();
            if (!TICKET_KEY.test(ticketKey)) {
                throw new Error(`"${key}" is not a Jira key`);
            }
            const [ticket, owner] = await Promise.all([
                (await deps.getJira()).getTicket(ticketKey),
                deps.features.resolve(ticketKey),
            ]);
            return [
                `${ticket.key} · ${ticket.type} · ${ticket.status} · ${ticket.assignee ?? 'unassigned'}${ticket.parentKey ? ` · parent ${ticket.parentKey}` : ''}`,
                ticket.summary,
                owner ? `Belongs to feature «${owner.name}» (slug ${owner.slug}).` : 'Not part of any registered feature.',
                ticket.description ? `\n${excerpt(ticket.description, 1_200)}` : '',
            ]
                .filter(Boolean)
                .join('\n');
        },

        list_repos: async ({ feature }: { feature?: string | undefined }) => {
            const resolved = feature ? await deps.features.resolve(feature) : undefined;
            const sessions = await deps.listSessions();
            const directories = existingDirectories([
                ...(resolved?.repos ?? []),
                ...deps.workers.list().map((worker) => worker.cwd),
                ...sessions.map((session) => session.cwd),
            ]).slice(0, 25);
            return directories.length > 0 ? directories.map((directory) => `- ${contractHome(expandHome(directory))}`).join('\n') : 'No known folder.';
        },

        find_sessions: async ({ query, limit }: { query: string; limit?: number | undefined }) => {
            const needle = query.trim().toLowerCase();
            const matches = (await deps.listSessions())
                .filter((session) =>
                    [session.title, session.firstPrompt, session.gitBranch, session.cwd, ...session.ticketKeys].some((value) =>
                        (value ?? '').toLowerCase().includes(needle),
                    ),
                )
                .slice(0, limit ?? 10);
            if (matches.length === 0) {
                return `No session matches "${query}".`;
            }
            return matches
                .map(
                    (session) =>
                        `- ${session.id} · ${excerpt(session.title, 90)} · ${session.cwd ? contractHome(session.cwd) : '?'}${session.gitBranch && session.gitBranch !== 'HEAD' ? ` · branch ${session.gitBranch}` : ''} · ${ago(session.lastModified)}`,
                )
                .join('\n');
        },
    };
};

export type HiveHandlers = ReturnType<typeof createHiveHandlers>;

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });

const run = async (work: () => Promise<string>) => {
    try {
        return text(await work());
    } catch (error) {
        return { ...text(`Error: ${error instanceof Error ? error.message : String(error)}`), isError: true };
    }
};

const workerId = z.string().regex(/^w[0-9a-f]{8}$/).describe('Worker id, e.g. w1a2b3c4d');

/** The modules a tool needs: it is offered only while they are all on. The tools not listed here always are. */
const TOOL_MODULES: Record<string, AppModule[]> = {
    register_feature: ['jira', 'features'],
    list_features: ['features'],
    get_feature: ['features'],
    list_my_tickets: ['jira'],
    get_ticket: ['jira'],
    list_my_prs: ['github'],
};

/** The in-process MCP server given to the dispatcher: its only tools, those of the modules turned on. */
export const createHiveServer = (deps: HiveDeps, modules: AppConfig['modules'], project?: Project) => {
    const handlers = createHiveHandlers(deps, project);
    const offered = ({ name }: { name: string }) =>
        (TOOL_MODULES[name] ?? []).every((module) => modules[module]) && (name !== 'create_ticket' || project?.tickets === 'local');
    return createSdkMcpServer({
        name: 'hive',
        version: '0.2.0',
        alwaysLoad: true,
        tools: [
            tool('list_workers', 'List the workers on the board: state, feature, tickets, folder, last message, pending prompts.', {}, () =>
                run(handlers.list_workers),
            ),
            tool('get_worker', 'Details of one worker: its task, its full last message, what it waits for.', { workerId }, (args) =>
                run(() => handlers.get_worker(args)),
            ),
            tool(
                'start_worker',
                'Start a new worker (a Claude Code session) on a task. Returns immediately; the worker runs in the background.',
                {
                    title: z.string().min(3).max(80).describe('Short and specific, e.g. "Fix billing badge tooltip (ABC-123)"'),
                    task: z.string().min(1).max(20_000).describe('Self-contained brief: the worker does not see your conversation'),
                    cwd: z
                        .string()
                        .min(1)
                        .optional()
                        .describe(
                            project
                                ? `Folder where the work happens. Leave it out to start in the project root, ${project.root}`
                                : 'Folder where the work happens, e.g. ~/code/my-app',
                        ),
                    feature: z.string().optional().describe('Feature slug when the work belongs to one'),
                    tickets: z.array(z.string()).optional().describe('Jira keys this worker works on, not keys the task only quotes as context'),
                    resumeSessionId: z.string().uuid().optional().describe('Continue this past Claude Code session (from find_sessions)'),
                },
                (args) => run(() => handlers.start_worker(args)),
            ),
            tool(
                'start_ticket',
                'Start work on a ticket, only in the orchestrator of a project: creates its git worktree next to the project root, from the base branch, runs the setup command of the project there if it has one, then starts a worker in it that reads the ticket (in Jira, or its file for a local ticket, which is set to doing) and follows the TDD workflow. Use it instead of start_worker for a ticket. Refuses bad input and gives back the error of git or of the setup command; no worker is started then.',
                {
                    ticket: z.string().describe('Ticket key, e.g. ABC-123 (Jira) or ACME-1 (local)'),
                    branch: z.string().describe('Branch to create: fix/ABC-123/short-desc for a bug, feat/ABC-123/short-desc otherwise'),
                    base: z.string().optional().describe('Branch the worktree starts from. Leave it out to start from the branch the project root is on'),
                    brief: z
                        .string()
                        .max(20_000)
                        .optional()
                        .describe('Only what the user added about this ticket (constraints, hints). The worker reads the ticket itself'),
                    model: z
                        .enum(['default', 'fable', 'opus', 'sonnet', 'haiku'])
                        .optional()
                        .describe('Model of this worker, e.g. opus for a complex ticket or after a repeated failure. Omit it for the usual one'),
                },
                (args) => run(() => handlers.start_ticket(args)),
            ),
            tool(
                'finish_ticket',
                'Finish a ticket once it is merged, only in the orchestrator of a project: removes its git worktree (a local ticket is set to done), then stops its worker and removes it from the board. In a project with merge delivery, merges the ticket branch fast-forward into the base branch first; if git refuses, the worker must rebase onto the base branch before finish_ticket is called again. Refuses a worker that is still working or not in a ticket worktree, and gives back the error of git; nothing is removed then.',
                { workerId },
                (args) => run(() => handlers.finish_ticket(args)),
            ),
            tool(
                'split_task',
                'Split a task into tickets, only in the orchestrator of a project: starts a worker in the project root that reads the spec and the code and discusses the tickets with the user. Once they agree, it creates them in Jira, or ends with their list for a project with local tickets. Refuses bad input; nothing is started then.',
                {
                    source: z.string().max(20_000).describe("What to split: a ticket key, a feature name or the user's text, as given"),
                },
                (args) => run(() => handlers.split_task(args)),
            ),
            tool(
                'create_ticket',
                'Create a local ticket in this project, once the user agreed to a split. Gives back its key, for plan_add and start_ticket.',
                {
                    title: z.string().min(1).max(200).describe('Ticket title'),
                    body: z.string().max(20_000).describe('Description and acceptance criteria, in markdown'),
                },
                (args) => run(() => handlers.create_ticket(args)),
            ),
            tool(
                'plan_add',
                'Add tickets to the plan, queued, in order: the list a split_task worker ends with, once the user agreed. Refuses a ticket already in the plan, and bad input; nothing is added then.',
                {
                    entries: z
                        .array(
                            z.object({
                                ticket: z.string().describe('Ticket key, e.g. ABC-123 (Jira) or ACME-1 (local)'),
                                base: z.string().optional().describe('Branch for start_ticket to start from. Leave it out for the branch the project root is on'),
                                branch: z.string().describe('Branch for start_ticket: fix/ABC-123/short-desc for a bug, feat/ABC-123/short-desc otherwise'),
                                title: z.string().max(200).optional().describe('Ticket title'),
                                after: z
                                    .array(z.string())
                                    .optional()
                                    .describe('Tickets that must be done before this one starts, e.g. an earlier ticket on the same files'),
                            }),
                        )
                        .min(1),
                },
                (args) => run(() => handlers.plan_add(args)),
            ),
            tool(
                'plan_status',
                'The plan: each ticket with its state (queued, running, done, blocked), branch, base, dependencies and worker, then the queued tickets that can start now (all their dependencies done).',
                {},
                () => run(handlers.plan_status),
            ),
            tool(
                'plan_update',
                'Change the state, the worker or the note of a ticket in the plan. start_ticket already sets it running with its worker, finish_ticket sets it done.',
                {
                    ticket: z.string().describe('Jira key of a ticket in the plan'),
                    status: z.enum(['queued', 'running', 'done', 'blocked']).optional(),
                    workerId: workerId.optional(),
                    note: z.string().max(2_000).optional().describe('Why it is blocked, what it waits for'),
                },
                (args) => run(() => handlers.plan_update(args)),
            ),
            tool(
                'send_to_worker',
                'Send a message to an existing worker (same topic). A stopped worker resumes. Returns immediately.',
                { workerId, message: z.string().min(1).max(20_000) },
                (args) => run(() => handlers.send_to_worker(args)),
            ),
            tool('stop_worker', 'Stop a worker. Its conversation is kept; it resumes if it gets a message.', { workerId }, (args) =>
                run(() => handlers.stop_worker(args)),
            ),
            tool(
                'register_feature',
                'Register a new AIDesk feature from a Jira key (epic or ticket). Checks for duplicates, then starts a worker with the registration brief.',
                {
                    key: z.string().describe('Jira key, e.g. ABC-123'),
                    hint: z.string().max(2_000).optional().describe('Anything the user said about it (name, aliases, repos)'),
                },
                (args) => run(() => handlers.register_feature(args)),
            ),
            tool('list_features', 'List the registered features: name, slug, epic, aliases, progress.', {}, () => run(handlers.list_features)),
            tool(
                'list_my_tickets',
                "The user's open Jira tickets (all projects), in progress first, with the feature owning each one.",
                { status: z.enum(['all', 'doing', 'todo']).optional() },
                (args) => run(() => handlers.list_my_tickets(args)),
            ),
            tool(
                'list_my_prs',
                "The user's open GitHub PRs (authored or assigned): merge state, reviews, comments, CI state with failed checks.",
                {},
                () => run(handlers.list_my_prs),
            ),
            tool(
                'get_feature',
                'One feature for routing: epic, docs folder, repos, open tickets, workers on it.',
                { feature: z.string().describe('Slug, name, alias, epic key or ticket key') },
                (args) => run(() => handlers.get_feature(args)),
            ),
            tool('get_ticket', 'One Jira ticket (summary, status, parent) and the feature it belongs to.', { key: z.string() }, (args) =>
                run(() => handlers.get_ticket(args)),
            ),
            tool(
                'list_repos',
                'Folders where work can happen: the feature repos first, then folders of workers and recent sessions.',
                { feature: z.string().optional() },
                (args) => run(() => handlers.list_repos(args)),
            ),
            tool(
                'find_sessions',
                'Search past Claude Code sessions by title, first prompt, branch, folder or ticket key.',
                { query: z.string().min(1), limit: z.number().int().min(1).max(30).optional() },
                (args) => run(() => handlers.find_sessions(args)),
            ),
        ].filter(offered),
    });
};
