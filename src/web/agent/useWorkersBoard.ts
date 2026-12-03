import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { WorkerInfo } from '../../shared/types.ts';
import { api, keys } from '../api.ts';
import { liveSocket } from './liveSocket.ts';

/** A worker that waits for you: a permission prompt, a question, a plan. */
export const needsYou = (worker: WorkerInfo) => worker.state === 'requires_action' || worker.pendingPrompts.length > 0;

/** The workers board: first paint from REST, then every change pushed by the server over the WebSocket. */
export const useWorkersBoard = () => {
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: keys.workers, queryFn: () => api.get<WorkerInfo[]>('/workers') });

    useEffect(
        () => liveSocket.subscribeBoard((workers) => queryClient.setQueryData(keys.workers, workers)),
        [queryClient],
    );

    return query;
};

export const useWorker = (workerId: string) => {
    const board = useWorkersBoard();
    return board.data?.find((worker) => worker.id === workerId);
};
