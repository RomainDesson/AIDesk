import { Brain, ChevronRight, Image, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { WORKER_EVENTS_MARK, type TranscriptBlock } from '../../shared/types.ts';
import { Markdown } from '../components/Markdown.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { describeTool, prettyJson, useThread, type ThreadEntry, type ToolUseBlock } from './thread.ts';

type CollapsibleProps = {
    icon: ReactNode;
    label: ReactNode;
    detail?: ReactNode;
    trailing?: ReactNode;
    className?: string;
    children: ReactNode;
};

export const Collapsible = ({ icon, label, detail, trailing, className, children }: CollapsibleProps) => {
    const [open, setOpen] = useState(false);
    return (
        <div className={`tool${className ? ` ${className}` : ''}`}>
            <button type="button" className="tool__row" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
                <ChevronRight size={14} className="tool__chevron" />
                {icon}
                <span className="tool__name">{label}</span>
                {detail && <span className="tool__detail">{detail}</span>}
                <span className="spacer" />
                {trailing}
            </button>
            {open && <div className="tool__body">{children}</div>}
        </div>
    );
};

export const ThinkingRow = ({ text }: { text: string }) => (
    <Collapsible icon={<Brain size={14} className="faint" />} label="Thinking" className="tool--thinking">
        <div className="tool__thinking">{text}</div>
    </Collapsible>
);

const ToolStatus = ({ done, isError, live }: { done: boolean; isError: boolean; live: boolean }) => {
    if (isError) {
        return (
            <span className="tool__status tool__status--error" role="img" aria-label="Failed">
                ✗
            </span>
        );
    }
    if (done) {
        return (
            <span className="tool__status tool__status--done" role="img" aria-label="Done">
                ✓
            </span>
        );
    }
    return live ? <Spinner label="Running" /> : null;
};

type ToolUseProps = { block: ToolUseBlock };

export const ToolUse = ({ block }: ToolUseProps) => {
    const { results, subagents, live, renderTool } = useThread();
    const result = results[block.id];
    const custom = renderTool?.(block, result);
    if (custom !== undefined) {
        return <>{custom}</>;
    }
    const nested = subagents[block.id] ?? [];
    const { label, detail } = describeTool(block.name, block.input);
    const steps = nested.reduce((count, entry) => count + (entry.kind === 'assistant' ? entry.blocks.length : 0), 0);

    return (
        <Collapsible
            icon={<Wrench size={13} className="faint" />}
            label={label}
            detail={detail}
            className={result?.isError ? 'tool--error' : undefined}
            trailing={
                <>
                    {nested.length > 0 && <span className="badge">{steps} steps</span>}
                    <ToolStatus done={Boolean(result)} isError={result?.isError ?? false} live={live} />
                </>
            }
        >
            <div className="tool__section-title">Input</div>
            <pre className="tool__pre">{prettyJson(block.input)}</pre>
            {nested.length > 0 && <SubagentThread entries={nested} />}
            {result && (
                <>
                    <div className="tool__section-title">{result.isError ? 'Error' : 'Result'}</div>
                    <pre className={`tool__pre${result.isError ? ' tool__pre--error' : ''}`}>{result.content || '(empty)'}</pre>
                </>
            )}
        </Collapsible>
    );
};

const SubagentThread = ({ entries }: { entries: ThreadEntry[] }) => {
    const [open, setOpen] = useState(false);
    return (
        <div className="subagent">
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setOpen((value) => !value)}>
                <ChevronRight size={13} className={open ? 'rotate-90' : undefined} />
                {open ? 'Hide subagent steps' : 'Show subagent steps'}
            </button>
            {open && (
                <div className="subagent__body">
                    {entries.map((entry) => (
                        <EntryView key={entry.key} entry={entry} />
                    ))}
                </div>
            )}
        </div>
    );
};

export const BlockView = ({ block }: { block: TranscriptBlock }) => {
    switch (block.kind) {
        case 'text':
            return <Markdown>{block.text}</Markdown>;
        case 'thinking':
            return <ThinkingRow text={block.text} />;
        case 'tool_use':
            return <ToolUse block={block} />;
        case 'image':
            return (
                <span className="badge">
                    <Image size={12} /> image
                </span>
            );
        case 'tool_result':
            return null;
    }
};

/** Worker events AIDesk sent the dispatcher: one dim line each, not a message of yours. */
const WorkerEvents = ({ text }: { text: string }) => (
    <div className="msg-events">
        {text
            .split('\n')
            .slice(1)
            .map((line, index) => (
                <div key={index} className="msg-events__line" title={line}>
                    <span aria-hidden="true">◆</span> {line}
                </div>
            ))}
    </div>
);

export const UserBubble = ({ text }: { text: string }) =>
    text.startsWith(WORKER_EVENTS_MARK) ? <WorkerEvents text={text} /> : <div className="msg-user">{text}</div>;

export const EntryView = ({ entry, streaming }: { entry: ThreadEntry; streaming?: string | undefined }) => {
    if (entry.kind === 'user') {
        return <UserBubble text={entry.text} />;
    }
    return (
        <div className="msg-assistant">
            {entry.blocks.map((block, index) => (
                <BlockView key={`${entry.key}-${index}`} block={block} />
            ))}
            {streaming && <Markdown className="msg-streaming">{streaming}</Markdown>}
        </div>
    );
};
