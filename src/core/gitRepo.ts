import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

const GITHUB_REMOTE = /^(?:(?:https?|ssh|git):\/\/)?(?:[^@/]+@)?github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

/** `git@github.com:acme/app.git` → `acme/app`. Other hosts give undefined. */
export const parseGithubRepo = (remote: string) => {
    const match = GITHUB_REMOTE.exec(remote.trim());
    return match ? `${match[1]}/${match[2]}` : undefined;
};

/** The GitHub repo of a folder's `origin` remote, if it has one. */
export const githubRepoOf = async (cwd: string) => {
    try {
        const { stdout } = await run('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { timeout: 3_000 });
        return parseGithubRepo(stdout);
    } catch {
        return undefined;
    }
};

/** The checked-out branch of a folder, undefined when it is not a repo or HEAD is detached. */
export const branchOf = async (cwd: string) => {
    try {
        const { stdout } = await run('git', ['-C', cwd, 'symbolic-ref', '--short', '-q', 'HEAD'], { timeout: 3_000 });
        return stdout.trim() || undefined;
    } catch {
        return undefined;
    }
};

/** True when the folder is inside a git work tree. */
export const isRepo = async (cwd: string) => {
    try {
        await run('git', ['-C', cwd, 'rev-parse', '--git-dir'], { timeout: 3_000 });
        return true;
    } catch {
        return false;
    }
};

/** Answers from a cache and looks up unknown folders in the background, calling `onFound` when a repo turns up. */
export const createRepoLookup = (onFound: () => void, lookup: (cwd: string) => Promise<string | undefined> = githubRepoOf) => {
    const repos = new Map<string, string | undefined>();
    return (cwd: string) => {
        if (!repos.has(cwd)) {
            repos.set(cwd, undefined);
            void lookup(cwd).then((repo) => {
                if (repo) {
                    repos.set(cwd, repo);
                    onFound();
                }
            });
        }
        return repos.get(cwd);
    };
};
