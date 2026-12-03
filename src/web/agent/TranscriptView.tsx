import { useMemo } from 'react';

import type { TranscriptMessage } from '../../shared/types.ts';
import { threadFromTranscript, ThreadContext, type ThreadContextValue } from './thread.ts';
import { EntryView } from './ToolUse.tsx';
import './agent.css';

type TranscriptViewProps = { messages: TranscriptMessage[]; renderTool?: ThreadContextValue['renderTool'] };

/** Read-only rendering of a saved Claude Code session. */
export const TranscriptView = ({ messages, renderTool }: TranscriptViewProps) => {
    const thread = useMemo(() => threadFromTranscript(messages), [messages]);
    const context = useMemo(
        () => ({ results: thread.results, subagents: thread.subagents, live: false, renderTool }),
        [thread, renderTool],
    );

    if (thread.main.length === 0) {
        return <div className="empty">This session has no messages to show.</div>;
    }

    return (
        <ThreadContext.Provider value={context}>
            <div className="thread">
                {thread.main.map((entry) => (
                    <EntryView key={entry.key} entry={entry} />
                ))}
            </div>
        </ThreadContext.Provider>
    );
};
