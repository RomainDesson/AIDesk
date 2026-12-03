import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { isErrnoException, writeText } from './jsonStore.ts';
import { dataDir } from './paths.ts';
import { SLUG } from './projects.ts';

const statusSchema = z.enum(['todo', 'doing', 'done']);

const headerSchema = z.object({
    title: z.string().trim().min(1).regex(/^[^\r\n]*$/, 'a single line'),
    status: statusSchema,
    created: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type LocalTicketStatus = z.infer<typeof statusSchema>;

export type LocalTicket = { key: string; title: string; status: LocalTicketStatus; created: string; body: string };

const EXTENSION = '.md';

const ticketsFolder = (project: string) => {
    if (!SLUG.test(project)) {
        throw new Error(`Invalid project slug "${project}"`);
    }
    return path.join(dataDir(), 'tickets', project);
};

/** `acme-app` → `AA`, `billing` → `BILLING`: the keys then match TICKET_KEY. */
const keyPrefix = (project: string) => {
    const words = project.split('-').filter(Boolean);
    return (words.length > 1 ? words.map((word) => word.charAt(0)) : words).join('').toUpperCase();
};

const keyNumber = (project: string, key: string) => {
    const match = new RegExp(`^${keyPrefix(project)}-(\\d+)$`).exec(key);
    return match ? Number(match[1]) : undefined;
};

/** Absolute path of a ticket's file. */
export const ticketFile = (project: string, key: string) => {
    if (keyNumber(project, key) === undefined) {
        throw new Error(`${key} is not a ticket key of ${project}`);
    }
    return path.join(ticketsFolder(project), `${key}${EXTENSION}`);
};

/** The project's ticket keys, by number. No folder yet means no ticket. */
const listKeys = async (project: string) => {
    const names = await readdir(ticketsFolder(project)).catch((error: unknown) => {
        if (isErrnoException(error) && error.code === 'ENOENT') {
            return [];
        }
        throw error;
    });
    return names
        .filter((name) => name.endsWith(EXTENSION))
        .flatMap((name) => {
            const key = name.slice(0, -EXTENSION.length);
            const number = keyNumber(project, key);
            return number === undefined ? [] : [{ key, number }];
        })
        .sort((a, b) => a.number - b.number);
};

/** Local date, YYYY-MM-DD. */
const today = () => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
};

/**
 * A ticket file: a header between two `---` lines, one `name: value` per line, then a blank line and the body.
 *
 * ---
 * title: Page Tickets locaux
 * status: todo
 * created: 2026-12-03
 * ---
 *
 * Free markdown body.
 */
const FILE = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/;
const FIELD = /^(\w+): ?(.*)$/;

const toMarkdown = ({ title, status, created, body }: Omit<LocalTicket, 'key'>) =>
    `---\ntitle: ${title}\nstatus: ${status}\ncreated: ${created}\n---\n\n${body}\n`;

const parseTicket = (file: string, key: string, raw: string): LocalTicket => {
    const match = FILE.exec(raw);
    if (!match) {
        throw new Error(`${file} has no ticket header. Fix or delete it.`);
    }
    const [, header = '', rest = ''] = match;
    const fields = Object.fromEntries(
        header.split('\n').flatMap((line) => {
            const field = FIELD.exec(line);
            return field ? [[field[1], field[2]]] : [];
        }),
    );
    const result = headerSchema.safeParse(fields);
    if (!result.success) {
        throw new Error(`${file} has an invalid header: ${result.error.message}`);
    }
    return { key, ...result.data, body: rest.endsWith('\n') ? rest.slice(0, -1) : rest };
};

export const readLocalTicket = async (project: string, key: string) => {
    const file = ticketFile(project, key);
    const raw = await readFile(file, 'utf8').catch((error: unknown) => {
        throw isErrnoException(error) && error.code === 'ENOENT' ? new Error(`Unknown ticket ${key}`) : error;
    });
    return parseTicket(file, key, raw);
};

export const listLocalTickets = async (project: string) =>
    Promise.all((await listKeys(project)).map(({ key }) => readLocalTicket(project, key)));

/** Numbered after the highest existing key, not after the count: a deleted ticket leaves a gap. Starts as `todo`. */
export const createLocalTicket = async (project: string, { title, body }: { title: string; body: string }) => {
    const header = headerSchema.parse({ title, status: 'todo', created: today() });
    const key = `${keyPrefix(project)}-${((await listKeys(project)).at(-1)?.number ?? 0) + 1}`;
    await writeText(ticketFile(project, key), toMarkdown({ ...header, body }));
    return key;
};

export const setLocalTicketStatus = async (project: string, key: string, status: LocalTicketStatus) => {
    const ticket = await readLocalTicket(project, key);
    await writeText(ticketFile(project, key), toMarkdown({ ...ticket, status: statusSchema.parse(status) }));
};
