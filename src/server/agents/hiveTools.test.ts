import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { AppConfig } from '../../core/config.ts';
import { createLocalTicket, readLocalTicket } from '../../core/localTickets.ts';
import { contractHome } from '../../core/paths.ts';
import { loadPlan, type PlanEntry, savePlan } from '../../core/plan.ts';
import { addProject, type Project, updateProject } from '../../core/projects.ts';
import type { Feature, MyPr, MyPrsDto, MyTicketsDto, WorkerInfo } from '../../shared/types.ts';
import { createHiveHandlers, createHiveServer, type HiveDeps, type HiveHandlers } from './hiveTools.ts';
import { registerFeatureBrief, splitBrief } from './prompts.ts';
import type { StartWorkerInput } from './workerManager.ts';

/** The plan is read from the data folder: each test gets its own, never ~/.hive-desk. */
let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-hive-tools-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

/** Matches one line holding every pattern, in any order. */
const lineWith = (...patterns: RegExp[]) => new RegExp(`^${patterns.map((pattern) => `(?=.*(?:${pattern.source}))`).join('')}.*$`, 'im');

const planned = (ticket: string, overrides: Partial<PlanEntry> = {}): PlanEntry => ({
    ticket,
    base: 'develop',
    branch: `feat/${ticket}/pay-tooltip`,
    after: [],
    status: 'queued',
    ...overrides,
});

const worker = (overrides: Partial<WorkerInfo>): WorkerInfo => ({
    kind: 'worker',
    id: 'w00000001',
    title: 'Fix Pay badge tooltip',
    cwd: '~/code/acme-app',
    featureSlug: 'pay',
    ticketKeys: ['ABC-6897'],
    model: 'default',
    createdBy: 'dispatcher',
    state: 'idle',
    pendingPrompts: [],
    costUsd: 0,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    ...overrides,
});

const pay: Feature = {
    slug: 'pay',
    name: 'Pay Management',
    aliases: ['PAY'],
    epic: 'ABC-5168',
    repos: [],
    artifacts: [],
    sessions: [],
    extraTickets: [],
    archived: false,
    createdAt: '',
    updatedAt: '',
};

/** A fake board that records what the dispatcher asked for. */
const myTickets: MyTicketsDto = {
    fetchedAt: '2026-10-15T10:00:00.000Z',
    tickets: [
        {
            key: 'ABC-6897',
            summary: 'Pay badge tooltip',
            type: 'Story',
            status: 'En cours',
            statusGroup: 'doing',
            priority: 'High',
            parentKey: 'ABC-5168',
            parentSummary: 'Pay Management - V1',
            url: 'https://example.atlassian.net/browse/ABC-6897',
            features: ['pay'],
        },
        { key: 'ABC-9000', summary: 'Loose task', type: 'Tâche', status: 'À faire', statusGroup: 'todo', url: 'u', features: [] },
    ],
};

const myPr: MyPr = {
    repo: 'acme/app',
    number: 10491,
    title: '[ABC-8670] Upgrade d3-color',
    url: 'https://github.com/acme/app/pull/10491',
    author: 'me',
    assignedOnly: false,
    draft: false,
    baseBranch: 'develop',
    headBranch: 'fix/abc-8670',
    updatedAt: '2026-10-20T10:00:00Z',
    merge: 'behind',
    review: 'changes_requested',
    reviewCount: 2,
    pendingReviewers: 1,
    comments: 3,
    unresolvedThreads: 1,
    ci: 'failure',
    failedChecks: ['unit tests', 'coverage'],
    canRerun: true,
};

const myPrs: MyPrsDto = {
    fetchedAt: '2026-10-21T10:00:00.000Z',
    prs: [
        myPr,
        {
            ...myPr,
            number: 10500,
            title: 'Docs',
            author: 'teammate',
            assignedOnly: true,
            draft: true,
            merge: 'mergeable',
            review: 'none',
            reviewCount: 0,
            pendingReviewers: 0,
            comments: 0,
            unresolvedThreads: 0,
            ci: 'success',
            failedChecks: [],
            canRerun: false,
        },
    ],
};

type Shell = HiveDeps['shell']['exec'];

/** The setup command of a project succeeding. */
const shellSucceeds: Shell = async () => ({ stdout: '', stderr: '' });

/** The setup command of a project exiting non-zero, rejected the way execFile rejects: the reason is on stderr. */
const setupFails: Shell = async () => {
    throw Object.assign(new Error('Command failed: npm ci'), { code: 1, stdout: '', stderr: 'npm ERR! missing script: build\n' });
};

const setup = (workers: WorkerInfo[] = [worker({})], tickets: MyTicketsDto = myTickets, prs: MyPrsDto = myPrs, shell: Shell = shellSucceeds) => {
    const started: StartWorkerInput[] = [];
    const sent: { id: string; text: string; from: string }[] = [];
    const stopped: string[] = [];
    const dismissed: string[] = [];
    const shellRuns: { command: string; cwd: string; timeout: number; worktreeExisted: boolean }[] = [];
    const gitRuns: { file: string; args: string[] }[] = [];
    const deps: HiveDeps = {
        workers: {
            list: () => workers,
            get: (id) => {
                const found = workers.find((item) => item.id === id);
                if (!found) {
                    throw new Error(`Unknown worker "${id}"`);
                }
                return found;
            },
            start: async (input) => {
                started.push(input);
                return worker({ id: 'w0000000a', title: input.title, cwd: input.cwd });
            },
            send: async (id, text, from) => {
                sent.push({ id, text, from });
                return { resumed: workers.find((item) => item.id === id)?.state === 'stopped' };
            },
            stop: (id) => {
                stopped.push(id);
            },
            dismiss: (id) => {
                dismissed.push(id);
            },
        },
        features: {
            listSummaries: async () => [{ ...pay, sessionCount: 0 }],
            getDetail: async () => undefined,
            resolve: async (reference) => (['pay', 'ABC-5168', 'ABC-6897'].includes(reference) ? pay : undefined),
            myTickets: async () => tickets,
        },
        github: { myPrs: async () => prs },
        getJira: async () => ({
            getTicket: async () => {
                throw new Error('not used');
            },
        }),
        getConfig: async () => ({
            featuresRoot: '/tmp/hive-desk-test-features',
            roles: {
                orchestrator: { model: 'sonnet', effort: 'medium' },
                split: { model: 'fable', effort: 'low' },
                worker: { model: 'haiku', effort: 'high' },
                brief: { model: 'haiku', effort: 'low' },
            },
        }),
        listSessions: async () => [],
        /** The git calls of the project tickets: the project root is on `develop`. */
        git: {
            exec: async (file, args) => {
                gitRuns.push({ file, args });
                return { stdout: args.includes('--show-current') ? 'develop\n' : '', stderr: '' };
            },
        },
        /** Runs the setup command of a project (`/bin/sh -c`), the way git is injected. */
        shell: {
            exec: async (command, options) => {
                shellRuns.push({ command, ...options, worktreeExisted: gitRuns.some((run) => run.args.includes('worktree') && run.args.includes('add')) });
                return shell(command, options);
            },
        },
    };
    return { deps, handlers: createHiveHandlers(deps), started, sent, stopped, dismissed, shellRuns, gitRuns };
};

/** The project of the tickets tests: a local one, and the same with Jira tickets. */
const acme: Project = { slug: 'acme', name: 'Acme App Pot', root: '/tmp/hive-desk-test-projects/acme-app', tickets: 'local', delivery: 'merge' };
const jiraAcme: Project = { ...acme, tickets: 'jira' };
const acmeTicket = { ticket: 'ACME-1', branch: 'feat/ACME-1/sticky-pot' };
const acmeWorktree = `${acme.root}.worktrees/ACME-1`;

/** The tools of the orchestrator of a project, with the fakes of `setup`. */
const inAcme = (workers?: WorkerInfo[], project: Project = acme) => {
    const fake = setup(workers);
    return { ...fake, handlers: createHiveHandlers(fake.deps, project) };
};

const allModules: AppConfig['modules'] = { jira: true, github: true, features: true, artifacts: true };

/** The tools the dispatcher is offered, listed through MCP as the Agent SDK does. */
const listedTools = async (modules: AppConfig['modules'], project?: Project) => {
    const server = createHiveServer(setup().deps, modules, project);
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverSide);
    const client = new Client({ name: 'hive-desk-test', version: '0.0.0' });
    await client.connect(clientSide);
    try {
        return (await client.listTools()).tools;
    } finally {
        await client.close();
    }
};

const offeredTools = async (modules: AppConfig['modules'], project?: Project) => new Set((await listedTools(modules, project)).map((tool) => tool.name));

/** Every dispatcher tool but these: each tool is named after its handler. create_ticket is for local projects only, so it is always left out. */
const everyToolBut = (...names: string[]) =>
    new Set(Object.keys(setup().handlers).filter((name) => name !== 'create_ticket' && !names.includes(name)));

describe('dispatcher tools', () => {
    describe('list_workers', () => {
        it('should describe each worker with what the dispatcher needs to route', async () => {
            // Given
            const { handlers } = setup([
                worker({ lastText: 'Tooltip fixed, tests green.' }),
                worker({
                    id: 'w00000002',
                    title: 'Register feature ABC-9',
                    state: 'requires_action',
                    pendingPrompts: [{ requestId: 'r', toolName: 'Bash', summary: 'Bash: mkdir x', needsWorkerView: false }],
                }),
            ]);

            // When
            const text = await handlers.list_workers();

            // Then
            assert.match(text, /w00000001 «Fix Pay badge tooltip» · idle \(turn finished\) · feature pay · tickets ABC-6897/);
            assert.match(text, /last said: "Tooltip fixed, tests green\."/);
            assert.match(text, /waiting for the user: Bash: mkdir x/);
        });
    });

    describe('start_worker', () => {
        it('should start a worker on behalf of the dispatcher', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            const text = await handlers.start_worker({ title: 'Add FR translation', task: 'Translate the tooltip', cwd: '/tmp', feature: 'pay' });

            // Then
            assert.equal(started[0]?.createdBy, 'dispatcher');
            assert.equal(started[0]?.featureSlug, 'pay');
            assert.match(text, /^Started worker w0000000a «Add FR translation»/);
        });

        it('should start a worker on a task carrying /approve- like any other task', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            await handlers.start_worker({ title: 'Ship it', task: '/approve-design then commit', cwd: '/tmp' });

            // Then
            assert.equal(started[0]?.task, '[orchestrateur] /approve-design then commit');
        });
    });

    describe('model of the workers', () => {
        const ticket = acmeTicket;

        it('should start a worker from start_worker with the model and effort of the worker role', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            await handlers.start_worker({ title: 'Add FR translation', task: 'Translate the tooltip', cwd: '/tmp' });

            // Then
            assert.equal(started[0]?.model, 'haiku');
            assert.equal(started[0]?.effort, 'high');
        });

        it('should start a worker from start_ticket with the model and effort of the worker role', async () => {
            // Given
            const { handlers, started } = inAcme(undefined, jiraAcme);

            // When
            await handlers.start_ticket(ticket);

            // Then
            assert.equal(started[0]?.model, 'haiku');
            assert.equal(started[0]?.effort, 'high');
        });

        it('should start the worker of start_ticket with the model it is given, and the effort of the worker role', async () => {
            // Given
            const { handlers, started } = inAcme(undefined, jiraAcme);

            // When
            await handlers.start_ticket({ ...ticket, model: 'opus' });

            // Then
            assert.equal(started[0]?.model, 'opus');
            assert.equal(started[0]?.effort, 'high');
        });

        it('should start the worker of split_task with the model and effort of the split role', async () => {
            // Given
            const { handlers, started } = inAcme();

            // When
            await handlers.split_task({ source: 'Make the acme pot sticky' });

            // Then
            assert.equal(started[0]?.model, 'fable');
            assert.equal(started[0]?.effort, 'low');
        });
    });

    describe('send_to_worker', () => {
        it('should relay the message and say when the worker was resumed', async () => {
            // Given
            const { handlers, sent } = setup([worker({ state: 'stopped' })]);

            // When
            const text = await handlers.send_to_worker({ workerId: 'w00000001', message: 'Also add the French label' });

            // Then
            assert.deepEqual(sent, [{ id: 'w00000001', text: '[orchestrateur] Also add the French label', from: 'dispatcher' }]);
            assert.match(text, /resumed/);
        });

        it('should relay a message carrying /approve- like any other message', async () => {
            // Given
            const { handlers, sent } = setup();

            // When
            await handlers.send_to_worker({ workerId: 'w00000001', message: '/approve-walkthrough' });

            // Then
            assert.deepEqual(sent, [{ id: 'w00000001', text: '[orchestrateur] /approve-walkthrough', from: 'dispatcher' }]);
        });
    });

    describe('register_feature', () => {
        it('should start nothing when the key already belongs to a feature', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            const text = await handlers.register_feature({ key: 'abc-6897' });

            // Then
            assert.match(text, /already belongs to the feature «Pay Management»/);
            assert.equal(started.length, 0);
        });

        it('should start a worker in the features root with the registration brief', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            await handlers.register_feature({ key: 'ABC-1234', hint: 'call it time metrics' });

            // Then
            assert.equal(started[0]?.title, 'Register feature ABC-1234');
            assert.equal(started[0]?.cwd, '/tmp/hive-desk-test-features');
            assert.match(started[0]?.task ?? '', /jira_get_issue/);
            assert.match(started[0]?.task ?? '', /create_feature/);
            assert.match(started[0]?.task ?? '', /call it time metrics/);
        });

        it('should pass a hint carrying /approve- to the registration brief like any other hint', async () => {
            // Given
            const { handlers, started } = setup();

            // When
            await handlers.register_feature({ key: 'ABC-1234', hint: 'see /approve-design in the epic' });

            // Then
            assert.match(started[0]?.task ?? '', /see \/approve-design in the epic/);
        });

        it('should refuse something that is not a Jira key', async () => {
            // Given
            const { handlers } = setup();

            // When
            const attempt = handlers.register_feature({ key: 'time metrics' });

            // Then
            await assert.rejects(attempt, /not a Jira key/);
        });
    });

    describe('start_ticket', () => {
        describe('refusing bad input', () => {
            it('should refuse a ticket that is not a ticket key, and launch nothing', async () => {
                // Given
                const { handlers, started, gitRuns } = inAcme();

                // When
                const attempt = handlers.start_ticket({ ...acmeTicket, ticket: 'sticky pot' });

                // Then
                await assert.rejects(attempt, /not a ticket key/);
                assert.equal(gitRuns.length, 0);
                assert.equal(started.length, 0);
            });

            it('should refuse an empty branch, and launch nothing', async () => {
                // Given
                const { handlers, started, gitRuns } = inAcme();

                // When
                const attempt = handlers.start_ticket({ ...acmeTicket, branch: '' });

                // Then
                await assert.rejects(attempt, /branch/i);
                assert.equal(gitRuns.length, 0);
                assert.equal(started.length, 0);
            });
        });

        describe('the plan', () => {
            it('should mark a planned ticket running with its new worker', async () => {
                // Given
                await savePlan([planned('ACME-1', { branch: acmeTicket.branch })], 'acme');
                const { handlers } = inAcme(undefined, jiraAcme);

                // When
                await handlers.start_ticket(acmeTicket);

                // Then
                assert.deepEqual(await loadPlan('acme'), [planned('ACME-1', { branch: acmeTicket.branch, status: 'running', workerId: 'w0000000a' })]);
            });
        });
    });

    describe('finish_ticket', () => {
        const ticketWorker = worker({ title: 'ACME-1', cwd: acmeWorktree, ticketKeys: ['ACME-1'] });

        describe('refusing a worker that is still working', () => {
            (['running', 'starting', 'requires_action'] as const).forEach((state) => {
                it(`should refuse a ${state} worker, and neither run git nor touch the worker`, async () => {
                    // Given
                    const { handlers, gitRuns, stopped, dismissed } = inAcme([{ ...ticketWorker, state }]);

                    // When
                    const attempt = handlers.finish_ticket({ workerId: 'w00000001' });

                    // Then
                    await assert.rejects(attempt);
                    assert.equal(gitRuns.length, 0);
                    assert.deepEqual(stopped, []);
                    assert.deepEqual(dismissed, []);
                });
            });
        });

        describe('refusing a folder that is not a ticket worktree', () => {
            [
                ['the project root itself', acme.root],
                ['a folder outside the project', '/tmp/hive-desk-test-nowhere'],
            ].forEach(([where, cwd]) => {
                it(`should refuse a worker in ${where}, and neither run git nor touch the worker`, async () => {
                    // Given
                    const { handlers, gitRuns, stopped, dismissed } = inAcme([{ ...ticketWorker, cwd: cwd ?? '' }]);

                    // When
                    const attempt = handlers.finish_ticket({ workerId: 'w00000001' });

                    // Then
                    await assert.rejects(attempt);
                    assert.equal(gitRuns.length, 0);
                    assert.deepEqual(stopped, []);
                    assert.deepEqual(dismissed, []);
                });
            });
        });

        describe('removing the worker', () => {
            it('should remove the worker from the board and say what was done', async () => {
                // Given
                const { handlers, dismissed } = inAcme([ticketWorker], jiraAcme);

                // When
                const text = await handlers.finish_ticket({ workerId: 'w00000001' });

                // Then
                assert.deepEqual(dismissed, ['w00000001']);
                assert.match(text, /worktree/i);
                assert.match(text, /ACME-1/);
                assert.match(text, /w00000001/);
            });
        });

        describe('the plan', () => {
            it('should mark a planned ticket done', async () => {
                // Given
                await savePlan([planned('ACME-1', { status: 'running', workerId: 'w00000001' })], 'acme');
                const { handlers } = inAcme([ticketWorker], jiraAcme);

                // When
                await handlers.finish_ticket({ workerId: 'w00000001' });

                // Then
                assert.deepEqual(await loadPlan('acme'), [planned('ACME-1', { status: 'done', workerId: 'w00000001' })]);
            });
        });
    });

    describe('plan_add', () => {
        it('should add the entries to the plan as queued, with their dependencies', async () => {
            // Given
            const { handlers } = setup();

            // When
            await handlers.plan_add({
                entries: [
                    { ticket: 'ABC-123', base: 'develop', branch: 'feat/ABC-123/pay-tooltip' },
                    { ticket: 'ABC-124', base: 'develop', branch: 'feat/ABC-124/pay-tooltip', title: 'Pay tooltip in French', after: ['ABC-123'] },
                ],
            });

            // Then
            assert.deepEqual(await loadPlan(), [planned('ABC-123'), planned('ABC-124', { title: 'Pay tooltip in French', after: ['ABC-123'] })]);
        });

        it('should refuse a ticket already in the plan, and add nothing', async () => {
            // Given
            await savePlan([planned('ABC-123')]);
            const { handlers } = setup();

            // When
            const attempt = handlers.plan_add({
                entries: [
                    { ticket: 'ABC-124', base: 'develop', branch: 'feat/ABC-124/pay-tooltip' },
                    { ticket: 'ABC-123', base: 'develop', branch: 'feat/ABC-123/pay-tooltip' },
                ],
            });

            // Then
            await assert.rejects(attempt, /ABC-123/);
            assert.deepEqual(await loadPlan(), [planned('ABC-123')]);
        });
    });

    describe('plan_status', () => {
        it('should say the plan is empty when there is none', async () => {
            // Given
            const { handlers } = setup();

            // When
            const text = await handlers.plan_status();

            // Then
            assert.match(text, /\bempty\b/i);
        });

        it('should list each ticket with its state and dependencies, and which queued tickets can start now', async () => {
            // Given
            await savePlan([
                planned('ABC-123', { status: 'done', workerId: 'w00000001' }),
                planned('ABC-124', { after: ['ABC-123'] }),
                planned('ABC-125', { after: ['ABC-124'] }),
            ]);
            const { handlers } = setup();

            // When
            const text = await handlers.plan_status();

            // Then
            assert.match(text, lineWith(/ABC-123/, /\bdone\b/));
            assert.match(text, lineWith(/ABC-125/, /\bqueued\b/, /ABC-124/));
            const ready = text.split('\n').find((line) => /can start now/i.test(line)) ?? '';
            assert.match(ready, /ABC-124/);
            assert.doesNotMatch(ready, /ABC-125/);
        });
    });

    describe('plan_update', () => {
        it('should change the state, the worker and the note of that ticket only', async () => {
            // Given
            await savePlan([planned('ABC-123'), planned('ABC-124', { after: ['ABC-123'] })]);
            const { handlers } = setup();

            // When
            await handlers.plan_update({ ticket: 'ABC-123', status: 'blocked', workerId: 'w00000001', note: 'Waits for the API' });

            // Then
            assert.deepEqual(await loadPlan(), [
                planned('ABC-123', { status: 'blocked', workerId: 'w00000001', note: 'Waits for the API' }),
                planned('ABC-124', { after: ['ABC-123'] }),
            ]);
        });
    });

    describe('split_task', () => {
        describe('refusing the Général', () => {
            [
                ['a source', { source: 'ABC-5168' }],
            ].forEach(([input, args]) => {
                it(`should refuse ${input} and start nothing`, async () => {
                    // Given
                    const { handlers, started } = setup();

                    // When
                    const attempt = handlers.split_task(args as Parameters<typeof handlers.split_task>[0]);

                    // Then
                    await assert.rejects(attempt, /project/i);
                    assert.equal(started.length, 0);
                });
            });
        });

        describe('in a project', () => {
            it('should refuse an empty source, and start nothing', async () => {
                // Given
                const { handlers, started } = inAcme();

                // When
                const attempt = handlers.split_task({ source: '' });

                // Then
                await assert.rejects(attempt, /source/i);
                assert.equal(started.length, 0);
            });

            it('should start a worker in the project root with the split brief', async () => {
                // Given
                const { handlers, started } = inAcme();

                // When
                await handlers.split_task({ source: 'Make the acme pot sticky' });

                // Then
                assert.equal(started.length, 1);
                assert.equal(started[0]?.cwd, acme.root);
                assert.equal(started[0]?.title, 'Découpage · Make the acme pot sticky');
                assert.equal(started[0]?.task, `[orchestrateur] ${splitBrief({ source: 'Make the acme pot sticky', tickets: 'local' })}`);
                assert.equal(started[0]?.createdBy, 'dispatcher');
            });

            it('should cut a free-text source to a few words in the title, and give the worker no ticket', async () => {
                // Given
                const { handlers, started } = inAcme();
                const source = 'Exporter les alertes filtrées en CSV depuis la liste des alertes, avec les colonnes visibles';

                // When
                await handlers.split_task({ source });

                // Then
                assert.match(started[0]?.title ?? '', /^Découpage · Exporter les alertes/);
                assert.doesNotMatch(started[0]?.title ?? '', /colonnes visibles/);
                assert.deepEqual(started[0]?.ticketKeys ?? [], []);
            });
        });
    });

    describe('orchestrator of a project', () => {
        const project: Project = { slug: 'acme', name: 'Acme App Pot', root: '/tmp/hive-desk-test-projects/acme-app', tickets: 'local', delivery: 'merge' };
        const projectHandlers = () => {
            const fake = setup();
            return { ...fake, handlers: createHiveHandlers(fake.deps, project) };
        };

        it('should start a worker without a folder in the project root', async () => {
            // Given
            const { handlers, started } = projectHandlers();

            // When
            await handlers.start_worker({ title: 'Fix the acme', task: 'Fix it' });

            // Then
            assert.equal(started[0]?.cwd, project.root);
        });

        it('should start the worker of split_task in the project root', async () => {
            // Given
            const { handlers, started } = projectHandlers();

            // When
            await handlers.split_task({ source: 'ABC-5168' });

            // Then
            assert.equal(started[0]?.cwd, project.root);
        });

        it('should add to the plan of the project, not to the one of the Général', async () => {
            // Given
            const { handlers } = projectHandlers();

            // When
            await handlers.plan_add({ entries: [{ ticket: 'ABC-123', base: 'develop', branch: 'feat/ABC-123/pay-tooltip' }] });

            // Then
            assert.deepEqual(await loadPlan('acme'), [planned('ABC-123')]);
            assert.deepEqual(await loadPlan(), []);
        });

        it('should store plan entries without a base in a local project and show them in plan_status', async () => {
            // Given
            const { handlers } = projectHandlers();

            // When
            await handlers.plan_add({ entries: [{ ticket: 'ACME-1', branch: 'feat/ACME-1/sticky-pot' }] });
            const text = await handlers.plan_status();

            // Then
            assert.deepEqual(await loadPlan('acme'), [{ ticket: 'ACME-1', branch: 'feat/ACME-1/sticky-pot', after: [], status: 'queued' }]);
            assert.match(text, /ACME-1/);
        });

        it('should read the plan of the project in plan_status', async () => {
            // Given
            await savePlan([planned('ABC-2')], 'acme');
            await savePlan([planned('ABC-1')]);
            const { handlers } = projectHandlers();

            // When
            const text = await handlers.plan_status();

            // Then
            assert.match(text, /ABC-2/);
            assert.doesNotMatch(text, /ABC-1\b/);
        });

        it('should change a ticket of the plan of the project in plan_update', async () => {
            // Given
            await savePlan([planned('ABC-2')], 'acme');
            await savePlan([planned('ABC-1')]);
            const { handlers } = projectHandlers();

            // When
            await handlers.plan_update({ ticket: 'ABC-2', status: 'blocked' });

            // Then
            assert.deepEqual(await loadPlan('acme'), [planned('ABC-2', { status: 'blocked' })]);
            assert.deepEqual(await loadPlan(), [planned('ABC-1')]);
        });
    });

    describe('tickets of a project', () => {
        const projectHandlers = () => {
            const fake = setup();
            return { ...fake, handlers: createHiveHandlers(fake.deps, acme) };
        };
        const ticket = acmeTicket;
        const worktree = acmeWorktree;
        const isAdd = (run: { args: string[] }) => run.args.includes('worktree') && run.args.includes('add');

        it('should create a git worktree next to the root on the new branch, from the branch the root is on', async () => {
            // Given
            await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, gitRuns } = projectHandlers();

            // When
            await handlers.start_ticket(ticket);

            // Then
            const add = gitRuns.find(isAdd);
            assert.equal(path.basename(add?.file ?? ''), 'git');
            assert.ok(add?.args.includes(worktree));
            assert.equal(add?.args[(add?.args.indexOf('-b') ?? -2) + 1], ticket.branch);
            assert.equal(add?.args.at(-1), 'develop');
        });

        it('should create the git worktree from the base it is given, not from the branch the root is on', async () => {
            // Given
            await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, gitRuns } = projectHandlers();

            // When
            await handlers.start_ticket({ ...ticket, base: 'release/1.2' });

            // Then
            assert.deepEqual(gitRuns.find(isAdd)?.args, ['-C', acme.root, 'worktree', 'add', worktree, '-b', ticket.branch, 'release/1.2']);
        });

        it('should start the worker in that worktree with the brief that points to the ticket file', async () => {
            // Given
            await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, started } = projectHandlers();

            // When
            await handlers.start_ticket(ticket);

            // Then
            assert.equal(started.length, 1);
            assert.equal(started[0]?.cwd, worktree);
            assert.deepEqual(started[0]?.ticketKeys, ['ACME-1']);
            assert.ok(started[0]?.task?.includes(path.join(home, 'tickets', 'acme', 'ACME-1.md')));
        });

        describe('refusing the Général', () => {
            [
                ['a ticket and a branch', { ticket: 'ABC-123', branch: 'fix/ABC-123/pay-tooltip' }],
            ].forEach(([input, args]) => {
                it(`should refuse ${input} and start nothing`, async () => {
                    // Given
                    const { handlers, started, gitRuns, shellRuns } = setup();

                    // When
                    const attempt = handlers.start_ticket(args as Parameters<typeof handlers.start_ticket>[0]);

                    // Then
                    await assert.rejects(attempt, /project/i);
                    assert.equal(started.length, 0);
                    assert.equal(gitRuns.length, 0);
                    assert.equal(shellRuns.length, 0);
                });
            });
        });

        describe('the setup command of the project', () => {
            const withSetup = { ...acme, setupCommand: 'npm ci' };
            const setupHandlers = (shell?: Shell) => {
                const fake = setup(undefined, undefined, undefined, shell);
                return { ...fake, handlers: createHiveHandlers(fake.deps, withSetup) };
            };

            it('should run in the new worktree, once it exists, with a limit of 10 minutes', async () => {
                // Given
                await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
                const { handlers, shellRuns } = setupHandlers();

                // When
                await handlers.start_ticket(ticket);

                // Then
                assert.deepEqual(shellRuns, [{ command: 'npm ci', cwd: worktree, timeout: 600_000, worktreeExisted: true }]);
            });

            it('should give back its error and start no worker when it fails, and leave the worktree', async () => {
                // Given
                await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
                const { handlers, started, gitRuns } = setupHandlers(setupFails);

                // When
                const attempt = handlers.start_ticket(ticket);

                // Then
                await assert.rejects(attempt, /npm ERR! missing script: build/);
                assert.equal(started.length, 0);
                assert.equal(gitRuns.filter((run) => run.args.includes('remove')).length, 0);
            });
        });
    });

    describe('local tickets of a project', () => {
        const project: Project = { slug: 'acme', name: 'Acme App Pot', root: '/tmp/hive-desk-test-projects/acme-app', tickets: 'local', delivery: 'merge' };
        const projectHandlers = () => {
            const fake = setup([worker({ title: 'ACME-1', cwd: '/tmp/hive-desk-test-projects/acme-app.worktrees/ACME-1', ticketKeys: ['ACME-1'] })]);
            return { ...fake, handlers: createHiveHandlers(fake.deps, project) };
        };

        it('should set the ticket to doing when start_ticket starts it', async () => {
            // Given
            const key = await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers } = projectHandlers();

            // When
            await handlers.start_ticket({ ticket: key, branch: 'feat/ACME-1/sticky-pot' });

            // Then
            assert.equal((await readLocalTicket('acme', key)).status, 'doing');
        });

        it('should set the ticket to done when finish_ticket finishes it', async () => {
            // Given
            const key = await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers } = projectHandlers();

            // When
            await handlers.finish_ticket({ workerId: 'w00000001' });

            // Then
            assert.equal((await readLocalTicket('acme', key)).status, 'done');
        });

        it('should create the ticket with create_ticket and answer its key', async () => {
            // Given
            const { handlers } = projectHandlers();

            // When
            const text = await handlers.create_ticket({ title: 'Sticky pot', body: 'Make it sticky' });

            // Then
            assert.match(text, /ACME-1/);
            assert.deepEqual(
                { title: (await readLocalTicket('acme', 'ACME-1')).title, body: (await readLocalTicket('acme', 'ACME-1')).body },
                { title: 'Sticky pot', body: 'Make it sticky' },
            );
        });
    });

    describe('delivery of a project', () => {
        const root = '/tmp/hive-desk-test-projects/acme-app';
        const worktree = `${root}.worktrees/ACME-1`;
        const branch = 'feat/ACME-1/sticky-pot';
        const projectOf = (delivery: Project['delivery']): Project => ({ slug: 'acme', name: 'Acme App Pot', root, tickets: 'local', delivery });
        /** The root is on `develop`, the worktree on the ticket branch. `mergeFails`: git refuses the merge. */
        const projectHandlers = (delivery: Project['delivery'], mergeFails = false) => {
            const fake = setup([worker({ title: 'ACME-1', cwd: worktree, ticketKeys: ['ACME-1'] })]);
            fake.deps.git.exec = async (file, args) => {
                fake.gitRuns.push({ file, args });
                if (mergeFails && args.includes('merge')) {
                    throw Object.assign(new Error('Command failed'), { stderr: 'fatal: Not possible to fast-forward, aborting.\n' });
                }
                return { stdout: args.includes('--show-current') ? `${args.includes(worktree) ? branch : 'develop'}\n` : '', stderr: '' };
            };
            return { ...fake, handlers: createHiveHandlers(fake.deps, projectOf(delivery)) };
        };
        const isRemove = (run: { args: string[] }) => run.args.includes('worktree') && run.args.includes('remove');

        it('should give the brief of a merge project its delivery and the branch the root is on, when start_ticket starts a ticket', async () => {
            // Given
            await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, started } = projectHandlers('merge');

            // When
            await handlers.start_ticket({ ticket: 'ACME-1', branch });

            // Then
            assert.match(started[0]?.task ?? '', /rebase[^\n]*develop/i);
        });

        it('should merge the branch fast-forward into the root before removing the worktree, then remove it, set the ticket done and dismiss the worker, for a merge project', async () => {
            // Given
            const key = await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, gitRuns, dismissed } = projectHandlers('merge');

            // When
            await handlers.finish_ticket({ workerId: 'w00000001' });

            // Then
            const mergeAt = gitRuns.findIndex((run) => run.args.join(' ').includes(`-C ${root} merge --ff-only ${branch}`));
            const removeAt = gitRuns.findIndex(isRemove);
            assert.ok(mergeAt >= 0);
            assert.ok(removeAt > mergeAt);
            assert.equal((await readLocalTicket('acme', key)).status, 'done');
            assert.deepEqual(dismissed, ['w00000001']);
        });

        it('should refuse with the message of git, and remove and dismiss nothing, when the merge fails', async () => {
            // Given
            const key = await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, gitRuns, dismissed, stopped } = projectHandlers('merge', true);

            // When
            const attempt = handlers.finish_ticket({ workerId: 'w00000001' });

            // Then
            await assert.rejects(attempt, /fast-forward/);
            assert.equal(gitRuns.filter(isRemove).length, 0);
            assert.deepEqual(dismissed, []);
            assert.deepEqual(stopped, []);
            assert.notEqual((await readLocalTicket('acme', key)).status, 'done');
        });

        it('should run no merge for a pr project', async () => {
            // Given
            await createLocalTicket('acme', { title: 'Sticky pot', body: 'Make it sticky' });
            const { handlers, gitRuns } = projectHandlers('pr');

            // When
            await handlers.finish_ticket({ workerId: 'w00000001' });

            // Then
            assert.equal(gitRuns.filter((run) => run.args.includes('merge')).length, 0);
            assert.equal(gitRuns.filter(isRemove).length, 1);
        });
    });

    describe('messages marked [orchestrateur]', () => {
        const starts: [string, (handlers: HiveHandlers) => Promise<string>, string][] = [
            [
                'register_feature',
                (handlers) => handlers.register_feature({ key: 'ABC-1234' }),
                registerFeatureBrief({ key: 'ABC-1234', featuresRoot: '/tmp/hive-desk-test-features' }),
            ],
        ];
        starts.forEach(([tool, start, task]) => {
            it(`should prefix with [orchestrateur] the task of the worker ${tool} starts`, async () => {
                // Given
                const { handlers, started } = setup();

                // When
                await start(handlers);

                // Then
                assert.equal(started[0]?.task, `[orchestrateur] ${task}`);
            });
        });
    });

    describe('list_my_tickets', () => {
        it("should list the user's tickets with the feature owning each one", async () => {
            // Given
            const { handlers } = setup();

            // When
            const text = await handlers.list_my_tickets({});

            // Then
            assert.match(text, /^2 open ticket\(s\) assigned to the user/);
            assert.match(text, /\| ABC-6897 \| En cours \| Story \| High \| pay \| Pay badge tooltip \| ABC-5168 Pay Management - V1 \|/);
            assert.match(text, /\| ABC-9000 \| À faire \| Tâche \|  \| — \| Loose task \|  \|/);
        });

        it('should keep only the tickets in progress when asked', async () => {
            // Given
            const { handlers } = setup();

            // When
            const text = await handlers.list_my_tickets({ status: 'doing' });

            // Then
            assert.match(text, /^1 open ticket/);
            assert.doesNotMatch(text, /ABC-9000/);
        });

        it('should say Jira failed instead of pretending there is nothing', async () => {
            // Given
            const { handlers } = setup(undefined, { tickets: [], fetchedAt: '', jiraError: 'HTTP 401' });

            // When
            const text = await handlers.list_my_tickets({});

            // Then
            assert.match(text, /Could not read the user's tickets from Jira: HTTP 401/);
        });
    });

    describe('list_my_prs', () => {
        it("should list the user's PRs with merge, review, comment and CI state", async () => {
            // Given
            const { handlers } = setup();

            // When
            const text = await handlers.list_my_prs();

            // Then
            assert.match(text, /^2 open PR\(s\) of the user/);
            assert.match(
                text,
                /\| acme\/app#10491 \| \[ABC-8670\] Upgrade d3-color \| open \| develop \| behind base, needs a rebase \| changes requested · 2 review\(s\), 1 requested \| 3, 1 unresolved thread\(s\) \| red: unit tests, coverage \| author \|/,
            );
            assert.match(text, /\| acme\/app#10500 \| Docs \| draft \| develop \| mergeable \| no review rule · 0 review\(s\) \| 0 \| green \| assigned, by teammate \|/);
        });

        it('should say gh failed instead of pretending there is nothing', async () => {
            // Given
            const { handlers } = setup(undefined, undefined, { prs: [], fetchedAt: '', ghError: 'gh is not logged in.' });

            // When
            const text = await handlers.list_my_prs();

            // Then
            assert.equal(text, "Could not read the user's PRs from GitHub: gh is not logged in.");
        });
    });

    describe('tools offered by module', () => {
        it('should offer every tool but list_my_tickets, get_ticket and register_feature when jira is off', async () => {
            // Given
            const modules = { ...allModules, jira: false };

            // When
            const offered = await offeredTools(modules);

            // Then
            assert.deepEqual(offered, everyToolBut('list_my_tickets', 'get_ticket', 'register_feature'));
        });

        it('should offer every tool but list_my_prs when github is off', async () => {
            // Given
            const modules = { ...allModules, github: false };

            // When
            const offered = await offeredTools(modules);

            // Then
            assert.deepEqual(offered, everyToolBut('list_my_prs'));
        });

        it('should offer every tool but list_features, get_feature and register_feature when features is off', async () => {
            // Given
            const modules = { ...allModules, features: false };

            // When
            const offered = await offeredTools(modules);

            // Then
            assert.deepEqual(offered, everyToolBut('list_features', 'get_feature', 'register_feature'));
        });

        describe('create_ticket', () => {
            const projectOf = (tickets: Project['tickets']): Project => ({
                slug: 'acme',
                name: 'Acme App Pot',
                root: '/tmp/hive-desk-test-projects/acme-app',
                tickets,
                delivery: 'merge',
            });

            it('should be offered by the orchestrator of a local project', async () => {
                // Given
                const project = projectOf('local');

                // When
                const offered = await offeredTools(allModules, project);

                // Then
                assert.ok(offered.has('create_ticket'));
            });

            it('should not be offered by the orchestrator of a jira project', async () => {
                // Given
                const project = projectOf('jira');

                // When
                const offered = await offeredTools(allModules, project);

                // Then
                assert.ok(!offered.has('create_ticket'));
            });
        });
    });

    describe('workers of a project', () => {
        let acmeRoot: string;
        let beeRoot: string;
        let homeFolder: string;

        beforeEach(async () => {
            acmeRoot = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-acme-'));
            beeRoot = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-bee-'));
            homeFolder = await mkdtemp(path.join(os.homedir(), '.hive-desk-test-acme-'));
            await addProject({ slug: 'acme', name: 'Acme App Pot', root: acmeRoot, tickets: 'local', delivery: 'merge' });
            await addProject({ slug: 'bee', name: 'Bee Hive', root: beeRoot, tickets: 'local', delivery: 'merge' });
        });

        afterEach(async () => {
            await rm(acmeRoot, { recursive: true, force: true });
            await rm(beeRoot, { recursive: true, force: true });
            await rm(homeFolder, { recursive: true, force: true });
        });

        const acme = (): Project => ({ slug: 'acme', name: 'Acme App Pot', root: acmeRoot, tickets: 'local', delivery: 'merge' });

        const board = () => [
            worker({ id: 'w0000000h', title: 'In the root', cwd: acmeRoot }),
            worker({ id: 'w0000000t', title: 'In a worktree', cwd: `${acmeRoot}.worktrees/ACME-1` }),
            worker({ id: 'w0000000b', title: 'In another project', cwd: beeRoot }),
            worker({ id: 'w0000000o', title: 'In no project', cwd: '/tmp/hive-desk-test-nowhere' }),
        ];

        it('should list the workers of a project whose folders are stored with ~', async () => {
            // Given
            await updateProject('acme', { root: homeFolder });
            const project: Project = { ...acme(), root: homeFolder };
            const fake = setup([
                worker({ id: 'w0000000m', title: 'In a home folder', cwd: contractHome(path.join(homeFolder, 'sub')) }),
                worker({ id: 'w0000000b', title: 'In another project', cwd: beeRoot }),
            ]);
            const handlers = createHiveHandlers(fake.deps, project);

            // When
            const text = await handlers.list_workers();

            // Then
            assert.match(text, /w0000000m/);
            assert.doesNotMatch(text, /w0000000b/);
        });

        it('should list only the workers of the project in its orchestrator, worktrees included', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const text = await handlers.list_workers();

            // Then
            assert.match(text, /w0000000h/);
            assert.match(text, /w0000000t/);
            assert.doesNotMatch(text, /w0000000b|w0000000o/);
        });

        it('should refuse send_to_worker for a worker of another project and name that project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const attempt = handlers.send_to_worker({ workerId: 'w0000000b', message: 'hello' });

            // Then
            await assert.rejects(attempt, /Bee Hive/);
            assert.deepEqual(fake.sent, []);
        });

        it('should refuse stop_worker for a worker of another project and name that project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const attempt = handlers.stop_worker({ workerId: 'w0000000b' });

            // Then
            await assert.rejects(attempt, /Bee Hive/);
            assert.deepEqual(fake.stopped, []);
        });

        it('should refuse finish_ticket for a worker of another project and name that project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const attempt = handlers.finish_ticket({ workerId: 'w0000000b' });

            // Then
            await assert.rejects(attempt, /Bee Hive/);
            assert.deepEqual(fake.dismissed, []);
            assert.deepEqual(fake.gitRuns, []);
        });

        it('should refuse get_worker for a worker of another project and name that project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const attempt = handlers.get_worker({ workerId: 'w0000000b' });

            // Then
            await assert.rejects(attempt, /Bee Hive/);
        });

        it('should say "outside any project" for a worker that is in no project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            const attempt = handlers.send_to_worker({ workerId: 'w0000000o', message: 'hello' });

            // Then
            await assert.rejects(attempt, /outside any project/);
            assert.deepEqual(fake.sent, []);
        });

        it('should still reach a worker of the project', async () => {
            // Given
            const fake = setup(board());
            const handlers = createHiveHandlers(fake.deps, acme());

            // When
            await handlers.send_to_worker({ workerId: 'w0000000t', message: 'hello' });

            // Then
            assert.equal(fake.sent[0]?.id, 'w0000000t');
        });

        it('should let the Général see and reach all the workers', async () => {
            // Given
            const fake = setup(board());

            // When
            const text = await fake.handlers.list_workers();
            await fake.handlers.send_to_worker({ workerId: 'w0000000b', message: 'hello' });

            // Then
            assert.match(text, /4 worker\(s\)/);
            assert.equal(fake.sent[0]?.id, 'w0000000b');
        });
    });

    describe('neutral wording', () => {
        const forbidden = /bee hive|\bwt\b|\bversion\b|release checkout/i;

        it('should not mention Bee Hive, wt, versions nor a release checkout in the tool descriptions of the Général', async () => {
            // Given
            const tools = await listedTools(allModules);

            // When
            const found = JSON.stringify(tools).match(forbidden)?.[0];

            // Then
            assert.equal(found, undefined);
        });

        it('should not mention Bee Hive, wt, versions nor a release checkout in the tool descriptions of a project', async () => {
            // Given
            const tools = await listedTools(allModules, jiraAcme);

            // When
            const found = JSON.stringify(tools).match(forbidden)?.[0];

            // Then
            assert.equal(found, undefined);
        });
    });
});
