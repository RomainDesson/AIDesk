import type { AgentState } from '../../shared/types.ts';

export const STATE_LABELS: Record<AgentState, string> = {
    starting: 'Starting',
    idle: 'Idle',
    running: 'Working',
    requires_action: 'Needs you',
    stopped: 'Stopped',
    error: 'Error',
};

/** A process is running (or about to): it can be stopped. */
export const isLive = (state: AgentState | undefined) => state !== undefined && state !== 'stopped' && state !== 'error';
