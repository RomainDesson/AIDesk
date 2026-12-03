import { z } from 'zod';

import type { WorkerBrief } from '../shared/types.ts';
import { readJson, updateJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';

const MAX_BRIEFS = 200;

const entrySchema = z.object({
    workerId: z.string(),
    /** transcriptVersion() of the transcript the brief was written from. */
    version: z.string(),
    markdown: z.string(),
    generatedAt: z.string(),
    model: z.string(),
    costUsd: z.number().optional(),
});

export type StoredBrief = z.infer<typeof entrySchema>;

const storeSchema = z.object({ version: z.literal(1), briefs: z.array(entrySchema) });
type Store = z.infer<typeof storeSchema>;

const briefsFile = () => dataFile('briefs.json');
const emptyStore = (): Store => ({ version: 1, briefs: [] });

export const getStoredBrief = async (workerId: string) =>
    (await readJson(briefsFile(), storeSchema, emptyStore)).briefs.find((brief) => brief.workerId === workerId);

/** One brief per worker: a new one replaces the old one. */
export const saveBrief = (brief: StoredBrief) =>
    updateJson(briefsFile(), storeSchema, emptyStore, (store) => ({
        next: {
            version: 1 as const,
            briefs: [brief, ...store.briefs.filter((item) => item.workerId !== brief.workerId)]
                .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))
                .slice(0, MAX_BRIEFS),
        },
        result: undefined,
    }));

export const toWorkerBrief = ({ markdown, generatedAt, model, costUsd }: StoredBrief): WorkerBrief => ({
    markdown,
    generatedAt,
    model,
    costUsd,
});
