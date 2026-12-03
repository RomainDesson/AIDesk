import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { SDK_CLIENT_APP } from '../../core/appInfo.ts';
import type { AppConfig } from '../../core/config.ts';
import { readJson, writeJson } from '../../core/jsonStore.ts';
import { readMarkdownSection } from '../../core/markdownSection.ts';
import { contractHome, dataDir, dataFile, expandHome, HOME } from '../../core/paths.ts';
import type { Project } from '../../core/projects.ts';
import { getSession } from '../../core/sessions.ts';
import { dispatcherId, type DispatcherInfo, type PermissionDecision } from '../../shared/types.ts';
import { AgentSession } from './agentSession.ts';
import { AgentChannel, type Listener } from './channel.ts';
import { createHiveServer, type HiveDeps } from './hiveTools.ts';
import { dispatcherPrompt } from './prompts.ts';
import { createEventBatcher, formatEventBatch, type WorkerEvent } from './workerEvents.ts';
import { modelOptions } from './workerManager.ts';

/** Worker events of one window reach the dispatcher as one message: a burst costs one turn. */
const EVENT_WINDOW_MS = 20_000;

const stateSchema = z.object({ sessionId: z.string().optional(), startedOn: z.string().optional() });

/** The Général keeps `dispatcher.json`; each project's orchestrator has `orchestrators/<slug>.json`. */
export const dispatcherStateFile = (project?: string) => dataFile(project ? path.join('orchestrators', `${project}.json`) : 'dispatcher.json');

/** The dispatcher runs without the user's settings: it gets this list of its CLAUDE.md through its prompt. */
const USER_CLAUDE_MD = path.join(HOME, '.claude', 'CLAUDE.md');
const DECISIONS_HEADING = 'Decisions that need the user';

export const EXPIRED_CONVERSATION_NOTICE =
    'Conversation précédente expirée (Claude Code efface les sessions de plus de 30 jours) : nouvelle conversation.';

export const NEW_DAY_NOTICE = 'Nouvelle journée : nouvelle conversation, pour que l\'historique ne grossisse pas sans fin.';

/** Days are `YYYY-MM-DD`. A conversation without a known day is kept: it joins today's. */
export const isNewDay = (startedOn: string | undefined, today: string) => startedOn !== undefined && startedOn !== today;

const dayOf = (date: Date) => {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Claude Code deletes old sessions (`cleanupPeriodDays`): a saved session that is gone starts a new conversation. */
export const resumeTarget = async (
    savedSessionId: string | undefined,
    lookup: (sessionId: string) => Promise<unknown>,
): Promise<{ sessionId?: string; expired: boolean }> => {
    if (!savedSessionId) {
        return { expired: false };
    }
    // A check that fails proves nothing: resume as before rather than block the dispatcher.
    const gone = await lookup(savedSessionId).then(
        (session) => session === undefined,
        () => false,
    );
    return gone ? { expired: true } : { sessionId: savedSessionId, expired: false };
};

/**
 * The agent you talk to: the Général, or the orchestrator of `project`. It cannot work by construction:
 * no built-in tools, no settings (so no MCP servers, skills or hooks of yours), only the in-process `hive` tools.
 */
export const createDispatcher = ({
    getConfig,
    hiveDeps,
    project,
}: {
    getConfig: () => Promise<AppConfig>;
    hiveDeps: HiveDeps;
    project?: Project | undefined;
}) => {
    const id = dispatcherId(project?.slug);
    const stateFile = () => dispatcherStateFile(project?.slug);
    const channel = new AgentChannel(id);
    let session: AgentSession | undefined;
    let starting: Promise<AgentSession> | undefined;
    let savedSessionId: string | undefined;
    let startedOn: string | undefined;
    let model: DispatcherInfo['model'] = 'sonnet';
    /** Stopped for good (shutdown, project removed): a pending batch of events no longer starts it. */
    let stopped = false;
    const changeListeners = new Set<() => void>();

    const info = (): DispatcherInfo => ({
        kind: 'dispatcher',
        id,
        sessionId: session?.runtime.sessionId ?? savedSessionId,
        model,
        state: session?.alive ? session.runtime.state : 'stopped',
        lastActivity: session?.runtime.lastActivity ?? Date.now(),
    });

    const saveSessionId = async (sessionId: string | undefined) => {
        if (sessionId === savedSessionId) {
            return;
        }
        savedSessionId = sessionId;
        startedOn = sessionId ? (startedOn ?? dayOf(new Date())) : undefined;
        await writeJson(stateFile(), sessionId ? { sessionId, startedOn } : {});
    };

    const spawn = async () => {
        const config = await getConfig();
        model = config.roles.orchestrator.model;
        const state = await readJson(stateFile(), stateSchema, (): z.infer<typeof stateSchema> => ({}));
        savedSessionId = state.sessionId;
        startedOn = state.startedOn;
        const { sessionId, expired } = await resumeTarget(savedSessionId, getSession);
        if (expired) {
            // Like "New conversation": forget it, so the notice shows once.
            await saveSessionId(undefined);
            channel.emit({ kind: 'notice', level: 'info', text: EXPIRED_CONVERSATION_NOTICE });
        } else if (sessionId && isNewDay(startedOn, dayOf(new Date()))) {
            await saveSessionId(undefined);
            channel.emit({ kind: 'notice', level: 'info', text: NEW_DAY_NOTICE });
        }
        const resumeId = savedSessionId;
        if (resumeId && !startedOn) {
            // A state file from before the days were kept: the conversation counts from today.
            startedOn = dayOf(new Date());
            await writeJson(stateFile(), { sessionId: resumeId, startedOn });
        }
        const cwd = dataDir();
        await mkdir(cwd, { recursive: true, mode: 0o700 });
        const decisions = await readMarkdownSection(USER_CLAUDE_MD, DECISIONS_HEADING);
        const created = new AgentSession({
            channel,
            promptable: false,
            resumeSessionId: resumeId,
            initialRuntime: { state: 'starting', sessionId: resumeId, lastActivity: Date.now(), costUsd: 0 },
            sdkOptions: {
                cwd,
                ...modelOptions(config.roles.orchestrator),
                ...(config.claudeExecutable && { pathToClaudeCodeExecutable: expandHome(config.claudeExecutable) }),
                settingSources: [],
                tools: [],
                // Modules and decisions are read once per conversation: a change applies from the next "New conversation".
                systemPrompt: dispatcherPrompt({
                    featuresRoot: contractHome(expandHome(config.featuresRoot)),
                    modules: config.modules,
                    decisions,
                    project,
                }),
                mcpServers: { hive: createHiveServer(hiveDeps, config.modules, project) },
                allowedTools: ['mcp__hive'],
                // Anything not pre-approved is refused without asking: the dispatcher has nothing else anyway.
                permissionMode: 'dontAsk',
                env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: SDK_CLIENT_APP },
            },
            describe: info,
            onChange: (current) => {
                if (current.runtime.sessionId) {
                    void saveSessionId(current.runtime.sessionId);
                }
                if (current.runtime.state === 'idle') {
                    workerEvents.dispatcherFree();
                }
                changeListeners.forEach((listener) => listener());
            },
            onExit: (current) => {
                if (session === current) {
                    session = undefined;
                }
                // A resume that fails (session file gone…) must not fail forever: start fresh next time.
                if (current.runtime.state === 'error') {
                    void saveSessionId(undefined);
                }
                changeListeners.forEach((listener) => listener());
            },
        });
        session = created;
        await created.start();
        return created;
    };

    /** A dispatcher left running past midnight starts its new conversation on the next message or event. */
    const rollOverDay = async () => {
        if (session?.alive && isNewDay(startedOn, dayOf(new Date()))) {
            session.stop();
            session = undefined;
            await saveSessionId(undefined);
            channel.emit({ kind: 'notice', level: 'info', text: NEW_DAY_NOTICE });
        }
    };

    const ensureLive = () => {
        if (session?.alive) {
            return Promise.resolve(session);
        }
        starting ??= spawn().finally(() => {
            starting = undefined;
        });
        return starting;
    };

    const send = async (text: string) => {
        await rollOverDay();
        return (await ensureLive()).send(text);
    };

    // Proactive dispatcher: worker events come in as a message, like yours, once its current turn ends.
    const workerEvents = createEventBatcher({
        windowMs: EVENT_WINDOW_MS,
        isBusy: () => session?.runtime.state === 'running',
        send: (events) => {
            if (stopped) {
                return;
            }
            send(formatEventBatch(events)).catch((error: unknown) =>
                channel.emit({ kind: 'notice', level: 'error', text: error instanceof Error ? error.message : String(error) }),
            );
        },
    });
    return {
        info,
        /** A worker event the registry routed here. */
        handleWorkerEvent: (event: WorkerEvent) => {
            void getConfig().then((config) => {
                if (config.proactiveDispatcher) {
                    workerEvents.push(event);
                }
            });
        },
        /** Starts the dispatcher lazily: opening the Desk is enough. */
        subscribe: (listener: Listener) => {
            const unsubscribe = channel.subscribe(listener);
            void ensureLive().catch((error: unknown) =>
                channel.emit({ kind: 'notice', level: 'error', text: error instanceof Error ? error.message : String(error) }),
            );
            return unsubscribe;
        },
        send,
        interrupt: async () => {
            await session?.interrupt();
        },
        /** The dispatcher never asks, but keep the WebSocket contract uniform. */
        resolvePermission: (requestId: string, decision: PermissionDecision) => session?.resolvePermission(requestId, decision) ?? false,
        /** New conversation: forget the session, start fresh on the next message. */
        reset: async () => {
            session?.stop();
            session = undefined;
            await saveSessionId(undefined);
            channel.clear();
            channel.emit({ kind: 'history', messages: [] });
            channel.emit({ kind: 'info', info: info() });
            changeListeners.forEach((listener) => listener());
            return info();
        },
        stop: () => {
            stopped = true;
            session?.stop();
        },
        onChange: (listener: () => void) => {
            changeListeners.add(listener);
            return () => {
                changeListeners.delete(listener);
            };
        },
    };
};

export type Dispatcher = ReturnType<typeof createDispatcher>;
