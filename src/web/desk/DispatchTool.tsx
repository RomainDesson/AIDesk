import { ArrowRight, CirclePlus, Eye, Play, Square, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { WorkerInfo } from '../../shared/types.ts';
import type { ToolResult, ToolUseBlock } from '../agent/thread.ts';
import { Collapsible } from '../agent/ToolUse.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { stateGlyph } from '../terminal.ts';
import { liveStatus } from './liveStatus.ts';

const HIVE_TOOL = /^mcp__hive__(.+)$/;
const WORKER_ID = /\b(w[0-9a-f]{8})\b/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const field = (input: unknown, key: string) => (isRecord(input) && typeof input[key] === 'string' ? input[key] : undefined);

const workerIdFrom = (input: unknown, result: ToolResult | undefined) =>
    field(input, 'workerId') ?? (result && !result.isError ? WORKER_ID.exec(result.content)?.[1] : undefined);

/** One line of a read-only lookup ("looked at the workers"). */
const LOOKUPS: Record<string, (input: unknown) => string> = {
    list_workers: () => 'looked at the workers',
    get_worker: (input) => `read worker ${field(input, 'workerId') ?? ''}`.trim(),
    list_features: () => 'listed the features',
    list_my_tickets: () => 'looked at your tickets',
    list_my_prs: () => 'looked at your PRs',
    get_feature: (input) => `read feature ${field(input, 'feature') ?? ''}`.trim(),
    get_ticket: (input) => `read ticket ${field(input, 'key') ?? ''}`.trim(),
    list_repos: () => 'listed the repos',
    find_sessions: (input) => `searched sessions “${field(input, 'query') ?? ''}”`,
};

/** Re-renders every 30 s so "Replied · 3m" keeps counting when nothing else changes. */
const useNow = () => {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(timer);
    }, []);
    return now;
};

const StatusPill = ({ worker }: { worker: WorkerInfo }) => {
    const status = liveStatus(worker, useNow());
    return (
        <span className={`dispatch-status dispatch-status--${status.key}`} aria-label={`Status: ${status.label}`}>
            {status.key === 'working' ? (
                <Spinner />
            ) : (
                <span className={`dot dot--${status.dot}`} aria-hidden="true">
                    {stateGlyph(status.dot)}
                </span>
            )}
            {status.label}
        </span>
    );
};

type ChipProps = {
    icon: ReactNode;
    label: ReactNode;
    workerId?: string | undefined;
    /** The worker as the board sees it now: drives the live status pill and the chip's tint. */
    worker?: WorkerInfo | undefined;
    detail?: string | undefined;
    tone?: 'error' | 'pending';
};

const Chip = ({ icon, label, workerId, worker, detail, tone }: ChipProps) => {
    const live = worker && !tone ? liveStatus(worker) : undefined;
    const className = `dispatch-chip${tone ? ` dispatch-chip--${tone}` : ''}${live ? ` dispatch-chip--live-${live.key}` : ''}`;
    const content = (
        <>
            {tone === 'pending' ? <Spinner /> : icon}
            <span className="ellipsis">{label}</span>
            {worker && !tone && <StatusPill worker={worker} />}
        </>
    );
    return (
        <div className="dispatch">
            {workerId ? (
                <Link to={{ search: `?worker=${workerId}` }} className={className} title="Quick view of this worker">
                    {content}
                </Link>
            ) : (
                <span className={className}>{content}</span>
            )}
            {detail && <div className="dispatch__detail">{detail}</div>}
        </div>
    );
};

const quote = (text: string | undefined) => `«${text ?? '…'}»`;

/** «Title» as written in a tool result ("Sent to w… «Fix billing tooltip»."): the name of a worker gone from the board. */
const titleInResult = (result: ToolResult | undefined) => (result ? /«([^»]+)»/.exec(result.content)?.[1] : undefined);

/**
 * The dispatcher's tool calls, as chips instead of raw tool rows.
 * Returns `undefined` for anything that is not a `hive` tool, so the default row is used.
 */
export const renderDispatchTool = (board: WorkerInfo[] | undefined) => {
    const workerOf = (workerId: string | undefined) => (workerId ? board?.find((worker) => worker.id === workerId) : undefined);
    const titleOf = (workerId: string | undefined, result?: ToolResult) => workerOf(workerId)?.title ?? titleInResult(result) ?? workerId;

    return (block: ToolUseBlock, result: ToolResult | undefined): ReactNode | undefined => {
        const tool = HIVE_TOOL.exec(block.name)?.[1];
        if (!tool) {
            return undefined;
        }
        const workerId = workerIdFrom(block.input, result);
        const pending = result ? undefined : ('pending' as const);
        const failed = result?.isError ? result.content : undefined;

        if (failed && tool !== 'register_feature') {
            return <Chip icon={<TriangleAlert size={13} />} label={`${tool.replace(/_/g, ' ')} failed`} detail={failed} tone="error" />;
        }

        switch (tool) {
            case 'start_worker':
                return (
                    <Chip
                        icon={<Play size={13} />}
                        label={`${pending ? 'Starting' : 'Started'} ${quote(workerOf(workerId)?.title ?? field(block.input, 'title'))}`}
                        workerId={workerId}
                        worker={workerOf(workerId)}
                        tone={pending}
                    />
                );
            case 'send_to_worker':
                return (
                    <Chip
                        icon={<ArrowRight size={13} />}
                        label={`Sent to ${quote(titleOf(workerId, result))}`}
                        workerId={workerId}
                        worker={workerOf(workerId)}
                        detail={field(block.input, 'message')}
                        tone={pending}
                    />
                );
            case 'stop_worker':
                return (
                    <Chip
                        icon={<Square size={12} />}
                        label={`Stopped ${quote(titleOf(workerId, result))}`}
                        workerId={workerId}
                        // "Stopped «x» · Stopped" says it twice: only show the pill once the worker came back.
                        worker={workerOf(workerId)?.state === 'stopped' ? undefined : workerOf(workerId)}
                        tone={pending}
                    />
                );
            case 'register_feature': {
                const key = field(block.input, 'key') ?? '';
                const started = result && !result.isError && WORKER_ID.test(result.content);
                return (
                    <Chip
                        icon={result && !started ? <TriangleAlert size={13} /> : <CirclePlus size={13} />}
                        label={`Registering ${key}`}
                        workerId={started ? workerId : undefined}
                        worker={started ? workerOf(workerId) : undefined}
                        detail={result && !started ? result.content : undefined}
                        tone={pending ?? (result && !started ? 'error' : undefined)}
                    />
                );
            }
            default: {
                const describe = LOOKUPS[tool];
                return (
                    <Collapsible
                        icon={<Eye size={13} className="faint" />}
                        label={describe ? describe(block.input) : tool.replace(/_/g, ' ')}
                        className="tool--lookup"
                    >
                        <pre className="tool__pre">{result?.content ?? '…'}</pre>
                    </Collapsible>
                );
            }
        }
    };
};
