import { stat } from 'node:fs/promises';
import { z } from 'zod';

import type { Project, ProjectPatch } from '../shared/types.ts';
import { readJson, updateJson } from './jsonStore.ts';
import { dataFile, isInside } from './paths.ts';

export type { Project };

export const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** No defaults: a project comes back exactly as it was saved. */
const projectSchema = z.object({
    slug: z.string().regex(SLUG, 'lowercase letters, digits and dashes'),
    name: z.string().trim().min(1),
    root: z.string().trim().min(1),
    tickets: z.enum(['jira', 'local']),
    jiraKeys: z.array(z.string().trim().min(1)).optional(),
    delivery: z.enum(['pr', 'merge']),
    setupCommand: z.string().trim().optional(),
});

const patchSchema = projectSchema.omit({ slug: true }).partial();

const storeSchema = z.object({ version: z.literal(1), projects: z.array(projectSchema) });
type Store = z.infer<typeof storeSchema>;

export const projectsFile = () => dataFile('projects.json');

const emptyStore = (): Store => ({ version: 1, projects: [] });

const update = <R>(mutate: (store: Store) => { next: Store; result: R }) =>
    updateJson(projectsFile(), storeSchema, emptyStore, mutate);

const assertFolder = async (root: string) => {
    const info = await stat(root).catch(() => undefined);
    if (!info?.isDirectory()) {
        throw new Error(`Folder ${root} does not exist`);
    }
};

export const listProjects = async (): Promise<Project[]> =>
    (await readJson(projectsFile(), storeSchema, emptyStore)).projects;

export const addProject = async (project: Project) => {
    const parsed = projectSchema.parse(project);
    await assertFolder(parsed.root);
    return update((store) => {
        if (store.projects.some(({ slug }) => slug === parsed.slug)) {
            throw new Error(`A project with slug "${parsed.slug}" already exists`);
        }
        return { next: { ...store, projects: [...store.projects, parsed] }, result: parsed };
    });
};

export const updateProject = async (slug: string, patch: ProjectPatch) => {
    const parsed = patchSchema.parse(patch);
    if (parsed.root !== undefined) {
        await assertFolder(parsed.root);
    }
    return update((store) => {
        const index = store.projects.findIndex((project) => project.slug === slug);
        const current = store.projects[index];
        if (!current) {
            throw new Error(`Unknown project "${slug}"`);
        }
        const next = projectSchema.parse({ ...current, ...parsed });
        return { next: { ...store, projects: store.projects.with(index, next) }, result: next };
    });
};

export const removeProject = (slug: string) =>
    update((store) => {
        const projects = store.projects.filter((project) => project.slug !== slug);
        if (projects.length === store.projects.length) {
            throw new Error(`Unknown project "${slug}"`);
        }
        return { next: { ...store, projects }, result: undefined };
    });

/** The project holding this absolute folder: its root, a sub-folder, or one of its worktrees (`<root>.worktrees/<ticket>`). */
export const projectOf = (projects: Project[], folder: string) =>
    projects.find((project) => isInside(project.root, folder) || isInside(`${project.root}.worktrees`, folder));

/** Session folders worth offering as new projects: git repos that no project holds yet, worktrees included. */
export const suggestProjects = (folders: string[], projects: Project[], isGitRepo: (folder: string) => boolean) =>
    [...new Set(folders)].filter((folder) => !projectOf(projects, folder) && isGitRepo(folder));
