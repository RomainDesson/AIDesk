import path from 'node:path';

/** Runs a program with these arguments, never through a shell. Rejects like execFile: the error carries `stderr`, and `killed` past the timeout. */
export type RunFile = (file: string, args: string[], options: { timeout: number }) => Promise<{ stdout: string; stderr: string }>;

/** `<root>.worktrees/KEY`: the worktree of a ticket of a project, next to its root. */
export const projectTicketWorktreeDir = (root: string, ticket: string) => path.join(`${root}.worktrees`, ticket);
