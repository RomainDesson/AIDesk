import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = os.homedir();

/** Root of the app checkout (two levels above src/core). */
export const APP_ROOT = fileURLToPath(new URL('../..', import.meta.url));

export const expandHome = (p: string) => {
    if (p === '~') {
        return HOME;
    }
    if (p.startsWith('~/')) {
        return path.join(HOME, p.slice(2));
    }
    return p;
};

export const contractHome = (p: string, home = HOME) => (p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);

/** `AIDESK_<NAME>`, else the old `HIVE_DESK_<NAME>`. */
export const appEnv = (name: string, env: NodeJS.ProcessEnv = process.env) => env[`AIDESK_${name}`] ?? env[`HIVE_DESK_${name}`];

/** Data directory: AIDESK_HOME, else HIVE_DESK_HOME, else `~/.hive-desk` if it exists, else `~/.aidesk`. */
export const resolveDataDir = (env: NodeJS.ProcessEnv, exists: (p: string) => boolean) => {
    const fromEnv = appEnv('HOME', env);
    if (fromEnv) {
        return path.resolve(expandHome(fromEnv));
    }
    const legacy = path.join(HOME, '.hive-desk');
    return exists(legacy) ? legacy : path.join(HOME, '.aidesk');
};

export const dataDir = () => resolveDataDir(process.env, existsSync);

export const dataFile = (name: string) => path.join(dataDir(), name);

/** True when `child` is `parent` itself or lives below it. Both must be absolute and normalised. */
export const isInside = (parent: string, child: string) => {
    const relative = path.relative(parent, child);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/** Distinct directories that exist, in the given order (`~` allowed). */
export const existingDirectories = (directories: (string | undefined)[]) =>
    [...new Set(directories.filter((directory): directory is string => Boolean(directory)))].filter((directory) =>
        existsSync(expandHome(directory)),
    );
