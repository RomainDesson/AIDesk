import { z } from 'zod';

import { readJson, updateJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';

const MAX_RECORDS = 200;
const RESUME_WINDOW_MS = 60 * 60_000;

const modelSchema = z.enum(['default', 'fable', 'opus', 'sonnet', 'haiku']);
const effortSchema = z.enum(['low', 'medium', 'high']);
const stateSchema = z.enum(['starting', 'idle', 'running', 'requires_action', 'stopped', 'error']);

/** What survives a restart. Live state (prompts, process) is rebuilt; a restored worker is `stopped`. */
export const workerRecordSchema = z.object({
    id: z.string().regex(/^w[0-9a-f]{8}$/),
    sessionId: z.string().optional(),
    title: z.string(),
    task: z.string().optional(),
    cwd: z.string(),
    featureSlug: z.string().optional(),
    ticketKeys: z.array(z.string()).default([]),
    model: modelSchema.default('default'),
    /** Old records have none: the SDK default applies. */
    effort: effortSchema.optional(),
    createdBy: z.enum(['dispatcher', 'user']),
    createdAt: z.number(),
    lastActivity: z.number(),
    lastState: stateSchema.default('stopped'),
    lastText: z.string().optional(),
    costUsd: z.number().default(0),
    dismissed: z.boolean().default(false),
});

export type WorkerRecord = z.infer<typeof workerRecordSchema>;

const storeSchema = z.object({ version: z.literal(1), workers: z.array(workerRecordSchema) });
type Store = z.infer<typeof storeSchema>;

export const workersFile = () => dataFile('workers.json');

const emptyStore = (): Store => ({ version: 1, workers: [] });

export const loadWorkerRecords = async () => (await readJson(workersFile(), storeSchema, emptyStore)).workers;

/** Replaces the stored records; keeps the most recent ones when there are too many. */
export const saveWorkerRecords = (records: WorkerRecord[]) =>
    updateJson(workersFile(), storeSchema, emptyStore, () => ({
        next: {
            version: 1 as const,
            workers: [...records].sort((a, b) => b.lastActivity - a.lastActivity).slice(0, MAX_RECORDS),
        },
        result: undefined,
    }));

/** After a restart no process is alive: everything is stopped (errors stay visible as such). */
export const restoredState = (record: WorkerRecord): WorkerRecord => ({
    ...record,
    lastState: record.lastState === 'error' ? 'error' : 'stopped',
});

export const RESUME_AFTER_RESTART_MESSAGE =
    "AIDesk a redémarré pendant que tu travaillais. Reprends où tu en étais ; si tu attendais une réponse de l'utilisateur, repose ta question.";

const INTERRUPTED_STATES: WorkerRecord['lastState'][] = ['starting', 'running', 'requires_action'];

/** A restart cut this worker off mid-work, recently enough for it to pick up again on its own. */
export const shouldResumeAfterRestart = (record: WorkerRecord, now: number) =>
    !record.dismissed && INTERRUPTED_STATES.includes(record.lastState) && now - record.lastActivity < RESUME_WINDOW_MS;

/** Claude Code deleted this worker's session (after 30 days): nothing is left to show or to resume. */
export const hasExpired = (record: WorkerRecord, sessionExists: boolean, now: number) =>
    !record.dismissed && record.sessionId !== undefined && !sessionExists && !shouldResumeAfterRestart(record, now);
