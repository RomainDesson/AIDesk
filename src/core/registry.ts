import { z } from 'zod';

import type { Feature, FeatureInput, FeaturePatch } from '../shared/types.ts';
import { readJson, updateJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';
import { TICKET_KEY } from './ticketKeys.ts';

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ticketKey = z.string().regex(TICKET_KEY, 'must be a Jira key like ABC-123');
const trimmedList = z.array(z.string().trim().min(1)).default([]);

const featureSchema = z.object({
    slug: z.string().regex(SLUG, 'lowercase letters, digits and dashes'),
    name: z.string().trim().min(1),
    aliases: trimmedList,
    epic: ticketKey.optional(),
    folder: z.string().trim().min(1).optional(),
    repos: trimmedList,
    artifacts: trimmedList,
    sessions: trimmedList,
    extraTickets: z.array(ticketKey).default([]),
    archived: z.boolean().default(false),
    createdAt: z.string(),
    updatedAt: z.string(),
});

const registrySchema = z.object({
    version: z.literal(1),
    features: z.array(featureSchema),
});

type Registry = z.infer<typeof registrySchema>;

const inputSchema = featureSchema.omit({ artifacts: true, sessions: true, createdAt: true, updatedAt: true }).partial({
    aliases: true,
    repos: true,
    extraTickets: true,
    archived: true,
});

const patchSchema = inputSchema.omit({ slug: true }).partial();

export const registryFile = () => dataFile('features.json');

const emptyRegistry = (): Registry => ({ version: 1, features: [] });

const read = () => readJson(registryFile(), registrySchema, emptyRegistry);

const update = <R>(mutate: (registry: Registry) => { next: Registry; result: R }) =>
    updateJson(registryFile(), registrySchema, emptyRegistry, mutate);

const uniqueSorted = (values: string[]) => [...new Set(values)];

/** Empty strings from a form mean "unset". */
const blankToUndefined = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);

export const listFeatures = async (): Promise<Feature[]> => (await read()).features;

export const getFeature = async (slug: string): Promise<Feature | undefined> =>
    (await read()).features.find((feature) => feature.slug === slug);

export const createFeature = async (input: FeatureInput) => {
    const parsed = inputSchema.parse({
        ...input,
        epic: blankToUndefined(input.epic)?.toUpperCase(),
        folder: blankToUndefined(input.folder),
    });
    return update((registry) => {
        if (registry.features.some((feature) => feature.slug === parsed.slug)) {
            throw new Error(`A feature with slug "${parsed.slug}" already exists`);
        }
        const now = new Date().toISOString();
        const feature: Feature = {
            slug: parsed.slug,
            name: parsed.name,
            aliases: uniqueSorted(parsed.aliases ?? []),
            epic: parsed.epic,
            folder: parsed.folder,
            repos: uniqueSorted(parsed.repos ?? []),
            artifacts: [],
            sessions: [],
            extraTickets: uniqueSorted(parsed.extraTickets ?? []),
            archived: parsed.archived ?? false,
            createdAt: now,
            updatedAt: now,
        };
        return { next: { ...registry, features: [...registry.features, feature] }, result: feature };
    });
};

const modify = (slug: string, change: (feature: Feature) => Feature) =>
    update((registry) => {
        const index = registry.features.findIndex((feature) => feature.slug === slug);
        const current = registry.features[index];
        if (!current) {
            throw new Error(`Unknown feature "${slug}"`);
        }
        const next = { ...change(current), slug, updatedAt: new Date().toISOString() };
        const features = registry.features.with(index, featureSchema.parse(next));
        return { next: { ...registry, features }, result: next };
    });

export const updateFeature = async (slug: string, patch: FeaturePatch) => {
    const parsed = patchSchema.parse({
        ...patch,
        epic: blankToUndefined(patch.epic)?.toUpperCase(),
        folder: blankToUndefined(patch.folder),
    });
    return modify(slug, (feature) => ({
        ...feature,
        ...(parsed.name !== undefined && { name: parsed.name }),
        ...(parsed.aliases !== undefined && { aliases: uniqueSorted(parsed.aliases) }),
        ...(parsed.repos !== undefined && { repos: uniqueSorted(parsed.repos) }),
        ...(parsed.extraTickets !== undefined && { extraTickets: uniqueSorted(parsed.extraTickets) }),
        ...(parsed.archived !== undefined && { archived: parsed.archived }),
        // A key present in the patch with a blank value clears the field.
        ...('epic' in patch && { epic: parsed.epic }),
        ...('folder' in patch && { folder: parsed.folder }),
    }));
};

export const deleteFeature = (slug: string) =>
    update((registry) => {
        const features = registry.features.filter((feature) => feature.slug !== slug);
        if (features.length === registry.features.length) {
            throw new Error(`Unknown feature "${slug}"`);
        }
        return { next: { ...registry, features }, result: undefined };
    });

const toggle = (list: string[], value: string, on: boolean) =>
    on ? uniqueSorted([...list, value]) : list.filter((item) => item !== value);

export const setSessionPinned = (slug: string, sessionId: string, pinned: boolean) =>
    modify(slug, (feature) => ({ ...feature, sessions: toggle(feature.sessions, sessionId, pinned) }));

export const setArtifactLinked = (slug: string, url: string, linked: boolean) =>
    modify(slug, (feature) => ({ ...feature, artifacts: toggle(feature.artifacts, url, linked) }));

/**
 * Resolves what a person or an agent calls a feature: slug, name, alias or epic key (case-insensitive).
 * Ticket keys of epic children need Jira and are resolved by the feature service.
 */
export const matchFeature = (features: Feature[], reference: string) => {
    const needle = reference.trim().toLowerCase().replace(/^feature\s+/, '');
    if (!needle) {
        return undefined;
    }
    return (
        features.find((feature) => feature.slug === needle) ??
        features.find((feature) => feature.name.toLowerCase() === needle) ??
        features.find((feature) => feature.aliases.some((alias) => alias.toLowerCase() === needle)) ??
        features.find((feature) => feature.epic?.toLowerCase() === needle) ??
        features.find((feature) => feature.extraTickets.some((key) => key.toLowerCase() === needle))
    );
};
