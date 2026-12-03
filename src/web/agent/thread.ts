import { createContext, useContext, type ReactNode } from 'react';

import type { TranscriptBlock, TranscriptMessage } from '../../shared/types.ts';

export type ToolResult = { content: string; isError: boolean };

/** One bubble of the conversation. Consecutive assistant messages of a transcript are merged into one entry. */
export type ThreadEntry =
    | { kind: 'user'; key: string; text: string }
    | { kind: 'assistant'; key: string; messageId?: string | undefined; blocks: TranscriptBlock[] };

export type Thread = {
    main: ThreadEntry[];
    /** Subagent entries, keyed by the id of the Task/Agent tool use that spawned them. */
    subagents: Record<string, ThreadEntry[]>;
    /** Tool results, keyed by tool use id. */
    results: Record<string, ToolResult>;
};

const appendAssistant = (list: ThreadEntry[], key: string, blocks: TranscriptBlock[]) => {
    const last = list.at(-1);
    if (last?.kind === 'assistant') {
        list[list.length - 1] = { ...last, blocks: [...last.blocks, ...blocks] };
    } else {
        list.push({ kind: 'assistant', key, blocks });
    }
};

/** Builds the display thread of a saved transcript: tool results paired by id, subagent messages nested. */
export const threadFromTranscript = (messages: TranscriptMessage[]): Thread => {
    const thread: Thread = { main: [], subagents: {}, results: {} };
    messages.forEach((message) => {
        message.blocks.forEach((block) => {
            if (block.kind === 'tool_result') {
                thread.results[block.toolUseId] = { content: block.content, isError: block.isError };
            }
        });
        const target =
            message.parentToolUseId === null ? thread.main : (thread.subagents[message.parentToolUseId] ??= []);

        if (message.role === 'user') {
            // A subagent's prompt is already shown as the input of the tool that started it.
            const text = message.blocks
                .flatMap((block) => (block.kind === 'text' ? [block.text] : block.kind === 'image' ? ['[image]'] : []))
                .join('\n\n');
            if (text && message.parentToolUseId === null) {
                target.push({ kind: 'user', key: message.uuid, text });
            }
            return;
        }
        const blocks = message.blocks.filter((block) => block.kind !== 'tool_result');
        if (message.role === 'assistant' && blocks.length > 0) {
            appendAssistant(target, message.uuid, blocks);
        }
    });
    return thread;
};

export type ToolUseBlock = Extract<TranscriptBlock, { kind: 'tool_use' }>;

export type ThreadContextValue = Pick<Thread, 'subagents' | 'results'> & {
    /** True in a live conversation: a tool use without result is still running. */
    live: boolean;
    /** Custom rendering of some tool uses (the dispatcher's chips). `undefined` falls back to the default row. */
    renderTool?: ((block: ToolUseBlock, result: ToolResult | undefined) => ReactNode | undefined) | undefined;
};

export const ThreadContext = createContext<ThreadContextValue>({ subagents: {}, results: {}, live: false });

export const useThread = () => useContext(ThreadContext);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const str = (value: unknown) => (typeof value === 'string' ? value : undefined);

const compactJson = (value: unknown, max = 140) => {
    let text: string;
    try {
        text = JSON.stringify(value) ?? '';
    } catch {
        text = String(value);
    }
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const firstLine = (text: string, max = 220) => {
    const line = text.split('\n')[0] ?? '';
    return line.length > max || text.includes('\n') ? `${line.slice(0, max)}…` : line;
};

/** Tool name + the one detail worth seeing without expanding. */
export const describeTool = (name: string, input: unknown): { label: string; detail: string } => {
    const fields = isRecord(input) ? input : {};
    const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
    if (mcp) {
        return { label: `${mcp[1]} · ${mcp[2]}`, detail: Object.keys(fields).length > 0 ? compactJson(fields) : '' };
    }
    switch (name) {
        case 'Bash':
            return { label: name, detail: firstLine(str(fields.command) ?? '') };
        case 'Read':
        case 'Edit':
        case 'Write':
        case 'MultiEdit':
            return { label: name, detail: str(fields.file_path) ?? '' };
        case 'NotebookEdit':
            return { label: name, detail: str(fields.notebook_path) ?? str(fields.file_path) ?? '' };
        case 'Grep':
        case 'Glob':
            return {
                label: name,
                detail: [str(fields.pattern), str(fields.path) && `in ${str(fields.path)}`].filter(Boolean).join(' '),
            };
        case 'WebFetch':
            return { label: name, detail: str(fields.url) ?? '' };
        case 'WebSearch':
            return { label: name, detail: str(fields.query) ?? '' };
        case 'Task':
        case 'Agent':
            return {
                label: str(fields.subagent_type) ? `${name} · ${str(fields.subagent_type)}` : name,
                detail: str(fields.description) ?? '',
            };
        case 'Skill':
            return { label: name, detail: str(fields.skill) ?? str(fields.command) ?? '' };
        case 'TodoWrite':
            return { label: 'Todos', detail: Array.isArray(fields.todos) ? `${fields.todos.length} items` : '' };
        default:
            return { label: name, detail: Object.keys(fields).length > 0 ? compactJson(fields) : '' };
    }
};

export const prettyJson = (value: unknown) => {
    try {
        return JSON.stringify(value, null, 2) ?? '';
    } catch {
        return String(value);
    }
};
