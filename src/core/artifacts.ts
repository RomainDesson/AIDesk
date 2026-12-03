import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import type { ArtifactEntry } from '../shared/types.ts';
import { readJson, updateJson, writeJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+/g;
/**
 * One line of the Artifact tool's `list` output:
 *   - (mine) Frontend CVE Triage — https://claude.ai/artifact/43sh… — updated 2026-10-14
 * Titles may themselves contain " — ": the URL anchors the split.
 */
const LIST_LINE =
    /^\s*-\s+(?:\((mine|shared)\)\s+)?(.+?)\s+—\s+(https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+)(?:\s+—\s+updated\s+(\S+))?\s*$/;

const entrySchema = z.object({
    url: z.string(),
    title: z.string(),
    owner: z.enum(['mine', 'shared', 'unknown']),
    description: z.string().optional(),
    updatedAt: z.string().optional(),
    lastSeenAt: z.string(),
    source: z.enum(['list', 'publish', 'manual']),
});

const storeSchema = z.object({
    version: z.literal(1),
    lastCaptureAt: z.string().optional(),
    artifacts: z.array(entrySchema),
});

type Store = z.infer<typeof storeSchema>;

export const artifactsFile = () => dataFile('artifacts.json');

const emptyStore = (): Store => ({ version: 1, artifacts: [] });

export const readArtifactStore = () => readJson(artifactsFile(), storeSchema, emptyStore);

export const listArtifacts = async (): Promise<ArtifactEntry[]> => (await readArtifactStore()).artifacts;

export const normaliseArtifactUrl = (url: string) => url.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');

/** Merges new sightings into the store. Known fields are never erased by a sighting that lacks them. */
export const upsertArtifacts = (sightings: ArtifactEntry[]) =>
    updateJson(artifactsFile(), storeSchema, emptyStore, (store) => {
        const byUrl = new Map(store.artifacts.map((artifact) => [artifact.url, artifact]));
        for (const sighting of sightings) {
            const url = normaliseArtifactUrl(sighting.url);
            const previous = byUrl.get(url);
            byUrl.set(url, {
                ...previous,
                ...Object.fromEntries(Object.entries(sighting).filter(([, value]) => value !== undefined)),
                url,
                owner: sighting.owner === 'unknown' ? (previous?.owner ?? 'unknown') : sighting.owner,
                title: sighting.title || previous?.title || url,
            } as ArtifactEntry);
        }
        // Dated artifacts first (newest first), then undated ones (shared artifacts carry no date) by title.
        const artifacts = [...byUrl.values()].sort(
            (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.title.localeCompare(b.title),
        );
        return {
            next: { version: 1 as const, lastCaptureAt: new Date().toISOString(), artifacts },
            result: sightings.length,
        };
    });

export const removeArtifact = (url: string) =>
    updateJson(artifactsFile(), storeSchema, emptyStore, (store) => ({
        next: { ...store, artifacts: store.artifacts.filter((artifact) => artifact.url !== normaliseArtifactUrl(url)) },
        result: undefined,
    }));

// ─── Hook payload parsing ────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Every string found in a JSON value, depth-first. The tool response shape is not documented. */
const collectStrings = (value: unknown, out: string[] = [], depth = 0): string[] => {
    if (depth > 8) {
        return out;
    }
    if (typeof value === 'string') {
        out.push(value);
    } else if (Array.isArray(value)) {
        value.forEach((item) => collectStrings(item, out, depth + 1));
    } else if (isRecord(value)) {
        Object.values(value).forEach((item) => collectStrings(item, out, depth + 1));
    }
    return out;
};

type StructuredArtifact = { url: string; title?: string; rel?: string; updatedAt?: string; description?: string };

/**
 * Objects carrying `{ url, title }`. The real `list` response is structured:
 *   { artifacts: [{ title, url, updatedAt: "2026-10-14T15:26:09Z", rel: "mine" | "shared" }], scope, pins_enabled }
 */
const collectStructured = (value: unknown, out: StructuredArtifact[] = [], depth = 0) => {
    if (depth > 8) {
        return out;
    }
    if (Array.isArray(value)) {
        value.forEach((item) => collectStructured(item, out, depth + 1));
    } else if (isRecord(value)) {
        if (typeof value.url === 'string' && new RegExp(ARTIFACT_URL.source).test(value.url)) {
            const text = (key: string) => (typeof value[key] === 'string' ? (value[key] as string) : undefined);
            out.push({
                url: value.url,
                ...(text('title') !== undefined && { title: text('title') }),
                ...(text('rel') !== undefined && { rel: text('rel') }),
                ...(text('updatedAt') !== undefined && { updatedAt: text('updatedAt') }),
                ...(text('description') !== undefined && { description: text('description') }),
            });
        }
        Object.values(value).forEach((item) => collectStructured(item, out, depth + 1));
    }
    return out;
};

export const parseArtifactList = (text: string, seenAt: string): ArtifactEntry[] =>
    text.split('\n').flatMap((line) => {
        const match = LIST_LINE.exec(line);
        if (!match) {
            return [];
        }
        const [, owner, title, url, updated] = match;
        return [
            {
                url: normaliseArtifactUrl(url ?? ''),
                title: (title ?? '').trim(),
                owner: owner === 'mine' || owner === 'shared' ? owner : 'unknown',
                updatedAt: updated && /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated.slice(0, 10) : undefined,
                lastSeenAt: seenAt,
                source: 'list',
            },
        ];
    });

const htmlTitle = async (file: string) => {
    try {
        const html = await readFile(file, 'utf8');
        return /<title>([^<]{1,200})<\/title>/i.exec(html)?.[1]?.trim();
    } catch {
        return undefined;
    }
};

export type HookPayload = {
    tool_name?: unknown;
    tool_input?: unknown;
    tool_response?: unknown;
    cwd?: unknown;
};

/**
 * Turns a PostToolUse payload of the Artifact tool into sightings.
 * - `list` → one entry per listed artifact.
 * - `publish` of a page (not an asset upload) → the published artifact.
 * Everything else (read, open, delete, asset uploads…) is ignored.
 */
export const sightingsFromHook = async (payload: HookPayload, seenAt: string): Promise<ArtifactEntry[]> => {
    if (payload.tool_name !== 'Artifact' || !isRecord(payload.tool_input)) {
        return [];
    }
    const input = payload.tool_input;
    const action = typeof input.action === 'string' ? input.action : 'publish';
    const strings = collectStrings(payload.tool_response);

    if (action === 'list') {
        if (input.scope === 'files' || input.scope === 'assets' || input.scope === 'types') {
            return [];
        }
        const structured = collectStructured(payload.tool_response);
        if (structured.length > 0) {
            return structured.map(({ url, title, rel, updatedAt, description }) => ({
                url: normaliseArtifactUrl(url),
                title: title ?? '',
                owner: rel === 'mine' || rel === 'shared' ? rel : 'unknown',
                description,
                updatedAt: updatedAt && /^\d{4}-\d{2}-\d{2}/.test(updatedAt) ? updatedAt.slice(0, 10) : undefined,
                lastSeenAt: seenAt,
                source: 'list' as const,
            }));
        }
        // Fallback: the text rendering of the same list.
        return strings.flatMap((text) => parseArtifactList(text, seenAt));
    }

    if (action !== 'publish' || input.asset === true) {
        return [];
    }

    const url =
        (typeof input.url === 'string' && input.url) ||
        strings.flatMap((text) => text.match(ARTIFACT_URL) ?? [])[0];
    if (!url) {
        return [];
    }
    const filePath =
        typeof input.file_path === 'string'
            ? path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '/', input.file_path)
            : undefined;
    const title =
        (typeof input.title === 'string' && input.title) ||
        (filePath && filePath.endsWith('.html') ? await htmlTitle(filePath) : undefined) ||
        (filePath ? path.basename(filePath, path.extname(filePath)) : '');

    return [
        {
            url: normaliseArtifactUrl(url),
            title,
            owner: 'mine',
            description: typeof input.description === 'string' ? input.description : undefined,
            updatedAt: seenAt.slice(0, 10),
            lastSeenAt: seenAt,
            source: 'publish',
        },
    ];
};

/** Keeps the last raw payload per action, to check the parser against the real format. */
export const saveLastCapture = (action: string, payload: unknown) =>
    writeJson(dataFile(`captures/last-${action.replace(/[^a-z]/gi, '')}.json`), payload);
