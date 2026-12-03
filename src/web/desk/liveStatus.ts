import type { WorkerInfo } from '../../shared/types.ts';
import { shortAgo } from '../format.ts';

export type LiveStatus = {
    key: 'starting' | 'working' | 'needs-you' | 'replied' | 'stopped' | 'error';
    label: string;
    /** The state whose glyph shows it: also the suffix of the `.dot--…` class. */
    dot: WorkerInfo['state'];
};

/** What a worker is doing right now, in two words. Kept free of React so it can be unit-tested. */
export const liveStatus = (worker: WorkerInfo, now = Date.now()): LiveStatus => {
    const count = worker.pendingPrompts.length;
    if (worker.state === 'requires_action' || count > 0) {
        return { key: 'needs-you', label: count > 1 ? `Needs you (${count})` : 'Needs you', dot: 'requires_action' };
    }
    switch (worker.state) {
        case 'starting':
            return { key: 'starting', label: 'Starting', dot: 'starting' };
        case 'running':
            return { key: 'working', label: 'Working', dot: 'running' };
        case 'idle':
            return { key: 'replied', label: `Replied · ${shortAgo(worker.lastActivity, now)}`, dot: 'idle' };
        case 'error':
            return { key: 'error', label: 'Error', dot: 'error' };
        default:
            return { key: 'stopped', label: 'Stopped', dot: 'stopped' };
    }
};
