import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';

export const isErrnoException = (error: unknown): error is NodeJS.ErrnoException =>
    error instanceof Error && 'code' in error;

/**
 * Reads and validates a JSON file. A missing file yields `fallback()`.
 * A file that exists but is invalid throws: we never silently overwrite user data.
 */
export const readJson = async <T>(file: string, schema: z.ZodType<T>, fallback: () => T): Promise<T> => {
    let raw: string;
    try {
        raw = await readFile(file, 'utf8');
    } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
            return fallback();
        }
        throw error;
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error(`${file} is not valid JSON. Fix or delete it.`);
    }
    const result = schema.safeParse(parsed);
    if (!result.success) {
        throw new Error(`${file} does not match the expected shape: ${result.error.message}`);
    }
    return result.data;
};

/** Writes through a temporary file then renames it, so readers never see a half-written file. */
export const writeText = async (file: string, text: string, mode = 0o600) => {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, text, { mode });
    await rename(tmp, file);
};

export const writeJson = (file: string, value: unknown, mode = 0o600) =>
    writeText(file, `${JSON.stringify(value, null, 4)}\n`, mode);

const LOCK_RETRY_MS = 40;
const LOCK_TIMEOUT_MS = 3_000;
const LOCK_STALE_MS = 15_000;

/**
 * Cross-process lock: the server and the artifact hook can write the same file at the same time.
 * A lock file older than LOCK_STALE_MS is considered left behind by a crashed process.
 */
const withFileLock = async <T>(file: string, run: () => Promise<T>): Promise<T> => {
    const lock = `${file}.lock`;
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const startedAt = Date.now();
    for (;;) {
        try {
            const handle = await open(lock, 'wx');
            await handle.close();
            break;
        } catch (error) {
            if (!isErrnoException(error) || error.code !== 'EEXIST') {
                throw error;
            }
            const age = await stat(lock).then(
                (s) => Date.now() - s.mtimeMs,
                () => 0,
            );
            if (age > LOCK_STALE_MS) {
                await rm(lock, { force: true });
                continue;
            }
            if (Date.now() - startedAt > LOCK_TIMEOUT_MS) {
                throw new Error(`Timed out waiting for ${lock}`);
            }
            await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
        }
    }
    try {
        return await run();
    } finally {
        await rm(lock, { force: true });
    }
};

/** In-process queue per file, so two requests of the same server never interleave read-modify-write. */
const queues = new Map<string, Promise<unknown>>();

export const updateJson = <T, R>(
    file: string,
    schema: z.ZodType<T>,
    fallback: () => T,
    mutate: (current: T) => { next: T; result: R } | Promise<{ next: T; result: R }>,
): Promise<R> => {
    const previous = queues.get(file) ?? Promise.resolve();
    const task = previous
        .catch(() => undefined)
        .then(() =>
            withFileLock(file, async () => {
                const current = await readJson(file, schema, fallback);
                const { next, result } = await mutate(current);
                await writeJson(file, next);
                return result;
            }),
        );
    queues.set(file, task);
    return task;
};
