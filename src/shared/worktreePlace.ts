/** The worktree of a ticket (`<root>.worktrees/ABC-123`), then any sub-folder. */
const TICKET_WORKTREE = /\.worktrees\/([A-Z][A-Z0-9_]+-\d+)(?:\/|$)/;

export type WorktreePlace = { ticket: string };

/** `~/code/acme-app.worktrees/ABC-123/src` → `{ ticket: 'ABC-123' }`. Undefined outside a ticket worktree. */
export const worktreePlace = (cwd: string): WorktreePlace | undefined => {
    const ticket = TICKET_WORKTREE.exec(cwd)?.[1];
    return ticket ? { ticket } : undefined;
};
