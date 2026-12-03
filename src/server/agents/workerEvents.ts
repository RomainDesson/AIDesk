import { WORKER_EVENTS_MARK, type AgentState, type WorkerInfo } from '../../shared/types.ts';

const EXCERPT = 300;

/** A worker change that wakes the dispatcher. */
export type WorkerEvent = {
    id: string;
    title: string;
    state: AgentState;
    /** The worker's folder (`~` allowed): its project gets the event. */
    cwd: string;
    lastText?: string | undefined;
    /** Summary of the question or permission the worker waits on. */
    question?: string | undefined;
};

export type EventBatcherOptions = {
    windowMs: number;
    /** True while the dispatcher runs a turn: the batch waits for `dispatcherFree`. */
    isBusy: () => boolean;
    send: (events: WorkerEvent[]) => void;
    setTimer?: (callback: () => void, ms: number) => void;
};

const excerpt = (text: string | undefined, max = EXCERPT) => {
    const line = (text ?? '').replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * What changed for a worker, when it matters to the dispatcher: a finished turn, a question or permission,
 * an error, a stop nobody asked for. Anything else gives undefined.
 */
export const workerEvent = (
    previous: WorkerInfo,
    current: WorkerInfo,
    { stopRequested = false }: { stopRequested?: boolean } = {},
): WorkerEvent | undefined => {
    if (current.state === previous.state) {
        return undefined;
    }
    const counts =
        (current.state === 'idle' && previous.state === 'running') ||
        current.state === 'requires_action' ||
        current.state === 'error' ||
        (current.state === 'stopped' && !stopRequested);
    if (!counts) {
        return undefined;
    }
    const question = current.pendingPrompts.map((prompt) => prompt.summary).join(' · ');
    return {
        id: current.id,
        title: current.title,
        state: current.state,
        cwd: current.cwd,
        ...(current.lastText && { lastText: current.lastText }),
        ...(question && { question }),
    };
};

/** The message for the dispatcher: the mark, then one line per event. */
export const formatEventBatch = (events: WorkerEvent[]) =>
    [
        WORKER_EVENTS_MARK,
        ...events.map((event) =>
            [
                `${event.id} «${event.title}»`,
                event.state,
                event.question ? `waiting for the user: ${excerpt(event.question)}` : '',
                event.lastText ? `last said: "${excerpt(event.lastText)}"` : '',
            ]
                .filter(Boolean)
                .join(' · '),
        ),
    ].join('\n');

/**
 * Gathers the events of one window into a single message, so a burst costs the dispatcher one turn.
 * A window that ends while the dispatcher is busy keeps its events until `dispatcherFree`.
 */
export const createEventBatcher = ({ windowMs, isBusy, send, setTimer = (callback, ms) => setTimeout(callback, ms) }: EventBatcherOptions) => {
    let waiting: WorkerEvent[] = [];
    let windowOpen = false;

    const flush = () => {
        if (windowOpen || isBusy() || waiting.length === 0) {
            return;
        }
        const events = waiting;
        waiting = [];
        send(events);
    };

    return {
        push: (event: WorkerEvent) => {
            waiting.push(event);
            if (!windowOpen) {
                windowOpen = true;
                setTimer(() => {
                    windowOpen = false;
                    flush();
                }, windowMs);
            }
        },
        dispatcherFree: flush,
    };
};
