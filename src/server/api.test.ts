import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { configSchema, type AppConfig } from '../core/config.ts';
import { type PlanEntry, savePlan } from '../core/plan.ts';
import { HOME } from '../core/paths.ts';
import { addProject, listProjects, type Project } from '../core/projects.ts';
import { createApi } from './api.ts';
import type { AppContext } from './context.ts';

const allModules: AppConfig['modules'] = { jira: true, github: true, features: true, artifacts: true };

/** Only what the pages of the modules read: each one answers an empty list. */
const contextWith = (modules: AppConfig['modules']) =>
    ({
        getConfig: async () => configSchema.parse({ modules }),
        features: {
            myTickets: async () => ({ fetchedAt: '2026-12-03T10:00:00.000Z', tickets: [] }),
            listSummaries: async () => [],
            listArtifactsWithFeatures: async () => [],
        },
        github: { myPrs: async () => ({ fetchedAt: '2026-12-03T10:00:00.000Z', prs: [] }) },
    }) as unknown as AppContext;

describe('api', () => {
    describe('disabled module', () => {
        const pages = [
            { module: 'jira', route: '/my-tickets' },
            { module: 'github', route: '/my-prs' },
            { module: 'features', route: '/features' },
            { module: 'artifacts', route: '/artifacts' },
        ] as const;

        for (const { module, route } of pages) {
            it(`should answer ${route} with 404 « Module désactivé dans les réglages » when ${module} is off`, async () => {
                // Given
                const api = createApi(contextWith({ ...allModules, [module]: false }));

                // When
                const response = await api.request(route);

                // Then
                assert.equal(response.status, 404);
                assert.deepEqual(await response.json(), { error: 'Module désactivé dans les réglages' });
            });
        }
    });

    describe('projects', () => {
        let home: string;

        beforeEach(async () => {
            home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-api-projects-'));
            process.env.HIVE_DESK_HOME = home;
        });

        afterEach(async () => {
            delete process.env.HIVE_DESK_HOME;
            await rm(home, { recursive: true, force: true });
        });

        const folder = async (name: string) => {
            const directory = path.join(home, 'code', name);
            await mkdir(directory, { recursive: true });
            return directory;
        };

        const beeHive = (root: string): Project => ({ slug: 'bee-hive', name: 'Bee Hive', root, tickets: 'jira', jiraKeys: ['ABC'], delivery: 'pr' });

        type Overrides = {
            branches?: Record<string, string>;
            githubRepos?: Record<string, string>;
            gitRepos?: string[];
            sessionFolders?: string[];
            workerFolders?: string[];
            prs?: { repo: string; number: number }[];
            features?: { slug: string; repos?: string[] }[];
            modules?: Partial<AppConfig['modules']>;
            calls?: string[];
        };

        /**
         * The git facts (`context.git`), the recent session folders (`context.sessionFolders`), the workers, the PRs
         * and the features all come from the context: nothing reads the machine.
         */
        const projectsContext = (overrides: Overrides = {}) => {
            const base = contextWith({ ...allModules, ...overrides.modules }) as unknown as Record<string, unknown>;
            return {
                ...base,
                features: {
                    ...(base.features as object),
                    listSummaries: async () => {
                        overrides.calls?.push('features');
                        return overrides.features ?? [];
                    },
                },
                github: {
                    myPrs: async () => {
                        overrides.calls?.push('github');
                        return { fetchedAt: '2026-12-03T10:00:00.000Z', prs: overrides.prs ?? [] };
                    },
                },
                workers: { list: () => (overrides.workerFolders ?? []).map((cwd) => ({ cwd })) },
                git: {
                    branchOf: async (cwd: string) => overrides.branches?.[cwd],
                    githubRepoOf: async (cwd: string) => overrides.githubRepos?.[cwd],
                    isRepo: async (cwd: string) => overrides.gitRepos?.includes(cwd) ?? false,
                },
                sessionFolders: async () => overrides.sessionFolders ?? [],
            } as unknown as AppContext;
        };

        const withBody = (method: string, body: unknown) => ({
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

        describe('listing', () => {
            it('should answer an empty list when there is no project', async () => {
                // Given
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects');

                // Then
                assert.equal(response.status, 200);
                assert.deepEqual(await response.json(), []);
            });

            it('should enrich each project with its branch, workers, open PRs and features', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const elsewhere = path.join(home, 'elsewhere');
                const api = createApi(
                    projectsContext({
                        branches: { [root]: 'feat/ABC-1/pay' },
                        githubRepos: { [root]: 'acme/app' },
                        workerFolders: [root, `${root}.worktrees/ABC-1`, elsewhere],
                        prs: [
                            { repo: 'acme/app', number: 12 },
                            { repo: 'acme/other', number: 3 },
                        ],
                        features: [
                            { slug: 'pay', repos: [root] },
                            { slug: 'unrelated', repos: [elsewhere] },
                        ],
                    }),
                );

                // When
                const response = await api.request('/projects');

                // Then
                const [project] = (await response.json()) as Record<string, unknown>[];
                assert.equal(project?.slug, 'bee-hive');
                assert.equal(project?.branch, 'feat/ABC-1/pay');
                assert.equal(project?.workerCount, 2);
                assert.deepEqual((project?.prs as { number: number }[]).map((pr) => pr.number), [12]);
                assert.deepEqual((project?.features as { slug: string }[]).map((feature) => feature.slug), ['pay']);
            });

            it('should list the features whose repos are the project root written with ~ or one of its worktrees', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const elsewhere = await folder('Other');
                const api = createApi(
                    projectsContext({
                        features: [
                            { slug: 'with-tilde', repos: [`~/${path.relative(HOME, root)}`] },
                            { slug: 'in-worktree', repos: [`${root}.worktrees/ABC-1`] },
                            { slug: 'unrelated', repos: [elsewhere] },
                        ],
                    }),
                );

                // When
                const response = await api.request('/projects');

                // Then
                const [project] = (await response.json()) as Record<string, unknown>[];
                assert.deepEqual((project?.features as { slug: string }[]).map((feature) => feature.slug), ['with-tilde', 'in-worktree']);
            });

            it('should leave out the PRs and the features, without calling their module, when they are off', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const calls: string[] = [];
                const api = createApi(projectsContext({ modules: { github: false, features: false }, calls }));

                // When
                const response = await api.request('/projects');

                // Then
                const [project] = (await response.json()) as Record<string, unknown>[];
                assert.equal(project?.slug, 'bee-hive');
                assert.equal('prs' in (project ?? {}), false);
                assert.equal('features' in (project ?? {}), false);
                assert.deepEqual(calls, []);
            });
        });

        describe('adding', () => {
            it('should expand ~ and clean the folder before saving the project', async () => {
                // Given
                const root = await folder('bee-hive');
                const messy = `~/${path.relative(HOME, root)}/./sub/..`;
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects', withBody('POST', beeHive(messy)));

                // Then
                assert.equal(response.status, 201);
                assert.equal(((await response.json()) as Project).root, root);
                assert.equal((await listProjects())[0]?.root, root);
            });

            it('should answer 400 with a clear message when the folder does not exist', async () => {
                // Given
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects', withBody('POST', beeHive(path.join(home, 'code', 'missing'))));

                // Then
                assert.equal(response.status, 400);
                assert.match(((await response.json()) as { error: string }).error, /does not exist/);
            });

            it('should answer 409 when the slug is already taken', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects', withBody('POST', { ...beeHive(root), name: 'Other' }));

                // Then
                assert.equal(response.status, 409);
                assert.match(((await response.json()) as { error: string }).error, /already exists/);
            });
        });

        describe('updating and removing', () => {
            it('should update a project', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects/bee-hive', withBody('PATCH', { name: 'Bee Hive 2', delivery: 'merge' }));

                // Then
                assert.equal(response.status, 200);
                assert.deepEqual(await listProjects(), [{ ...beeHive(root), name: 'Bee Hive 2', delivery: 'merge' }]);
            });

            it('should remove a project', async () => {
                // Given
                const root = await folder('bee-hive');
                await addProject(beeHive(root));
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects/bee-hive', { method: 'DELETE' });

                // Then
                assert.equal(response.status, 204);
                assert.deepEqual(await listProjects(), []);
            });
        });

        describe('local tickets', () => {
            const local = (root: string): Project => ({ slug: 'hive-desk', name: 'AIDesk', root, tickets: 'local', jiraKeys: [], delivery: 'pr' });

            const localProject = async () => {
                await addProject(local(await folder('hive-desk')));
            };

            const createTicket = (api: ReturnType<typeof createApi>) =>
                api.request('/projects/hive-desk/tickets', withBody('POST', { title: 'Page Tickets', body: 'Show them.' }));

            it('should create a ticket from a title and a body and answer its key', async () => {
                // Given
                await localProject();
                const api = createApi(projectsContext());

                // When
                const response = await createTicket(api);

                // Then
                assert.equal(response.status, 201);
                assert.deepEqual(await response.json(), { key: 'HD-1' });
                const listed = (await (await api.request('/projects/hive-desk/tickets')).json()) as { key: string; title: string }[];
                assert.deepEqual(
                    listed.map(({ key, title }) => ({ key, title })),
                    [{ key: 'HD-1', title: 'Page Tickets' }],
                );
            });

            it('should answer the title, the status and the body of a ticket', async () => {
                // Given
                await localProject();
                const api = createApi(projectsContext());
                await createTicket(api);

                // When
                const response = await api.request('/projects/hive-desk/tickets/HD-1');

                // Then
                assert.equal(response.status, 200);
                assert.partialDeepStrictEqual(await response.json(), { key: 'HD-1', title: 'Page Tickets', status: 'todo', body: 'Show them.' });
            });

            it('should change the status of a ticket', async () => {
                // Given
                await localProject();
                const api = createApi(projectsContext());
                await createTicket(api);

                // When
                const response = await api.request('/projects/hive-desk/tickets/HD-1', withBody('PATCH', { status: 'doing' }));

                // Then
                assert.equal(response.status, 200);
                const read = (await (await api.request('/projects/hive-desk/tickets/HD-1')).json()) as { status: string };
                assert.equal(read.status, 'doing');
            });

            it('should answer 404 for an unknown project', async () => {
                // Given
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects/nope/tickets');

                // Then
                assert.equal(response.status, 404);
                assert.equal(typeof ((await response.json()) as { error: unknown }).error, 'string');
            });

            it('should answer 400 for a project whose tickets are in jira', async () => {
                // Given
                await addProject(beeHive(await folder('bee-hive')));
                const api = createApi(projectsContext());

                // When
                const response = await api.request('/projects/bee-hive/tickets');

                // Then
                assert.equal(response.status, 400);
            });

            it('should serve the local tickets while the jira module is off', async () => {
                // Given
                await localProject();
                const api = createApi(projectsContext({ modules: { jira: false } }));

                // When
                const response = await api.request('/projects/hive-desk/tickets');

                // Then
                assert.equal(response.status, 200);
                assert.deepEqual(await response.json(), []);
            });
        });

        describe('suggestions', () => {
            it('should suggest the recent session folders that are git repos and not in a project yet', async () => {
                // Given
                const held = await folder('bee-hive');
                await addProject(beeHive(held));
                const fresh = await folder('hive-desk');
                const notGit = await folder('notes');
                const api = createApi(
                    projectsContext({
                        sessionFolders: [fresh, `${held}.worktrees/ABC-1`, notGit, fresh],
                        gitRepos: [fresh, `${held}.worktrees/ABC-1`],
                    }),
                );

                // When
                const response = await api.request('/projects/suggestions');

                // Then
                assert.equal(response.status, 200);
                assert.deepEqual(await response.json(), [fresh]);
            });
        });
    });

    describe('orchestrator of a project', () => {
        let home: string;

        beforeEach(async () => {
            home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-api-orchestrators-'));
            process.env.HIVE_DESK_HOME = home;
            const root = path.join(home, 'code', 'bee-hive');
            await mkdir(root, { recursive: true });
            await addProject({ slug: 'bee-hive', name: 'Bee Hive', root, tickets: 'jira', jiraKeys: ['ABC'], delivery: 'pr' });
        });

        afterEach(async () => {
            delete process.env.HIVE_DESK_HOME;
            await rm(home, { recursive: true, force: true });
        });

        const info = { kind: 'dispatcher', id: 'dispatcher:bee-hive', model: 'sonnet', state: 'idle', lastActivity: 1 };

        const orchestratorContext = () =>
            ({
                ...(contextWith(allModules) as unknown as Record<string, unknown>),
                orchestrators: { forProject: async (slug: string) => (slug === 'bee-hive' ? { info: () => info } : undefined) },
            }) as unknown as AppContext;

        const planned = (ticket: string): PlanEntry => ({ ticket, base: 'develop', branch: `feat/${ticket}/x`, after: [], status: 'queued' });

        it('should answer GET /dispatcher/:project with the info of that orchestrator', async () => {
            // Given
            const api = createApi(orchestratorContext());

            // When
            const response = await api.request('/dispatcher/bee-hive');

            // Then
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), info);
        });

        it('should answer GET /dispatcher/:project with 404 for an unknown project', async () => {
            // Given
            const api = createApi(orchestratorContext());

            // When
            const response = await api.request('/dispatcher/nope');

            // Then
            assert.equal(response.status, 404);
            assert.deepEqual(await response.json(), { error: 'Project not found' });
        });

        it('should answer GET /plan?project=<slug> with the plan of that project', async () => {
            // Given
            await savePlan([planned('ABC-2')], 'bee-hive');
            await savePlan([planned('HD-1')]);
            const api = createApi(orchestratorContext());

            // When
            const response = await api.request('/plan?project=bee-hive');

            // Then
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { entries: [planned('ABC-2')], canStart: ['ABC-2'] });
        });

        it('should answer GET /plan?project=<slug> with 404 for an unknown project', async () => {
            // Given
            const api = createApi(orchestratorContext());

            // When
            const response = await api.request('/plan?project=nope');

            // Then
            assert.equal(response.status, 404);
            assert.deepEqual(await response.json(), { error: 'Project not found' });
        });
    });
});
