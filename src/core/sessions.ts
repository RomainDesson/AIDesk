import { getSessionInfo, getSessionMessages, listSessions, type SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';

import type { SessionSummary, TranscriptBlock, TranscriptMessage } from '../shared/types.ts';
import { dataDir } from './paths.ts';
import { extractBranchTicketKeys, extractTicketKeys } from './ticketKeys.ts';
import { loadWorkerRecords } from './workersStore.ts';

const LIST_TTL_MS = 15_000;
const MAX_TOOL_RESULT_CHARS = 20_000;

export type RawSession = Omit<SessionSummary, 'features'>;

/** A worker's first prompt is its brief, which quotes other tickets as context: its own tags replace it. */
export const toRawSession = (info: SDKSessionInfo, workerTicketKeys?: string[]): RawSession => ({
    id: info.sessionId,
    title: info.customTitle ?? info.summary,
    firstPrompt: info.firstPrompt,
    cwd: info.cwd,
    gitBranch: info.gitBranch,
    tag: info.tag,
    createdAt: info.createdAt,
    lastModified: info.lastModified,
    fileSize: info.fileSize,
    ticketKeys: [
        ...new Set([
            ...extractBranchTicketKeys(info.gitBranch),
            ...extractTicketKeys(info.customTitle),
            ...(workerTicketKeys ?? extractTicketKeys(info.firstPrompt)),
        ]),
    ],
});

const workerTicketKeysBySession = async () =>
    new Map((await loadWorkerRecords()).flatMap((record) => (record.sessionId ? [[record.sessionId, record.ticketKeys] as const] : [])));

let cached: { at: number; value: Promise<RawSession[]> } | undefined;

/** The dispatcher runs in the data folder: its conversation is not "your work" and stays out of the list. */
const isInternalSession = (info: SDKSessionInfo) => info.cwd === dataDir();

/** Every Claude Code session on this machine, newest first. Cached briefly: listing reads many files. */
export const listAllSessions = (refresh = false): Promise<RawSession[]> => {
    if (!cached || refresh || Date.now() - cached.at > LIST_TTL_MS) {
        const value = Promise.all([listSessions(), workerTicketKeysBySession()]).then(([infos, workerKeys]) =>
            infos
                .filter((info) => !isInternalSession(info))
                .map((info) => toRawSession(info, workerKeys.get(info.sessionId)))
                .sort((a, b) => b.lastModified - a.lastModified),
        );
        value.catch(() => {
            cached = undefined;
        });
        cached = { at: Date.now(), value };
    }
    return cached.value;
};

export const invalidateSessions = () => {
    cached = undefined;
};

export const getSession = async (sessionId: string) => {
    const [info, workerKeys] = await Promise.all([getSessionInfo(sessionId), workerTicketKeysBySession()]);
    return info ? toRawSession(info, workerKeys.get(sessionId)) : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);

const toolResultText = (content: unknown): string => {
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map((part) => {
                if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
                    return part.text;
                }
                if (isRecord(part) && part.type === 'image') {
                    return '[image]';
                }
                return '';
            })
            .join('\n');
    }
    return '';
};

/** Converts Anthropic message content (string or block array) into display blocks. */
export const toBlocks = (content: unknown): TranscriptBlock[] => {
    if (typeof content === 'string') {
        return content.trim() ? [{ kind: 'text', text: content }] : [];
    }
    if (!Array.isArray(content)) {
        return [];
    }
    return content.flatMap((block): TranscriptBlock[] => {
        if (!isRecord(block)) {
            return [];
        }
        switch (block.type) {
            case 'text':
                return typeof block.text === 'string' && block.text.trim() ? [{ kind: 'text', text: block.text }] : [];
            case 'thinking':
                return typeof block.thinking === 'string' && block.thinking.trim()
                    ? [{ kind: 'thinking', text: block.thinking }]
                    : [];
            case 'tool_use':
                return [{ kind: 'tool_use', id: String(block.id ?? ''), name: String(block.name ?? 'tool'), input: block.input }];
            case 'tool_result':
                return [
                    {
                        kind: 'tool_result',
                        toolUseId: String(block.tool_use_id ?? ''),
                        content: truncate(toolResultText(block.content), MAX_TOOL_RESULT_CHARS),
                        isError: block.is_error === true,
                    },
                ];
            case 'image':
                return [{ kind: 'image' }];
            default:
                return [];
        }
    });
};

/** Claude Code wraps some user turns (slash commands, reminders) in tags that are noise in a transcript. */
const isNoiseText = (text: string) =>
    /^<(local-command-stdout|local-command-caveat|command-name|system-reminder)>/.test(text.trim());

export const getTranscript = async (sessionId: string): Promise<TranscriptMessage[]> => {
    const messages = await getSessionMessages(sessionId);
    return messages
        .map((message): TranscriptMessage => {
            const payload = isRecord(message.message) ? message.message : {};
            return {
                uuid: message.uuid,
                role: message.type,
                parentToolUseId: message.parent_tool_use_id,
                blocks: toBlocks(payload.content).filter((block) => block.kind !== 'text' || !isNoiseText(block.text)),
            };
        })
        .filter((message) => message.blocks.length > 0);
};
