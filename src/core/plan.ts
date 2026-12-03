import path from 'node:path';

import { z } from 'zod';

import { readJson, updateJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';

const planEntrySchema = z.object({
    ticket: z.string(),
    /** Branch the worktree starts from. Absent: the branch the project root is on. */
    base: z.string().optional(),
    branch: z.string(),
    title: z.string().optional(),
    /** Tickets that must be `done` before this one can start. */
    after: z.array(z.string()),
    status: z.enum(['queued', 'running', 'done', 'blocked']),
    workerId: z.string().optional(),
    note: z.string().optional(),
});

export type PlanEntry = z.infer<typeof planEntrySchema>;

export type PlanEntryPatch = Partial<Pick<PlanEntry, 'status' | 'workerId' | 'note'>>;

const storeSchema = z.object({ version: z.literal(1), entries: z.array(planEntrySchema) });
type Store = z.infer<typeof storeSchema>;

/** The Général keeps `plan.json`; each project has its own plan, `plans/<slug>.json`. */
export const planFile = (project?: string) => dataFile(project ? path.join('plans', `${project}.json`) : 'plan.json');

const emptyStore = (): Store => ({ version: 1, entries: [] });

export const loadPlan = async (project?: string) => (await readJson(planFile(project), storeSchema, emptyStore)).entries;

export const savePlan = (entries: PlanEntry[], project?: string) =>
    updateJson(planFile(project), storeSchema, emptyStore, () => ({
        next: { version: 1 as const, entries },
        result: undefined,
    }));

/** Appends after the existing entries. A ticket already in the plan rejects the whole batch. */
export const addPlanEntries = (entries: PlanEntry[], project?: string) =>
    updateJson(planFile(project), storeSchema, emptyStore, (store) => {
        const planned = new Set(store.entries.map((item) => item.ticket));
        const duplicates = entries.filter((item) => planned.has(item.ticket)).map((item) => item.ticket);
        if (duplicates.length > 0) {
            throw new Error(`Already in the plan: ${duplicates.join(', ')}. Nothing added.`);
        }
        return { next: { version: 1 as const, entries: [...store.entries, ...entries] }, result: undefined };
    });

export const updatePlanEntry = (ticket: string, patch: PlanEntryPatch, project?: string) =>
    updateJson(planFile(project), storeSchema, emptyStore, (store) => {
        if (!store.entries.some((item) => item.ticket === ticket)) {
            throw new Error(`${ticket} is not in the plan.`);
        }
        return {
            next: {
                version: 1 as const,
                entries: store.entries.map((item) => (item.ticket === ticket ? { ...item, ...patch } : item)),
            },
            result: undefined,
        };
    });

/** Queued entries whose every dependency is done, in plan order. */
export const readyToStart = (plan: PlanEntry[]) => {
    const done = new Set(plan.filter((item) => item.status === 'done').map((item) => item.ticket));
    return plan.filter((item) => item.status === 'queued' && item.after.every((ticket) => done.has(ticket)));
};
