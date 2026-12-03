/** A Jira key such as ABC-123, same shape as the server's `TICKET_KEY`. */
const KEY = /\b[A-Z][A-Z0-9_]+-\d+\b/g;

/** Shaped like Jira keys, but standards: `CVE-2024-1234` must not open Jira. */
const NOT_JIRA = new Set(['CVE', 'CWE', 'GHSA', 'ISO', 'RFC', 'SHA', 'UTF']);

export type TitlePart = { text: string; ticketKey?: string | undefined };

/** `[ABC-12] Fix` → `[`, `ABC-12`, `] Fix`: keys link to Jira, the rest to the PR (links cannot nest). */
export const splitTicketKeys = (title: string): TitlePart[] => {
    const parts: TitlePart[] = [];
    let last = 0;
    for (const match of title.matchAll(KEY)) {
        const key = match[0];
        if (NOT_JIRA.has(key.slice(0, key.indexOf('-')))) {
            continue;
        }
        if (match.index > last) {
            parts.push({ text: title.slice(last, match.index) });
        }
        parts.push({ text: key, ticketKey: key });
        last = match.index + key.length;
    }
    if (last < title.length) {
        parts.push({ text: title.slice(last) });
    }
    return parts;
};
