/** A Jira key such as ABC-123. Uppercase only, so words like "acme-57" never match in free text. */
export const TICKET_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

const KEY_IN_TEXT = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
/** Branches are often lowercase (`fix/abc-567-timeout`): match case-insensitively, then normalise. */
const KEY_IN_BRANCH = /(?:^|\/)([a-z][a-z0-9_]*-\d+)(?=$|[/_-])/gi;

const unique = (keys: string[]) => [...new Set(keys)];

export const extractTicketKeys = (text: string | undefined) => unique(text?.match(KEY_IN_TEXT) ?? []);

/** The tickets a worker works on: the ones it was given and the ones in its title. Its task also quotes other tickets as context. */
export const workerTicketKeys = ({ title, tickets }: { title: string; tickets?: string[] | undefined }) =>
    unique([...(tickets ?? []).map((key) => key.toUpperCase()), ...extractTicketKeys(title)]);

export const extractBranchTicketKeys = (branch: string | undefined) => {
    if (!branch) {
        return [];
    }
    return unique([...branch.matchAll(KEY_IN_BRANCH)].map((match) => (match[1] ?? '').toUpperCase()));
};
