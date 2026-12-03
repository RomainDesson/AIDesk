import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';

import { writeJson } from '../core/jsonStore.ts';
import { dataFile } from '../core/paths.ts';

/**
 * The server can start Claude Code agents with your permissions, so only this browser may talk to it:
 * - Host must be 127.0.0.1/localhost on our port → blocks DNS rebinding.
 * - Origin, when sent, must be ours → blocks cross-site requests and WebSockets.
 * - /api and /ws need a SameSite=Strict HttpOnly cookie, set once from the printed /auth?token=… URL.
 */

export const COOKIE_NAME = 'hive_desk_token';
const TOKEN_FILE = 'token.json';

export const loadOrCreateToken = async () => {
    const file = dataFile(TOKEN_FILE);
    try {
        const { token } = JSON.parse(await readFile(file, 'utf8')) as { token?: unknown };
        if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
            await chmod(file, 0o600);
            return token;
        }
    } catch {
        // Missing or unreadable: create a new one below.
    }
    const token = randomBytes(32).toString('hex');
    await writeJson(file, { token });
    return token;
};

const parseCookies = (header: string | undefined) =>
    new Map(
        (header ?? '')
            .split(';')
            .map((part) => part.trim().split('='))
            .filter((pair): pair is [string, string] => pair.length === 2 && Boolean(pair[0]))
            .map(([name, value]) => [name, decodeURIComponent(value)]),
    );

const safeEqual = (a: string, b: string) => {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
};

export const createSecurity = (port: number, token: string) => {
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    const origins = new Set([...hosts].map((host) => `http://${host}`));

    return {
        hostAllowed: (req: IncomingMessage) => hosts.has(req.headers.host ?? ''),
        originAllowed: (req: IncomingMessage) => {
            const origin = req.headers.origin;
            return origin === undefined || origins.has(origin);
        },
        authenticated: (req: IncomingMessage) => {
            const value = parseCookies(req.headers.cookie).get(COOKIE_NAME);
            return value !== undefined && safeEqual(value, token);
        },
        tokenMatches: (candidate: string | null) => candidate !== null && safeEqual(candidate, token),
        cookie: () => `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
        loginUrl: () => `http://127.0.0.1:${port}/auth?token=${token}`,
    };
};

export type Security = ReturnType<typeof createSecurity>;
