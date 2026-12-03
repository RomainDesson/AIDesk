import type { PendingPrompt } from '../../shared/types.ts';

const INTERACTIVE_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const PATH_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MAX_SUMMARY = 160;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const oneLine = (text: string) => {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line;
};

/** One line describing what a permission prompt asks, for the workers board. */
export const summarisePrompt = (requestId: string, toolName: string, input: unknown): PendingPrompt => {
    const fields = isRecord(input) ? input : {};
    const text = (key: string) => (typeof fields[key] === 'string' ? (fields[key] as string) : undefined);
    let summary: string;
    if (toolName === 'Bash') {
        summary = text('command') ?? 'Run a command';
    } else if (PATH_TOOLS.has(toolName)) {
        summary = text('file_path') ?? text('notebook_path') ?? toolName;
    } else if (toolName === 'AskUserQuestion') {
        const questions = Array.isArray(fields.questions) ? fields.questions : [];
        const first = questions[0];
        summary = isRecord(first) && typeof first.question === 'string' ? first.question : 'Has a question for you';
    } else if (toolName === 'ExitPlanMode') {
        summary = 'Plan ready for your review';
    } else if (toolName === 'WebFetch') {
        summary = text('url') ?? 'Fetch a page';
    } else {
        summary = JSON.stringify(fields);
    }
    const label = toolName.startsWith('mcp__') ? toolName.slice(5).replace('__', ' · ') : toolName;
    return {
        requestId,
        toolName,
        summary: oneLine(`${label}: ${summary}`),
        needsWorkerView: INTERACTIVE_TOOLS.has(toolName),
    };
};
