import { getStoredBrief, saveBrief, toWorkerBrief, type StoredBrief } from '../../core/briefsStore.ts';
import type { AppConfig } from '../../core/config.ts';
import { getTranscript } from '../../core/sessions.ts';
import { condenseTranscript, extractFacts, transcriptVersion } from '../../core/workerDigest.ts';
import type { TranscriptMessage, WorkerInfo, WorkerQuickView } from '../../shared/types.ts';
import { writeBrief } from './briefWriter.ts';

export type QuickViewDeps = {
    workers: { get: (id: string) => WorkerInfo };
    getConfig: () => Promise<AppConfig>;
    readTranscript?: (sessionId: string) => Promise<TranscriptMessage[]>;
    write?: (config: AppConfig, worker: WorkerInfo, transcript: string) => Promise<{ markdown: string; model: string; costUsd?: number | undefined }>;
    store?: { get: (workerId: string) => Promise<StoredBrief | undefined>; save: (brief: StoredBrief) => Promise<void> };
};

/** The worker panel of the Desk: exact facts, plus a brief written by a model when the worker did something new. */
export const createQuickView = ({
    workers,
    getConfig,
    readTranscript = getTranscript,
    write = writeBrief,
    store = { get: getStoredBrief, save: saveBrief },
}: QuickViewDeps) => {
    const writing = new Map<string, Promise<unknown>>();

    const load = async (id: string) => {
        const worker = workers.get(id);
        const messages = worker.sessionId ? await readTranscript(worker.sessionId).catch(() => []) : [];
        return { worker, messages, version: transcriptVersion(messages) };
    };

    const view = async (id: string): Promise<WorkerQuickView> => {
        const { worker, messages, version } = await load(id);
        const stored = await store.get(id);
        return {
            worker,
            facts: extractFacts(messages),
            brief: stored ? toWorkerBrief(stored) : undefined,
            // Nothing to summarise yet is not "stale": there is nothing to write.
            stale: messages.length > 0 && stored?.version !== version,
            writing: writing.has(id),
        };
    };

    /** Writes a brief when stale (or when forced), then returns the fresh view. One write at a time per worker. */
    const refresh = async (id: string, force = false): Promise<WorkerQuickView> => {
        const { worker, messages, version } = await load(id);
        const stored = await store.get(id);
        const needed = messages.length > 0 && (force || stored?.version !== version);
        if (needed && !writing.has(id)) {
            const job = (async () => {
                const result = await write(await getConfig(), worker, condenseTranscript(messages));
                await store.save({ workerId: id, version, generatedAt: new Date().toISOString(), ...result });
            })().finally(() => writing.delete(id));
            writing.set(id, job);
        }
        await writing.get(id);
        return view(id);
    };

    return { view, refresh };
};

export type QuickView = ReturnType<typeof createQuickView>;
