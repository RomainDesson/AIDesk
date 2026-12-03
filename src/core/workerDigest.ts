import type { TranscriptMessage, WorkerFacts } from '../shared/types.ts';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const RECENT_COMMANDS = 5;
const MAX_CONDENSED_CHARS = 60_000;
const MAX_TEXT_CHARS = 4_000;
const MAX_ERROR_CHARS = 300;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const field = (input: unknown, key: string) => (isRecord(input) && typeof input[key] === 'string' ? (input[key] as string) : undefined);

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text);

/** Main thread only: subagent messages are details of a tool call. */
const mainThread = (messages: TranscriptMessage[]) => messages.filter((message) => message.parentToolUseId === null);

export const extractFacts = (messages: TranscriptMessage[]): WorkerFacts => {
    const files: string[] = [];
    const commands: string[] = [];
    let toolCallCount = 0;
    let errorCount = 0;
    let userMessageCount = 0;
    let lastAnswer: string | undefined;

    mainThread(messages).forEach((message) => {
        message.blocks.forEach((block) => {
            if (block.kind === 'tool_use') {
                toolCallCount += 1;
                const path = FILE_TOOLS.has(block.name) ? (field(block.input, 'file_path') ?? field(block.input, 'notebook_path')) : undefined;
                if (path && !files.includes(path)) {
                    files.push(path);
                }
                const command = block.name === 'Bash' ? field(block.input, 'command') : undefined;
                if (command) {
                    commands.push(command);
                }
            } else if (block.kind === 'tool_result' && block.isError) {
                errorCount += 1;
            } else if (block.kind === 'text') {
                if (message.role === 'user') {
                    userMessageCount += 1;
                } else if (message.role === 'assistant') {
                    lastAnswer = block.text;
                }
            }
        });
    });

    return {
        lastAnswer,
        filesChanged: files,
        recentCommands: commands.slice(-RECENT_COMMANDS),
        commandCount: commands.length,
        toolCallCount,
        errorCount,
        userMessageCount,
    };
};

const toolLine = (name: string, input: unknown) => {
    const detail =
        field(input, 'command') ??
        field(input, 'file_path') ??
        field(input, 'notebook_path') ??
        field(input, 'pattern') ??
        field(input, 'url') ??
        field(input, 'description') ??
        field(input, 'skill') ??
        '';
    return `[tool] ${name}${detail ? `: ${clip(detail.replace(/\s+/g, ' '), 200)}` : ''}`;
};

/**
 * The transcript as plain text for the brief writer: messages and answers kept, one line per tool call,
 * tool outputs dropped except errors. Too long → the beginning (the task) and the most recent part.
 */
export const condenseTranscript = (messages: TranscriptMessage[], maxChars = MAX_CONDENSED_CHARS) => {
    const lines = mainThread(messages).flatMap((message) =>
        message.blocks.flatMap((block): string[] => {
            switch (block.kind) {
                case 'text':
                    return [`${message.role === 'user' ? 'USER' : 'WORKER'}: ${clip(block.text, MAX_TEXT_CHARS)}`];
                case 'tool_use':
                    return [toolLine(block.name, block.input)];
                case 'tool_result':
                    return block.isError ? [`[tool error] ${clip(block.content.replace(/\s+/g, ' '), MAX_ERROR_CHARS)}`] : [];
                default:
                    return [];
            }
        }),
    );
    const text = lines.join('\n');
    if (text.length <= maxChars) {
        return text;
    }
    const head = text.slice(0, Math.floor(maxChars * 0.2));
    const tail = text.slice(text.length - Math.floor(maxChars * 0.8));
    return `${head}\n\n[… middle of the session left out …]\n\n${tail}`;
};

/** Changes whenever the worker writes anything: used to tell whether a brief is stale. */
export const transcriptVersion = (messages: TranscriptMessage[]) => `${messages.length}:${messages.at(-1)?.uuid ?? ''}`;
