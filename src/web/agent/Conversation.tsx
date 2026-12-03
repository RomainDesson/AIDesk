import { Send, Square } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { Markdown } from '../components/Markdown.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { ThreadContext, type ThreadContextValue } from './thread.ts';
import { EntryView, UserBubble } from './ToolUse.tsx';
import { TranscriptView } from './TranscriptView.tsx';
import type { AgentStreamState, LiveItem } from './useAgentStream.ts';
import './agent.css';

const STICK_THRESHOLD_PX = 80;

const formatDuration = (ms: number | undefined) => (ms === undefined ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export const formatCost = (usd: number) => `$${usd.toFixed(usd < 0.01 ? 4 : 2)}`;

const ResultLine = ({ item, showMeta }: { item: Extract<LiveItem, { kind: 'result' }>; showMeta: boolean }) => {
    if (item.isError) {
        return <div className="callout callout--error">{item.text || 'The turn ended with an error.'}</div>;
    }
    if (!showMeta) {
        return null;
    }
    const parts = [formatDuration(item.durationMs), item.costUsd !== undefined ? formatCost(item.costUsd) : ''].filter(Boolean);
    return parts.length > 0 ? <div className="msg-result">{parts.join(' · ')}</div> : null;
};

type ItemViewProps = {
    item: LiveItem;
    deltas: AgentStreamState['deltas'];
    showResultMeta: boolean;
    renderTool: ThreadContextValue['renderTool'];
    startHint: string;
};

const ItemView = ({ item, deltas, showResultMeta, renderTool, startHint }: ItemViewProps) => {
    switch (item.kind) {
        case 'history':
            // Nothing to replay (new conversation): no empty box, no "Live from here", one line to start.
            if (item.messages.length === 0) {
                return (
                    <div className="muted">
                        <span aria-hidden="true">❯</span> {startHint}
                    </div>
                );
            }
            return (
                <div className="history">
                    <TranscriptView messages={item.messages} renderTool={renderTool} />
                    <div className="history__divider">
                        <span>Live from here</span>
                    </div>
                </div>
            );
        case 'user':
            return <UserBubble text={item.text} />;
        case 'assistant':
            return <EntryView entry={item} streaming={deltas[item.messageId]} />;
        case 'result':
            return <ResultLine item={item} showMeta={showResultMeta} />;
        case 'notice':
            return (
                <div className={`callout${item.level === 'error' ? ' callout--error' : item.level === 'warning' ? ' callout--warning' : ''}`}>
                    {item.text}
                </div>
            );
    }
};

/** Keeps a scroll container pinned to the bottom unless the reader scrolled up. */
export const useStickyScroll = (deps: unknown[]) => {
    const ref = useRef<HTMLDivElement>(null);
    const stick = useRef(true);

    useLayoutEffect(() => {
        const scroller = ref.current;
        if (scroller && stick.current) {
            scroller.scrollTop = scroller.scrollHeight;
        }
        // The caller lists what makes the content grow.
    }, deps);

    const onScroll = () => {
        const scroller = ref.current;
        if (scroller) {
            stick.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_THRESHOLD_PX;
        }
    };

    return { ref, onScroll, pin: () => (stick.current = true) };
};

type ConversationThreadProps = {
    state: AgentStreamState;
    /** True while the agent works: shows `busyLabel` when nothing streams yet. */
    running: boolean;
    busyLabel: string;
    empty: ReactNode;
    /** Shown on one discreet line when the conversation has no history to replay. */
    startHint: string;
    showResultMeta?: boolean;
    renderTool?: ThreadContextValue['renderTool'];
};

/** The messages of a live agent: history, bubbles, tool rows, streaming text, notices. */
export const ConversationThread = ({
    state,
    running,
    busyLabel,
    empty,
    startHint,
    showResultMeta = true,
    renderTool,
}: ConversationThreadProps) => {
    const threadContext = useMemo(
        () => ({ results: state.results, subagents: state.subagents, live: true, renderTool }),
        [state.results, state.subagents, renderTool],
    );
    const knownMessageIds = useMemo(
        () => new Set(state.items.flatMap((item) => (item.kind === 'assistant' ? [item.messageId] : []))),
        [state.items],
    );
    const orphanDeltas = Object.entries(state.deltas).filter(([messageId, text]) => text && !knownMessageIds.has(messageId));
    const waiting = running && orphanDeltas.length === 0 && state.permissions.length === 0;

    return (
        <ThreadContext.Provider value={threadContext}>
            <div className="thread">
                {state.items.length === 0 && !running && empty}
                {state.items.map((item) => (
                    <ItemView
                        key={item.key}
                        item={item}
                        deltas={state.deltas}
                        showResultMeta={showResultMeta}
                        renderTool={renderTool}
                        startHint={startHint}
                    />
                ))}
                {orphanDeltas.map(([messageId, text]) => (
                    <div key={messageId} className="msg-assistant">
                        <Markdown className="msg-streaming">{text}</Markdown>
                    </div>
                ))}
                {waiting && (
                    <div className="row muted small" role="status">
                        <Spinner /> {busyLabel}
                    </div>
                )}
            </div>
        </ThreadContext.Provider>
    );
};

type ComposerProps = {
    placeholder: string;
    /** Returns false when the message could not be sent: the draft is kept. */
    onSend: (text: string) => boolean;
    running: boolean;
    onInterrupt?: (() => void) | undefined;
    initialText?: string | undefined;
    /** Where the caret lands in `initialText`: its end by default. */
    initialCaret?: number | undefined;
};

export const Composer = ({ placeholder, onSend, running, onInterrupt, initialText = '', initialCaret = initialText.length }: ComposerProps) => {
    const [text, setText] = useState(initialText);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useLayoutEffect(() => {
        const textarea = textareaRef.current;
        if (textarea) {
            textarea.style.height = 'auto';
            textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
        }
    }, [text]);

    useLayoutEffect(() => {
        if (initialText) {
            const textarea = textareaRef.current;
            textarea?.focus();
            textarea?.setSelectionRange(initialCaret, initialCaret);
        }
    }, [initialText, initialCaret]);

    const submit = () => {
        if (text.trim() && onSend(text)) {
            setText('');
        }
    };

    const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
        }
    };

    return (
        <div className="composer">
            <span className="composer__prompt" aria-hidden="true">
                ❯
            </span>
            <textarea
                ref={textareaRef}
                rows={1}
                value={text}
                placeholder={placeholder}
                aria-label="Message"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onKeyDown}
            />
            {running && onInterrupt && (
                <button type="button" className="btn" onClick={onInterrupt} title="Interrupt">
                    <Square size={13} /> Interrupt
                </button>
            )}
            <button type="button" className="btn btn--primary composer__send" disabled={!text.trim()} onClick={submit} aria-label="Send">
                <Send size={15} />
            </button>
        </div>
    );
};
