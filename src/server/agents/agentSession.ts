import { randomUUID } from 'node:crypto';

import {
    query,
    type CanUseTool,
    type Options,
    type PermissionResult,
    type PermissionUpdate,
    type Query,
    type SDKMessage,
    type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

import { getTranscript, invalidateSessions, toBlocks } from '../../core/sessions.ts';
import type { AgentInfo, AgentState, PendingPrompt, PermissionDecision } from '../../shared/types.ts';
import { createAsyncQueue } from './asyncQueue.ts';
import type { AgentChannel } from './channel.ts';
import { summarisePrompt } from './guard.ts';

const LAST_TEXT_LENGTH = 600;

type PendingPermission = {
    prompt: PendingPrompt;
    input: Record<string, unknown>;
    suggestions: PermissionUpdate[] | undefined;
    resolve: (result: PermissionResult) => void;
};

export type AgentRuntime = {
    state: AgentState;
    sessionId?: string | undefined;
    lastActivity: number;
    lastText?: string | undefined;
    costUsd: number;
};

export type AgentSessionOptions = {
    channel: AgentChannel;
    /** SDK options, without `prompt` and `canUseTool`. */
    sdkOptions: Omit<Options, 'canUseTool'>;
    /** Workers ask you through the board; the dispatcher never asks (it only has its own tools). */
    promptable: boolean;
    /** Session to continue; its transcript is replayed to viewers first. */
    resumeSessionId?: string | undefined;
    initialRuntime: AgentRuntime;
    describe: (session: AgentSession) => AgentInfo;
    /** Runtime metadata changed: state, session id, prompts, last text or cost. */
    onChange: (session: AgentSession) => void;
    /** The process is gone (stopped, crashed or ended). Called once. */
    onExit: (session: AgentSession) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const truncate = (text: string) => (text.length > LAST_TEXT_LENGTH ? `${text.slice(0, LAST_TEXT_LENGTH - 1)}…` : text);

/** One Claude Code process (Agent SDK `query()` in streaming-input mode) feeding an AgentChannel. */
export class AgentSession {
    readonly runtime: AgentRuntime;
    private readonly queue = createAsyncQueue<SDKUserMessage>();
    private readonly pending = new Map<string, PendingPermission>();
    private sdkQuery: Query | undefined;
    private currentMessageId: string | undefined;
    private exited = false;
    private readonly baseCost: number;

    constructor(private readonly options: AgentSessionOptions) {
        this.runtime = { ...options.initialRuntime };
        this.baseCost = options.initialRuntime.costUsd;
    }

    get alive() {
        return !this.exited;
    }

    get pendingPrompts(): PendingPrompt[] {
        return [...this.pending.values()].map((pending) => pending.prompt);
    }

    private changed() {
        this.runtime.lastActivity = Date.now();
        this.options.channel.emit({ kind: 'info', info: this.options.describe(this) });
        this.options.onChange(this);
    }

    private setState(state: AgentState) {
        this.runtime.state = state;
        this.changed();
    }

    async start() {
        this.runtime.state = 'starting';
        this.changed();
        if (this.options.resumeSessionId) {
            const history = await getTranscript(this.options.resumeSessionId).catch(() => []);
            this.options.channel.emit({ kind: 'history', messages: history });
        }

        const canUseTool: CanUseTool = (toolName, toolInput, { signal, suggestions, decisionReason }) =>
            new Promise<PermissionResult>((resolve) => {
                const requestId = randomUUID();
                this.pending.set(requestId, {
                    prompt: summarisePrompt(requestId, toolName, toolInput),
                    input: toolInput,
                    suggestions,
                    resolve,
                });
                signal.addEventListener('abort', () => {
                    if (this.pending.delete(requestId)) {
                        this.options.channel.emit({ kind: 'permission_resolved', requestId, decision: 'deny' });
                        resolve({ behavior: 'deny', message: 'Cancelled.' });
                        this.changed();
                    }
                });
                this.options.channel.emit({
                    kind: 'permission_request',
                    requestId,
                    toolName,
                    input: toolInput,
                    reason: decisionReason,
                    canAlwaysAllow: (suggestions?.length ?? 0) > 0,
                });
                this.setState('requires_action');
            });

        this.sdkQuery = query({
            prompt: this.queue.iterable,
            options: {
                ...this.options.sdkOptions,
                ...(this.options.resumeSessionId && { resume: this.options.resumeSessionId }),
                ...(this.options.promptable && { canUseTool }),
                includePartialMessages: true,
            },
        });
        this.runtime.state = 'idle';
        this.changed();
        void this.consume(this.sdkQuery);
    }

    private async consume(sdkQuery: Query) {
        try {
            for await (const message of sdkQuery) {
                this.handle(message);
            }
            this.exit('stopped');
        } catch (error) {
            this.options.channel.emit({ kind: 'notice', level: 'error', text: error instanceof Error ? error.message : String(error) });
            this.exit('error');
        }
    }

    private handle(message: SDKMessage) {
        const channel = this.options.channel;
        switch (message.type) {
            case 'system':
                if (message.subtype === 'init') {
                    this.runtime.sessionId = message.session_id;
                    this.changed();
                    const failed = message.mcp_servers.filter((server) => server.status === 'failed');
                    if (failed.length > 0) {
                        channel.emit({
                            kind: 'notice',
                            level: 'warning',
                            text: `MCP server(s) failed to start: ${failed.map((server) => server.name).join(', ')}`,
                        });
                    }
                } else if (message.subtype === 'session_state_changed') {
                    // Pending prompts win: the SDK reports `running` while it waits for our answer.
                    this.setState(this.pending.size > 0 ? 'requires_action' : message.state);
                } else if (message.subtype === 'compact_boundary') {
                    channel.emit({ kind: 'notice', level: 'info', text: 'Conversation compacted.' });
                }
                return;
            case 'stream_event': {
                if (message.parent_tool_use_id !== null) {
                    return;
                }
                const event = message.event;
                if (event.type === 'message_start') {
                    this.currentMessageId = event.message.id;
                } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && this.currentMessageId) {
                    channel.emit({ kind: 'assistant_delta', messageId: this.currentMessageId, text: event.delta.text });
                }
                return;
            }
            case 'assistant': {
                const blocks = toBlocks(message.message.content);
                channel.emit({ kind: 'assistant', messageId: message.message.id, parentToolUseId: message.parent_tool_use_id, blocks });
                const text = message.parent_tool_use_id === null ? blocks.filter((block) => block.kind === 'text').at(-1) : undefined;
                if (text?.kind === 'text') {
                    this.runtime.lastText = truncate(text.text);
                    this.changed();
                }
                return;
            }
            case 'user': {
                const content = isRecord(message.message) ? message.message.content : undefined;
                toBlocks(content).forEach((block) => {
                    if (block.kind === 'tool_result') {
                        channel.emit({
                            kind: 'tool_result',
                            parentToolUseId: message.parent_tool_use_id,
                            toolUseId: block.toolUseId,
                            content: block.content,
                            isError: block.isError,
                        });
                    }
                });
                return;
            }
            case 'result':
                channel.emit({
                    kind: 'result',
                    isError: message.is_error,
                    text: message.subtype === 'success' ? message.result : message.errors.join('\n') || message.subtype,
                    costUsd: message.total_cost_usd,
                    durationMs: message.duration_ms,
                });
                this.runtime.costUsd = this.baseCost + message.total_cost_usd;
                if (message.subtype === 'success' && message.result.trim()) {
                    this.runtime.lastText = truncate(message.result.trim());
                }
                if (this.pending.size === 0 && (this.runtime.state === 'running' || this.runtime.state === 'starting')) {
                    this.runtime.state = 'idle';
                }
                this.changed();
                invalidateSessions();
                return;
            default:
                return;
        }
    }

    send(text: string) {
        if (this.exited) {
            throw new Error('This agent has stopped.');
        }
        const trimmed = text.trim();
        if (!trimmed) {
            return;
        }
        const id = randomUUID();
        this.options.channel.emit({ kind: 'user', id, text: trimmed });
        this.queue.push({
            type: 'user',
            message: { role: 'user', content: trimmed },
            parent_tool_use_id: null,
            uuid: id,
        } as SDKUserMessage);
        this.setState('running');
    }

    resolvePermission(requestId: string, decision: PermissionDecision, answers?: Record<string, string>) {
        const pending = this.pending.get(requestId);
        if (!pending) {
            return false;
        }
        this.pending.delete(requestId);
        const input =
            pending.prompt.toolName === 'AskUserQuestion' && answers ? { ...pending.input, answers } : pending.input;
        if (decision === 'deny') {
            pending.resolve({ behavior: 'deny', message: 'The user denied this action.' });
        } else {
            pending.resolve({
                behavior: 'allow',
                updatedInput: input,
                ...(decision === 'allow_always' && pending.suggestions && { updatedPermissions: pending.suggestions }),
            });
        }
        this.options.channel.emit({ kind: 'permission_resolved', requestId, decision });
        this.setState(this.pending.size === 0 ? 'running' : 'requires_action');
        return true;
    }

    async interrupt() {
        await this.sdkQuery?.interrupt();
    }

    stop() {
        this.exit('stopped');
    }

    private exit(state: 'stopped' | 'error') {
        if (this.exited) {
            return;
        }
        this.exited = true;
        this.pending.forEach((pending) => pending.resolve({ behavior: 'deny', message: 'Stopped.' }));
        this.pending.clear();
        this.queue.end();
        this.sdkQuery?.close();
        this.runtime.state = state;
        this.changed();
        invalidateSessions();
        this.options.onExit(this);
    }
}
