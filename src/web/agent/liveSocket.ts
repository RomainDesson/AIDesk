import type { AgentEvent, WorkerInfo, WsClientMessage, WsServerMessage } from '../../shared/types.ts';

export type Connection = 'connecting' | 'open' | 'reconnecting';

export type AgentListener = {
    /** Forget everything: the server is about to replay the agent's events. */
    onReset: () => void;
    onEvent: (event: AgentEvent) => void;
    onError: (message: string) => void;
};

const MAX_BACKOFF_MS = 10_000;

/**
 * One WebSocket for the whole app.
 * - Agents: the first listener of an agent subscribes on the server; the events it receives are kept here,
 *   so a second listener of the same agent gets them without a new server replay.
 * - Board: the server pushes the whole workers board on connect and on every change.
 * Connects lazily on the first listener, reconnects with backoff. Never touches `window` at import (SSR-safe).
 */
class LiveSocket {
    private socket: WebSocket | undefined;
    private status: Connection = 'connecting';
    private attempt = 0;
    private readonly agents = new Map<string, { listeners: Set<AgentListener>; log: AgentEvent[] }>();
    private readonly boardListeners = new Set<(workers: WorkerInfo[]) => void>();
    private readonly statusListeners = new Set<(status: Connection) => void>();
    private lastBoard: WorkerInfo[] | undefined;

    private ensureConnected() {
        if (this.socket || typeof window === 'undefined') {
            return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
        this.socket = socket;

        socket.onopen = () => {
            this.attempt = 0;
            this.setStatus('open');
            // Every subscription is lost with the old socket: replay from scratch.
            this.agents.forEach((agent, agentId) => {
                agent.log = [];
                agent.listeners.forEach((listener) => listener.onReset());
                this.send({ type: 'subscribe', agentId });
            });
        };

        socket.onmessage = (message) => {
            let parsed: WsServerMessage;
            try {
                parsed = JSON.parse(String(message.data)) as WsServerMessage;
            } catch {
                return;
            }
            this.dispatch(parsed);
        };

        socket.onclose = () => {
            if (this.socket !== socket) {
                return;
            }
            this.socket = undefined;
            this.setStatus('reconnecting');
            setTimeout(() => this.ensureConnected(), Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempt));
            this.attempt += 1;
        };
    }

    private dispatch(message: WsServerMessage) {
        if (message.type === 'workers') {
            this.lastBoard = message.workers;
            this.boardListeners.forEach((listener) => listener(message.workers));
            return;
        }
        if (message.type === 'event') {
            const agent = this.agents.get(message.agentId);
            if (!agent) {
                return;
            }
            // Deltas are transient: the final assistant message replaces them, so they are not kept.
            if (message.event.kind !== 'assistant_delta') {
                agent.log.push(message.event);
            }
            agent.listeners.forEach((listener) => listener.onEvent(message.event));
            return;
        }
        const targets = message.agentId ? [this.agents.get(message.agentId)] : [...this.agents.values()];
        targets.forEach((agent) => agent?.listeners.forEach((listener) => listener.onError(message.message)));
    }

    private setStatus(status: Connection) {
        this.status = status;
        this.statusListeners.forEach((listener) => listener(status));
    }

    /** Sends a message if the socket is open. Returns false otherwise (the caller keeps its draft). */
    send(message: WsClientMessage) {
        if (this.socket?.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(message));
            return true;
        }
        return false;
    }

    subscribeAgent(agentId: string, listener: AgentListener) {
        this.ensureConnected();
        let agent = this.agents.get(agentId);
        if (agent) {
            agent.listeners.add(listener);
            agent.log.forEach((event) => listener.onEvent(event));
        } else {
            agent = { listeners: new Set([listener]), log: [] };
            this.agents.set(agentId, agent);
            this.send({ type: 'subscribe', agentId });
        }
        return () => {
            const current = this.agents.get(agentId);
            if (!current) {
                return;
            }
            current.listeners.delete(listener);
            if (current.listeners.size === 0) {
                this.agents.delete(agentId);
                this.send({ type: 'unsubscribe', agentId });
            }
        };
    }

    /** Drops what we know of an agent and asks the server for a fresh replay (after a reset, for example). */
    resubscribe(agentId: string) {
        const agent = this.agents.get(agentId);
        if (!agent) {
            return;
        }
        agent.log = [];
        agent.listeners.forEach((listener) => listener.onReset());
        this.send({ type: 'subscribe', agentId });
    }

    subscribeBoard(listener: (workers: WorkerInfo[]) => void) {
        this.ensureConnected();
        this.boardListeners.add(listener);
        if (this.lastBoard) {
            listener(this.lastBoard);
        }
        return () => {
            this.boardListeners.delete(listener);
        };
    }

    subscribeStatus(listener: (status: Connection) => void) {
        this.ensureConnected();
        this.statusListeners.add(listener);
        listener(this.status);
        return () => {
            this.statusListeners.delete(listener);
        };
    }
}

export const liveSocket = new LiveSocket();
