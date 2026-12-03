import { useCallback, useEffect, useReducer, useState } from 'react';

import type { AgentEvent, AgentInfo, PermissionDecision, TranscriptBlock, TranscriptMessage } from '../../shared/types.ts';
import { liveSocket, type Connection } from './liveSocket.ts';
import type { ThreadEntry, ToolResult } from './thread.ts';

export type PermissionRequest = Extract<AgentEvent, { kind: 'permission_request' }>;

export type LiveItem =
    | { kind: 'history'; key: string; messages: TranscriptMessage[] }
    | { kind: 'user'; key: string; text: string }
    | { kind: 'assistant'; key: string; messageId: string; blocks: TranscriptBlock[] }
    | { kind: 'result'; key: string; isError: boolean; text?: string | undefined; costUsd?: number | undefined; durationMs?: number | undefined }
    | { kind: 'notice'; key: string; level: 'info' | 'warning' | 'error'; text: string };

export type AgentStreamState = {
    info?: AgentInfo | undefined;
    items: LiveItem[];
    subagents: Record<string, ThreadEntry[]>;
    results: Record<string, ToolResult>;
    /** Text streamed so far, per assistant message id. Cleared when the full block arrives. */
    deltas: Record<string, string>;
    permissions: PermissionRequest[];
    /** The server no longer knows this agent. */
    gone: boolean;
    nextKey: number;
};

const initialState: AgentStreamState = {
    items: [],
    subagents: {},
    results: {},
    deltas: {},
    permissions: [],
    gone: false,
    nextKey: 0,
};

type Action = { type: 'reset' } | { type: 'event'; event: AgentEvent } | { type: 'error'; message: string };

/** Errors the server sends when an agent id is unknown (deleted, dismissed, never existed). */
const GONE = /no longer exists|unknown (worker|agent)|not found/i;

const withoutKey = (record: Record<string, string>, key: string) => {
    if (!(key in record)) {
        return record;
    }
    const { [key]: _removed, ...rest } = record;
    return rest;
};

const mergeAssistant = (list: ThreadEntry[], messageId: string, key: string, blocks: TranscriptBlock[]): ThreadEntry[] => {
    const index = list.findLastIndex((entry) => entry.kind === 'assistant' && entry.messageId === messageId);
    const existing = list[index];
    if (existing?.kind === 'assistant') {
        return list.with(index, { ...existing, blocks: [...existing.blocks, ...blocks] });
    }
    return [...list, { kind: 'assistant', key, messageId, blocks }];
};

const applyEvent = (state: AgentStreamState, event: AgentEvent): AgentStreamState => {
    const key = `e${state.nextKey}`;
    const next = { ...state, nextKey: state.nextKey + 1 };
    switch (event.kind) {
        case 'info':
            return { ...next, info: event.info, gone: false };
        case 'history':
            // A history (first subscribe of a stopped or resumed agent) replaces the whole conversation.
            return {
                ...initialState,
                info: state.info,
                nextKey: state.nextKey + 1,
                items: [{ kind: 'history', key, messages: event.messages }],
            };
        case 'user':
            return { ...next, items: [...state.items, { kind: 'user', key: event.id, text: event.text }] };
        case 'assistant_delta':
            return { ...state, deltas: { ...state.deltas, [event.messageId]: (state.deltas[event.messageId] ?? '') + event.text } };
        case 'assistant': {
            if (event.parentToolUseId !== null) {
                const current = state.subagents[event.parentToolUseId] ?? [];
                return {
                    ...next,
                    subagents: {
                        ...state.subagents,
                        [event.parentToolUseId]: mergeAssistant(current, event.messageId, key, event.blocks),
                    },
                };
            }
            const index = state.items.findLastIndex((item) => item.kind === 'assistant' && item.messageId === event.messageId);
            const existing = state.items[index];
            const items =
                existing?.kind === 'assistant'
                    ? state.items.with(index, { ...existing, blocks: [...existing.blocks, ...event.blocks] })
                    : [...state.items, { kind: 'assistant' as const, key, messageId: event.messageId, blocks: event.blocks }];
            return { ...next, items, deltas: withoutKey(state.deltas, event.messageId) };
        }
        case 'tool_result':
            return {
                ...state,
                results: { ...state.results, [event.toolUseId]: { content: event.content, isError: event.isError } },
            };
        case 'permission_request':
            return {
                ...state,
                permissions: [...state.permissions.filter((request) => request.requestId !== event.requestId), event],
            };
        case 'permission_resolved':
            return { ...state, permissions: state.permissions.filter((request) => request.requestId !== event.requestId) };
        case 'result':
            return {
                ...next,
                deltas: {},
                items: [
                    ...state.items,
                    { kind: 'result', key, isError: event.isError, text: event.text, costUsd: event.costUsd, durationMs: event.durationMs },
                ],
            };
        case 'notice':
            return { ...next, items: [...state.items, { kind: 'notice', key, level: event.level, text: event.text }] };
        default:
            return state;
    }
};

const reducer = (state: AgentStreamState, action: Action): AgentStreamState => {
    switch (action.type) {
        case 'reset':
            return { ...initialState, info: state.info };
        case 'event':
            return applyEvent(state, action.event);
        case 'error':
            if (GONE.test(action.message)) {
                return { ...state, gone: true };
            }
            return {
                ...state,
                nextKey: state.nextKey + 1,
                items: [...state.items, { kind: 'notice', key: `e${state.nextKey}`, level: 'error', text: action.message }],
            };
    }
};

export const useConnection = () => {
    const [connection, setConnection] = useState<Connection>('connecting');
    useEffect(() => liveSocket.subscribeStatus(setConnection), []);
    return connection;
};

/** Live conversation of one agent (the dispatcher or a worker) over the shared WebSocket. */
export const useAgentStream = (agentId: string) => {
    const [state, dispatch] = useReducer(reducer, initialState);
    const connection = useConnection();

    useEffect(() => {
        dispatch({ type: 'reset' });
        return liveSocket.subscribeAgent(agentId, {
            onReset: () => dispatch({ type: 'reset' }),
            onEvent: (event) => dispatch({ type: 'event', event }),
            onError: (message) => dispatch({ type: 'error', message }),
        });
    }, [agentId]);

    const sendText = useCallback((text: string) => liveSocket.send({ type: 'send', agentId, text }), [agentId]);

    const decide = useCallback(
        (requestId: string, decision: PermissionDecision, answers?: Record<string, string>) =>
            liveSocket.send({ type: 'permission', agentId, requestId, decision, ...(answers && { answers }) }),
        [agentId],
    );

    const interrupt = useCallback(() => liveSocket.send({ type: 'interrupt', agentId }), [agentId]);

    return { state, connection, sendText, decide, interrupt };
};
