import type { AgentEvent, WsServerMessage } from '../../shared/types.ts';

const MAX_EVENTS = 5_000;

export type Listener = (message: WsServerMessage) => void;

/**
 * The event stream of one agent, independent of its process: a worker can stop and resume many times,
 * its viewers keep one subscription and one increasing `seq`.
 */
export class AgentChannel {
    private readonly events: { seq: number; event: AgentEvent }[] = [];
    private seq = 0;
    private readonly listeners = new Set<Listener>();

    constructor(readonly agentId: string) {}

    get listenerCount() {
        return this.listeners.size;
    }

    get isEmpty() {
        return this.events.length === 0;
    }

    subscribe(listener: Listener) {
        this.listeners.add(listener);
        // Late subscribers get the buffered conversation first.
        this.events.forEach(({ seq, event }) => listener({ type: 'event', agentId: this.agentId, seq, event }));
        return () => {
            this.listeners.delete(listener);
        };
    }

    emit(event: AgentEvent) {
        this.seq += 1;
        const entry = { seq: this.seq, event };
        if (event.kind === 'history') {
            // A history event restates the whole conversation: older events are redundant.
            this.events.length = 0;
        }
        // Deltas are transient: never buffered, the final assistant message replaces them.
        if (event.kind !== 'assistant_delta') {
            this.events.push(entry);
            if (this.events.length > MAX_EVENTS) {
                this.events.splice(0, this.events.length - MAX_EVENTS);
            }
        }
        this.listeners.forEach((listener) => listener({ type: 'event', agentId: this.agentId, ...entry }));
    }

    clear() {
        this.events.length = 0;
    }
}
