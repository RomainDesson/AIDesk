import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';

import { SDK_CLIENT_APP } from '../../core/appInfo.ts';
import type { AppConfig } from '../../core/config.ts';
import { createRepoLookup } from '../../core/gitRepo.ts';
import { contractHome, expandHome } from '../../core/paths.ts';
import { getFeature } from '../../core/registry.ts';
import { getSession, getTranscript } from '../../core/sessions.ts';
import { workerTicketKeys } from '../../core/ticketKeys.ts';
import {
    hasExpired,
    loadWorkerRecords,
    restoredState,
    RESUME_AFTER_RESTART_MESSAGE,
    saveWorkerRecords,
    shouldResumeAfterRestart,
    type WorkerRecord,
} from '../../core/workersStore.ts';
import type { AgentEffort, AgentModel, PermissionDecision, WorkerInfo } from '../../shared/types.ts';
import { AgentSession } from './agentSession.ts';
import { AgentChannel, type Listener } from './channel.ts';
import { FEATURES_READ_TOOLS, featuresMcpServer } from './featuresMcp.ts';
import { workerPrompt } from './prompts.ts';
import { workerEvent, type WorkerEvent } from './workerEvents.ts';

const IDLE_STOP_MS = 20 * 60_000;
const REAPER_INTERVAL_MS = 60_000;
const PERSIST_DELAY_MS = 300;
const MAX_TITLE = 80;

export type StartWorkerInput = {
    title: string;
    task?: string | undefined;
    cwd: string;
    featureSlug?: string | undefined;
    ticketKeys?: string[] | undefined;
    model?: AgentModel | undefined;
    effort?: AgentEffort | undefined;
    createdBy: 'dispatcher' | 'user';
    /** Continue an existing Claude Code session instead of starting a new one. */
    resumeSessionId?: string | undefined;
};

/** The SDK `query()` options for a model and an effort: `default` leaves the model to the user's settings. */
export const modelOptions = ({ model, effort }: { model: AgentModel; effort?: AgentEffort | undefined }) => ({
    ...(model !== 'default' && { model }),
    ...(effort && { effort }),
});

export type MessageSource = 'dispatcher' | 'user';

const newWorkerId = () => `w${randomBytes(4).toString('hex')}`;

/** The MCP servers AIDesk gives a worker on top of the user's own: the features one while that module is on. */
export const workerMcpServers = (modules: AppConfig['modules']): Record<string, McpServerConfig> =>
    modules.features ? { features: featuresMcpServer() } : {};

const assertDirectory = async (cwd: string) => {
    const absolute = path.resolve(expandHome(cwd));
    const info = await stat(absolute).catch(() => undefined);
    if (!info?.isDirectory()) {
        throw new Error(`Working directory not found: ${cwd}`);
    }
    return absolute;
};

/** A worker whose session cannot be looked up stays on the board. */
const sessionHasExpired = async (record: WorkerRecord, now: number) => {
    if (!record.sessionId || record.dismissed) {
        return false;
    }
    try {
        const session = await getSession(record.sessionId);
        return hasExpired(record, session !== undefined, now);
    } catch (error) {
        console.error(`Looking up the session of worker ${record.id} failed:`, error);
        return false;
    }
};

/** Live states sort first on the board. */
const STATE_ORDER: Record<WorkerInfo['state'], number> = {
    requires_action: 0,
    running: 1,
    starting: 1,
    idle: 2,
    error: 3,
    stopped: 4,
};

export const createWorkerManager = async (getConfig: () => Promise<AppConfig>) => {
    const loaded = await loadWorkerRecords();
    const records = new Map<string, WorkerRecord>(loaded.map((record) => [record.id, restoredState(record)]));
    const live = new Map<string, AgentSession>();
    const spawning = new Map<string, Promise<AgentSession>>();
    const channels = new Map<string, AgentChannel>();
    const changeListeners = new Set<() => void>();
    const eventListeners = new Set<(event: WorkerEvent) => void>();
    /** Each worker as it was at its last change: what an event compares against. */
    const previousInfo = new Map<string, WorkerInfo>();
    /** Workers stopped on request (you, the dispatcher, the idle reaper): their stop wakes nobody. */
    const stopRequested = new Set<string>();
    /** Workers whose turn you or the dispatcher interrupted: the end of that turn wakes nobody. */
    const interruptRequested = new Set<string>();
    let persistTimer: NodeJS.Timeout | undefined;
    // Nothing to persist: only the board needs to hear about it.
    const repoOf = createRepoLookup(() => changeListeners.forEach((listener) => listener()));

    const channelOf = (id: string) => {
        let channel = channels.get(id);
        if (!channel) {
            channel = new AgentChannel(id);
            channels.set(id, channel);
        }
        return channel;
    };

    const recordOf = (id: string) => {
        const record = records.get(id);
        if (!record || record.dismissed) {
            throw new Error(`Unknown worker "${id}"`);
        }
        return record;
    };

    const info = (record: WorkerRecord): WorkerInfo => {
        const session = live.get(record.id);
        return {
            kind: 'worker',
            id: record.id,
            sessionId: session?.runtime.sessionId ?? record.sessionId,
            title: record.title,
            task: record.task,
            cwd: contractHome(record.cwd),
            repo: repoOf(record.cwd),
            featureSlug: record.featureSlug,
            ticketKeys: record.ticketKeys,
            model: record.model,
            effort: record.effort,
            createdBy: record.createdBy,
            state: session?.runtime.state ?? record.lastState,
            pendingPrompts: session?.pendingPrompts ?? [],
            lastText: session?.runtime.lastText ?? record.lastText,
            costUsd: session?.runtime.costUsd ?? record.costUsd,
            createdAt: record.createdAt,
            lastActivity: session?.runtime.lastActivity ?? record.lastActivity,
        };
    };

    const persistSoon = () => {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
            void saveWorkerRecords([...records.values()]).catch((error: unknown) => console.error('Saving workers failed:', error));
        }, PERSIST_DELAY_MS);
    };

    const notify = () => {
        persistSoon();
        changeListeners.forEach((listener) => listener());
    };

    /** Compares a worker with its last change: a change that matters goes to the event listeners. */
    const emitEvent = (id: string) => {
        const record = records.get(id);
        if (!record) {
            return;
        }
        const current = info(record);
        const previous = previousInfo.get(id);
        previousInfo.set(id, current);
        // The interrupt mark lasts until the worker is idle again.
        const interrupted = current.state === 'idle' && previous?.state !== 'idle' && interruptRequested.delete(id);
        const event = previous && !interrupted && workerEvent(previous, current, { stopRequested: stopRequested.has(id) });
        if (event) {
            eventListeners.forEach((listener) => listener(event));
        }
    };

    const stopOnRequest = (id: string) => {
        stopRequested.add(id);
        live.get(id)?.stop();
    };

    /** Copies the live runtime into the persisted record. */
    const sync = (id: string, session: AgentSession) => {
        const record = records.get(id);
        if (!record) {
            return;
        }
        records.set(id, {
            ...record,
            sessionId: session.runtime.sessionId ?? record.sessionId,
            lastActivity: session.runtime.lastActivity,
            lastState: session.runtime.state,
            lastText: session.runtime.lastText ?? record.lastText,
            costUsd: session.runtime.costUsd,
        });
    };

    const spawn = async (record: WorkerRecord) => {
        stopRequested.delete(record.id);
        interruptRequested.delete(record.id);
        const config = await getConfig();
        const feature = record.featureSlug ? await getFeature(record.featureSlug) : undefined;
        const session = new AgentSession({
            channel: channelOf(record.id),
            promptable: true,
            resumeSessionId: record.sessionId,
            initialRuntime: {
                state: 'starting',
                sessionId: record.sessionId,
                lastActivity: Date.now(),
                lastText: record.lastText,
                costUsd: record.costUsd,
            },
            sdkOptions: {
                cwd: record.cwd,
                ...modelOptions(record),
                ...(config.claudeExecutable && { pathToClaudeCodeExecutable: expandHome(config.claudeExecutable) }),
                // Same behaviour as Claude Code: your CLAUDE.md, skills, MCP servers, hooks and permission rules.
                settingSources: ['user', 'project', 'local'],
                systemPrompt: { type: 'preset', preset: 'claude_code', append: workerPrompt(record.title, record.createdBy, feature, config.modules) },
                // Like your terminal sessions: the classifier approves safe calls; what it cannot decide reaches the board.
                permissionMode: 'auto',
                mcpServers: workerMcpServers(config.modules),
                allowedTools: config.modules.features ? FEATURES_READ_TOOLS : [],
                env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: SDK_CLIENT_APP },
            },
            describe: () => info(records.get(record.id) ?? record),
            onChange: (current) => {
                if (live.get(record.id) === current) {
                    sync(record.id, current);
                    notify();
                    emitEvent(record.id);
                }
            },
            onExit: (current) => {
                if (live.get(record.id) === current) {
                    sync(record.id, current);
                    live.delete(record.id);
                    notify();
                }
            },
        });
        live.set(record.id, session);
        await session.start();
        return session;
    };

    /** The live session of a worker, resuming its conversation when it was stopped. */
    const ensureLive = (id: string) => {
        const current = live.get(id);
        if (current?.alive) {
            return Promise.resolve(current);
        }
        const pending = spawning.get(id);
        if (pending) {
            return pending;
        }
        const started = spawn(recordOf(id)).finally(() => spawning.delete(id));
        spawning.set(id, started);
        return started;
    };

    const start = async (input: StartWorkerInput): Promise<WorkerInfo> => {
        const cwd = await assertDirectory(input.cwd);
        const title = input.title.trim().slice(0, MAX_TITLE);
        if (!title) {
            throw new Error('A worker needs a title');
        }
        if (input.featureSlug && !(await getFeature(input.featureSlug))) {
            throw new Error(`Unknown feature "${input.featureSlug}"`);
        }
        const config = await getConfig();
        const now = Date.now();
        let id = newWorkerId();
        while (records.has(id)) {
            id = newWorkerId();
        }
        const record: WorkerRecord = {
            id,
            sessionId: input.resumeSessionId,
            title,
            task: input.task?.trim() || undefined,
            cwd,
            featureSlug: input.featureSlug,
            ticketKeys: workerTicketKeys({ title, tickets: input.ticketKeys }),
            model: input.model ?? config.roles.worker.model,
            effort: input.effort ?? config.roles.worker.effort,
            createdBy: input.createdBy,
            createdAt: now,
            lastActivity: now,
            lastState: 'starting',
            costUsd: 0,
            dismissed: false,
        };
        records.set(id, record);
        notify();
        try {
            const session = await ensureLive(id);
            if (record.task) {
                session.send(record.task);
            }
        } catch (error) {
            records.set(id, { ...record, lastState: 'error' });
            notify();
            throw error;
        }
        return info(records.get(id) ?? record);
    };

    const send = async (id: string, text: string, from: MessageSource) => {
        recordOf(id);
        const wasLive = live.get(id)?.alive ?? false;
        const session = await ensureLive(id);
        session.send(text);
        return { resumed: !wasLive };
    };

    /** Adopt a past Claude Code session as a worker (or return the worker that already has it). */
    const resumeSession = async (sessionId: string, model?: AgentModel, effort?: AgentEffort): Promise<WorkerInfo> => {
        const existing = [...records.values()].find((record) => record.sessionId === sessionId && !record.dismissed);
        if (existing) {
            await ensureLive(existing.id);
            return info(records.get(existing.id) ?? existing);
        }
        const session = await getSession(sessionId);
        if (!session?.cwd) {
            throw new Error(`Session ${sessionId} not found`);
        }
        return start({
            title: session.title,
            cwd: session.cwd,
            ticketKeys: session.ticketKeys,
            model,
            effort,
            createdBy: 'user',
            resumeSessionId: sessionId,
        });
    };

    /** Subscribing to a stopped worker replays its transcript; it resumes only when it gets a message. */
    const subscribe = (id: string, listener: Listener) => {
        const record = recordOf(id);
        const channel = channelOf(id);
        const unsubscribe = channel.subscribe(listener);
        if (channel.isEmpty && !live.get(id)?.alive) {
            channel.emit({ kind: 'info', info: info(record) });
            if (record.sessionId) {
                void getTranscript(record.sessionId)
                    .then((messages) => {
                        if (!live.get(id)?.alive) {
                            channel.emit({ kind: 'history', messages });
                        }
                    })
                    .catch(() => undefined);
            }
        }
        return unsubscribe;
    };

    const stop = (id: string) => {
        recordOf(id);
        stopOnRequest(id);
    };

    const dismiss = (id: string) => {
        const record = recordOf(id);
        stopOnRequest(id);
        records.set(id, { ...record, dismissed: true });
        channels.delete(id);
        notify();
    };

    const reaper = setInterval(() => {
        const now = Date.now();
        live.forEach((session, id) => {
            const idleTooLong = session.runtime.state === 'idle' && now - session.runtime.lastActivity > IDLE_STOP_MS;
            if (idleTooLong && (channels.get(id)?.listenerCount ?? 0) === 0) {
                stopOnRequest(id);
            }
        });
    }, REAPER_INTERVAL_MS);
    reaper.unref();

    const now = Date.now();
    loaded
        .filter((record) => shouldResumeAfterRestart(record, now))
        .forEach((record) => {
            void send(record.id, RESUME_AFTER_RESTART_MESSAGE, 'dispatcher').catch((error: unknown) =>
                console.error(`Resuming worker ${record.id} after a restart failed:`, error),
            );
        });

    // Claude Code deletes sessions after 30 days: their workers leave the board, as with ✕. Looked up together.
    const expired = await Promise.all(loaded.map((record) => sessionHasExpired(record, now)));
    loaded.filter((_, index) => expired[index]).forEach((record) => dismiss(record.id));

    return {
        list: (): WorkerInfo[] =>
            [...records.values()]
                .filter((record) => !record.dismissed)
                .map(info)
                .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.lastActivity - a.lastActivity),
        get: (id: string) => info(recordOf(id)),
        has: (id: string) => records.has(id) && !records.get(id)?.dismissed,
        start,
        send,
        resumeSession,
        subscribe,
        resolvePermission: (id: string, requestId: string, decision: PermissionDecision, answers?: Record<string, string>) =>
            live.get(id)?.resolvePermission(requestId, decision, answers) ?? false,
        interrupt: async (id: string) => {
            const session = live.get(id);
            // An idle worker has no turn to end: a mark would swallow the end of its next one.
            if (session && session.runtime.state !== 'idle') {
                interruptRequested.add(id);
            }
            await session?.interrupt();
        },
        stop,
        dismiss,
        stopAll: async () => {
            live.forEach((_, id) => stopOnRequest(id));
            clearTimeout(persistTimer);
            await saveWorkerRecords([...records.values()]);
        },
        onChange: (listener: () => void) => {
            changeListeners.add(listener);
            return () => {
                changeListeners.delete(listener);
            };
        },
        /** A finished turn, a question, an error or a stop nobody asked for. */
        onEvent: (listener: (event: WorkerEvent) => void) => {
            eventListeners.add(listener);
            return () => {
                eventListeners.delete(listener);
            };
        },
    };
};

export type WorkerManager = Awaited<ReturnType<typeof createWorkerManager>>;
