import type { StatusGroup } from '../shared/types.ts';

export type StatusPatterns = { done: string; doing: string };

export const createStatusGrouper = (patterns: StatusPatterns) => {
    const done = new RegExp(patterns.done, 'i');
    const doing = new RegExp(patterns.doing, 'i');
    return (status: string | undefined): StatusGroup => {
        if (!status) {
            return 'todo';
        }
        if (done.test(status)) {
            return 'done';
        }
        if (doing.test(status)) {
            return 'doing';
        }
        return 'todo';
    };
};
