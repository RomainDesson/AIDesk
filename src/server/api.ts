import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';

import { listArtifacts, readArtifactStore, upsertArtifacts } from '../core/artifacts.ts';
import { configSchema } from '../core/config.ts';
import { IMAGE_TYPES, readDoc, resolveDocPath } from '../core/featureDocs.ts';
import { GITHUB_REPO } from '../core/github.ts';
import { APP_ROOT, contractHome, dataDir, existingDirectories, expandHome, HOME } from '../core/paths.ts';
import { loadPlan, readyToStart } from '../core/plan.ts';
import { createLocalTicket, listLocalTickets, readLocalTicket, setLocalTicketStatus } from '../core/localTickets.ts';
import { addProject, listProjects, projectOf, removeProject, suggestProjects, updateProject } from '../core/projects.ts';
import {
    createFeature,
    deleteFeature,
    getFeature,
    setArtifactLinked,
    setSessionPinned,
    updateFeature,
} from '../core/registry.ts';
import { getTranscript, listAllSessions } from '../core/sessions.ts';
import { TICKET_KEY } from '../core/ticketKeys.ts';
import type { AppModule, HealthDto, HostDto, PlanDto, ProjectDto } from '../shared/types.ts';
import type { AppContext } from './context.ts';
import {
    artifactHookInstalled,
    featuresMcpRegistered,
    jiraSiteUrlMissing,
    setupCommands,
    syncSkillInstalled,
} from './setupChecks.ts';

class HttpError extends Error {
    constructor(
        readonly status: 400 | 404 | 409,
        message: string,
    ) {
        super(message);
    }
}

const notFound = (what: string) => new HttpError(404, `${what} not found`);

const MODULE_OFF = 'Module désactivé dans les réglages';

const stringList = z.array(z.string()).optional();

const featureInputSchema = z.object({
    slug: z.string(),
    name: z.string(),
    aliases: stringList,
    epic: z.string().optional(),
    folder: z.string().optional(),
    repos: stringList,
    extraTickets: stringList,
    archived: z.boolean().optional(),
});

const featurePatchSchema = featureInputSchema.omit({ slug: true }).partial();

const resumeWorkerSchema = z.object({
    sessionId: z.string().uuid(),
    model: z.enum(['default', 'fable', 'opus', 'sonnet', 'haiku']).optional(),
    effort: z.enum(['low', 'medium', 'high']).optional(),
});

const artifactLinkSchema = z.object({
    url: z.string().regex(/^https:\/\/claude\.ai\/(code\/)?artifact\/[A-Za-z0-9-]+\/?$/, 'must be a claude.ai artifact link'),
    title: z.string().trim().max(200).optional(),
});

const prRefSchema = z.object({
    repo: z.string().regex(GITHUB_REPO, 'must be a GitHub owner/name'),
    number: z.number().int().positive(),
});

const projectInputSchema = z.object({
    slug: z.string(),
    name: z.string(),
    root: z.string(),
    tickets: z.enum(['jira', 'local']),
    jiraKeys: stringList,
    delivery: z.enum(['pr', 'merge']),
    setupCommand: z.string().optional(),
});

const projectPatchSchema = projectInputSchema.omit({ slug: true }).partial();

const localTicketInputSchema = z.object({ title: z.string(), body: z.string() });

const localTicketPatchSchema = z.object({ status: z.enum(['todo', 'doing', 'done']) });

/** Folders are stored absolute: `~` expanded, `.` and `..` resolved. */
const absolute = (root: string) => path.resolve(expandHome(root.trim()));

const isTrue =(value: string | undefined) => value === '1' || value === 'true';

export const createApi = (context: AppContext) => {
    const api = new Hono();

    api.onError((error, c) => {
        if (error instanceof HttpError) {
            return c.json({ error: error.message }, error.status);
        }
        if (error instanceof z.ZodError) {
            return c.json({ error: error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ') }, 400);
        }
        console.error(error);
        return c.json({ error: error instanceof Error ? error.message : 'Internal error' }, 500);
    });

    const body = async <T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>) =>
        schema.parse(await c.req.json().catch(() => {
            throw new HttpError(400, 'Body must be JSON');
        }));

    /** The routes of a module answer 404 while it is turned off in Settings. */
    const moduleOn =
        (module: AppModule): MiddlewareHandler =>
        async (_c, next) => {
            if (!(await context.getConfig()).modules[module]) {
                throw new HttpError(404, MODULE_OFF);
            }
            await next();
        };

    // ─── Settings & health ───────────────────────────────────────────────

    api.get('/config', async (c) => c.json(await context.getConfig()));

    api.put('/config', async (c) => c.json(await context.setConfig(await body(c, configSchema))));

    api.get('/host', (c) => c.json({ homeDir: HOME } satisfies HostDto));

    api.get('/health', async (c) => {
        const config = await context.getConfig();
        const [jira, hook, skill, mcp, store] = await Promise.all([
            jiraSiteUrlMissing(config)
                ? { ok: false, error: 'The Jira site is empty: fill it in the configuration below, e.g. https://your-site.atlassian.net.' }
                : context
                      .getJira()
                      .then((service) => service.whoAmI())
                      .then(
                          (user) => ({ ok: true, user }),
                          (error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
                      ),
            artifactHookInstalled(),
            syncSkillInstalled(),
            featuresMcpRegistered(),
            readArtifactStore().catch(() => undefined),
        ]);
        const health: HealthDto = {
            dataDir: contractHome(dataDir()),
            jira,
            artifactHookInstalled: hook,
            syncSkillInstalled: skill,
            featuresMcpRegistered: mcp,
            ...setupCommands(APP_ROOT, HOME),
            artifactCount: store?.artifacts.length ?? 0,
            lastArtifactCapture: store?.lastCaptureAt,
        };
        return c.json(health);
    });

    /** claude.ai plan usage (5-hour and weekly windows), cached 5 minutes. */
    api.get('/usage', async (c) => c.json(await context.usage.get(isTrue(c.req.query('refresh')))));

    // ─── Features ────────────────────────────────────────────────────────

    api.use('/features/*', moduleOn('features'));

    api.get('/features', async (c) => c.json(await context.features.listSummaries()));

    api.get('/features/candidates', async (c) => c.json(await context.features.listCandidates()));

    api.post('/features', async (c) => c.json(await createFeature(await body(c, featureInputSchema)), 201));

    api.get('/features/:slug', async (c) => {
        const detail = await context.features.getDetail(c.req.param('slug'), isTrue(c.req.query('refresh')));
        if (!detail) {
            throw notFound('Feature');
        }
        return c.json(detail);
    });

    api.patch('/features/:slug', async (c) => c.json(await updateFeature(c.req.param('slug'), await body(c, featurePatchSchema))));

    api.delete('/features/:slug', async (c) => {
        await deleteFeature(c.req.param('slug'));
        return c.body(null, 204);
    });

    api.put('/features/:slug/sessions/:sessionId', async (c) =>
        c.json(await setSessionPinned(c.req.param('slug'), c.req.param('sessionId'), true)),
    );

    api.delete('/features/:slug/sessions/:sessionId', async (c) =>
        c.json(await setSessionPinned(c.req.param('slug'), c.req.param('sessionId'), false)),
    );

    api.post('/features/:slug/artifacts', async (c) => {
        const { url, title } = await body(c, artifactLinkSchema);
        if (title) {
            await upsertArtifacts([
                { url, title, owner: 'unknown', lastSeenAt: new Date().toISOString(), source: 'manual' },
            ]);
        }
        return c.json(await setArtifactLinked(c.req.param('slug'), url.replace(/\/+$/, ''), true));
    });

    api.delete('/features/:slug/artifacts', async (c) => {
        const { url } = await body(c, artifactLinkSchema.pick({ url: true }));
        return c.json(await setArtifactLinked(c.req.param('slug'), url, false));
    });

    /** Text docs as JSON, images as raw bytes (for <img src>). */
    api.get('/features/:slug/doc', async (c) => {
        const feature = await getFeature(c.req.param('slug'));
        const relative = c.req.query('path');
        if (!feature?.folder) {
            throw notFound('Feature folder');
        }
        if (!relative) {
            throw new HttpError(400, 'path is required');
        }
        const extension = path.extname(relative).toLowerCase();
        const imageType = IMAGE_TYPES[extension];
        if (imageType) {
            const file = await resolveDocPath(feature.folder, relative).catch(() => {
                throw notFound('Document');
            });
            const bytes = await readFile(file);
            // SVG can carry scripts: serve it inert.
            c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
            c.header('X-Content-Type-Options', 'nosniff');
            return c.body(bytes, 200, { 'Content-Type': imageType });
        }
        return c.json(
            await readDoc(feature.folder, relative).catch(() => {
                throw notFound('Document');
            }),
        );
    });

    // ─── Jira ────────────────────────────────────────────────────────────

    api.use('/my-tickets', moduleOn('jira'));
    api.use('/jira/*', moduleOn('jira'));

    /** Open tickets assigned to you, with the features that own them. 5-minute Jira cache, ?refresh=1 bypasses it. */
    api.get('/my-tickets', async (c) => c.json(await context.features.myTickets(isTrue(c.req.query('refresh')))));

    api.get('/jira/issue/:key', async (c) => {
        const key = c.req.param('key').toUpperCase();
        if (!TICKET_KEY.test(key)) {
            throw new HttpError(400, 'Not a Jira key');
        }
        const jira = await context.getJira();
        return c.json(await jira.getTicket(key, isTrue(c.req.query('refresh'))));
    });

    // ─── GitHub ──────────────────────────────────────────────────────────

    api.use('/my-prs/*', moduleOn('github'));

    /** Open PRs you authored or are assigned to, through the gh CLI. 20-second cache, ?refresh=1 bypasses it. */
    api.get('/my-prs', async (c) => c.json(await context.github.myPrs(isTrue(c.req.query('refresh')))));

    /** Reruns the failed GitHub Actions jobs of one of the listed PRs. */
    api.post('/my-prs/rerun-failed', async (c) => {
        const { repo, number } = await body(c, prRefSchema);
        const result = await context.github.rerunFailedChecks(repo, number).catch((error: unknown) => {
            // Refusals (not your PR, nothing to restart, gh logged out) are answers, not server faults.
            throw new HttpError(409, error instanceof Error ? error.message : String(error));
        });
        return c.json(result);
    });

    // ─── Projects ────────────────────────────────────────────────────────

    /** The registry throws plain errors: a missing folder is a bad request, a taken slug a conflict. */
    const projectRefusal = (error: unknown) => {
        const message = error instanceof Error ? error.message : '';
        if (/does not exist/.test(message)) {
            return new HttpError(400, message);
        }
        if (/already exists/.test(message)) {
            return new HttpError(409, message);
        }
        if (/^Unknown project/.test(message)) {
            return notFound('Project');
        }
        return error;
    };

    /** Projects with their branch and worker count, plus the open PRs and features of their repo when those modules are on. */
    api.get('/projects', async (c) => {
        const [projects, { modules }] = await Promise.all([listProjects(), context.getConfig()]);
        const workers = context.workers.list();
        const [prs, features] = await Promise.all([
            modules.github ? context.github.myPrs() : undefined,
            modules.features ? context.features.listSummaries() : undefined,
        ]);
        const dtos = await Promise.all(
            projects.map(async (project): Promise<ProjectDto> => {
                const [branch, repo] = await Promise.all([context.git.branchOf(project.root), context.git.githubRepoOf(project.root)]);
                return {
                    ...project,
                    ...(branch && { branch }),
                    workerCount: workers.filter((worker) => projectOf([project], worker.cwd)).length,
                    ...(prs && { prs: prs.prs.filter((pr) => repo !== undefined && pr.repo === repo) }),
                    ...(features && { features: features.filter((feature) => feature.repos.some((repo) => projectOf([project], path.resolve(expandHome(repo))))) }),
                };
            }),
        );
        return c.json(dtos);
    });

    /** Recent session folders that are git repos no project holds yet. */
    api.get('/projects/suggestions', async (c) => {
        const [folders, projects] = await Promise.all([context.sessionFolders(), listProjects()]);
        const unique = [...new Set(folders)];
        const checked = await Promise.all(unique.map(async (folder) => ({ folder, repo: await context.git.isRepo(folder) })));
        const repos = new Set(checked.filter(({ repo }) => repo).map(({ folder }) => folder));
        return c.json(suggestProjects(unique, projects, (folder) => repos.has(folder)));
    });

    api.post('/projects', async (c) => {
        const input = await body(c, projectInputSchema);
        const project = await addProject({ ...input, root: absolute(input.root) }).catch((error: unknown) => {
            throw projectRefusal(error);
        });
        return c.json(project, 201);
    });

    api.patch('/projects/:slug', async (c) => {
        const patch = await body(c, projectPatchSchema);
        const saved = await updateProject(c.req.param('slug'), patch.root === undefined ? patch : { ...patch, root: absolute(patch.root) }).catch(
            (error: unknown) => {
                throw projectRefusal(error);
            },
        );
        return c.json(saved);
    });

    api.delete('/projects/:slug', async (c) => {
        await removeProject(c.req.param('slug')).catch((error: unknown) => {
            throw projectRefusal(error);
        });
        return c.body(null, 204);
    });

    /** The ticket core throws plain errors: a key that is not one of the project or has no file is a 404. */
    const readTicket = (slug: string, key: string) =>
        readLocalTicket(slug, key).catch((error: unknown) => {
            throw error instanceof Error && /^(Unknown ticket|.* is not a ticket key)/.test(error.message) ? notFound('Ticket') : error;
        });

    /** The slug of a project whose tickets are local files: unknown is a 404, a Jira project a 400. */
    const localProject = async (slug: string) => {
        const project = (await listProjects()).find((candidate) => candidate.slug === slug);
        if (!project) {
            throw notFound('Project');
        }
        if (project.tickets !== 'local') {
            throw new HttpError(400, `The tickets of ${slug} are in Jira`);
        }
        return project.slug;
    };

    /** The local tickets of a project. Not behind a module: they need no Jira. */
    api.get('/projects/:slug/tickets', async (c) => c.json(await listLocalTickets(await localProject(c.req.param('slug')))));

    api.post('/projects/:slug/tickets', async (c) => {
        const slug = await localProject(c.req.param('slug'));
        const key = await createLocalTicket(slug, await body(c, localTicketInputSchema));
        return c.json({ key }, 201);
    });

    api.get('/projects/:slug/tickets/:key', async (c) => {
        const slug = await localProject(c.req.param('slug'));
        return c.json(await readTicket(slug, c.req.param('key')));
    });

    api.patch('/projects/:slug/tickets/:key', async (c) => {
        const slug = await localProject(c.req.param('slug'));
        const key = c.req.param('key');
        await readTicket(slug, key);
        await setLocalTicketStatus(slug, key, (await body(c, localTicketPatchSchema)).status);
        return c.json(await readLocalTicket(slug, key));
    });

    // ─── Sessions ────────────────────────────────────────────────────────

    api.get('/sessions', async (c) => {
        if (isTrue(c.req.query('refresh'))) {
            await listAllSessions(true);
        }
        return c.json(await context.features.listSessionsLinked());
    });

    api.get('/sessions/:id/transcript', async (c) => {
        const id = z.string().uuid().parse(c.req.param('id'));
        return c.json(await getTranscript(id));
    });

    // ─── Artifacts ───────────────────────────────────────────────────────

    api.use('/artifacts/*', moduleOn('artifacts'));

    api.get('/artifacts', async (c) => c.json(await context.features.listArtifactsWithFeatures()));

    api.get('/artifacts/raw', async (c) => c.json(await listArtifacts()));

    // ─── Dispatcher & workers ────────────────────────────────────────────

    api.get('/dispatcher', (c) => c.json(context.orchestrators.general.info()));

    api.post('/dispatcher/reset', async (c) => c.json(await context.orchestrators.general.reset()));

    /** The orchestrator of a project. Asking for it creates it, without starting its conversation. */
    const projectOrchestrator = async (slug: string) => {
        const orchestrator = await context.orchestrators.forProject(slug);
        if (!orchestrator) {
            throw notFound('Project');
        }
        return orchestrator;
    };

    api.get('/dispatcher/:project', async (c) => c.json((await projectOrchestrator(c.req.param('project'))).info()));

    api.post('/dispatcher/:project/reset', async (c) => c.json(await (await projectOrchestrator(c.req.param('project'))).reset()));

    api.get('/workers', (c) => c.json(context.workers.list()));

    /** Adopt a past Claude Code session as a worker (or return the worker that already has it). */
    api.post('/workers/resume', async (c) => {
        const { sessionId, model, effort } = await body(c, resumeWorkerSchema);
        return c.json(await context.workers.resumeSession(sessionId, model, effort), 201);
    });

    const knownWorker = (id: string) => {
        if (!context.workers.has(id)) {
            throw notFound('Worker');
        }
        return id;
    };

    /** Quick view for the Desk: facts + the cached brief, and whether it is stale. Never calls a model. */
    api.get('/workers/:id/brief', async (c) => c.json(await context.quickView.view(knownWorker(c.req.param('id')))));

    /** Writes a brief if the worker did something since the last one (or always with ?force=1). */
    api.post('/workers/:id/brief', async (c) =>
        c.json(await context.quickView.refresh(knownWorker(c.req.param('id')), isTrue(c.req.query('force')))),
    );

    api.post('/workers/:id/stop', (c) => {
        context.workers.stop(knownWorker(c.req.param('id')));
        return c.body(null, 204);
    });

    api.delete('/workers/:id', (c) => {
        context.workers.dismiss(knownWorker(c.req.param('id')));
        return c.body(null, 204);
    });

    /** An orchestrator's ticket plan (the Général's, or `?project=<slug>`), with the queued tickets that can start now. */
    api.get('/plan', async (c) => {
        const slug = c.req.query('project');
        if (slug !== undefined && !(await listProjects()).some((project) => project.slug === slug)) {
            throw notFound('Project');
        }
        const entries = await loadPlan(slug);
        return c.json({ entries, canStart: readyToStart(entries).map((entry) => entry.ticket) } satisfies PlanDto);
    });

    /** Working directories: feature repos first, then recent session folders. */
    api.get('/cwds', async (c) => {
        const slug = c.req.query('feature');
        const feature = slug ? await getFeature(slug) : undefined;
        const sessions = await listAllSessions();
        return c.json(
            existingDirectories([...(feature?.repos ?? []), ...sessions.map((session) => session.cwd)]).slice(0, 25).map((directory) => contractHome(directory)),
        );
    });

    return api;
};
