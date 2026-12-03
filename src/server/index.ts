import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { getRequestListener, type HttpBindings } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';

import { APP_ROOT, appEnv } from '../core/paths.ts';
import { DISPATCHER_ID, type WsServerMessage } from '../shared/types.ts';
import { createApi } from './api.ts';
import { createAppContext } from './context.ts';
import { createSecurity, loadOrCreateToken } from './security.ts';

const isProduction = process.env.NODE_ENV === 'production';
const WEB_ROOT = path.join(APP_ROOT, 'src', 'web');
const WEB_DIST = path.join(APP_ROOT, 'dist', 'web');

const context = await createAppContext();
const config = await context.getConfig();
const port = Number(appEnv('PORT') ?? config.port);
const security = createSecurity(port, await loadOrCreateToken());

// ─── HTTP ────────────────────────────────────────────────────────────────

const app = new Hono<{ Bindings: HttpBindings }>();

app.get('/auth', (c) => {
    if (!security.tokenMatches(c.req.query('token') ?? null)) {
        return c.text('Invalid token. Use the URL printed by the server.', 403);
    }
    c.header('Set-Cookie', security.cookie());
    c.header('Referrer-Policy', 'no-referrer');
    return c.redirect('/');
});

app.use('/api/*', async (c, next) => {
    if (!security.authenticated(c.env.incoming)) {
        return c.json({ error: 'Not authenticated: open the URL printed by the server.' }, 401);
    }
    await next();
});

// A project removed or moved through the API stops its orchestrator.
app.use('/api/projects/:slug', async (c, next) => {
    await next();
    if (c.req.method !== 'GET' && c.res.ok) {
        await context.orchestrators.syncProjects();
    }
});

app.route('/api', createApi(context));
// A mounted router's notFound never fires: answer unknown API paths here, before the SPA fallback.
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

if (isProduction) {
    app.use('/*', serveStatic({ root: path.relative(process.cwd(), WEB_DIST) }));
    // SPA fallback: every other path renders the app shell.
    app.get('*', async (c) => c.html(await readFile(path.join(WEB_DIST, 'index.html'), 'utf8')));
}

const honoListener = getRequestListener(app.fetch, { overrideGlobalObjects: false });

const vite = isProduction
    ? undefined
    : await import('vite').then(({ createServer }) =>
          createServer({
              configFile: path.join(APP_ROOT, 'vite.config.ts'),
              root: WEB_ROOT,
              server: { middlewareMode: true, hmr: { port: port + 1, host: '127.0.0.1' } },
              appType: 'spa',
          }),
      );

const server = http.createServer((req, res) => {
    if (!security.hostAllowed(req) || !security.originAllowed(req)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden host or origin');
        return;
    }
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const url = req.url ?? '/';
    if (vite && !url.startsWith('/api/') && !url.startsWith('/auth')) {
        vite.middlewares(req, res);
        return;
    }
    void honoListener(req, res);
});

// ─── WebSocket ───────────────────────────────────────────────────────────

const agentId = z.string().min(1).max(64);

const clientMessageSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('subscribe'), agentId }),
    z.object({ type: z.literal('unsubscribe'), agentId }),
    z.object({ type: z.literal('send'), agentId, text: z.string().max(200_000) }),
    z.object({
        type: z.literal('permission'),
        agentId,
        requestId: z.string(),
        decision: z.enum(['allow', 'allow_always', 'deny']),
        answers: z.record(z.string(), z.string()).optional(),
    }),
    z.object({ type: z.literal('interrupt'), agentId }),
]);

type ClientMessage = z.infer<typeof clientMessageSchema>;

const wss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });

server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws') {
        return;
    }
    if (!security.hostAllowed(req) || !security.originAllowed(req) || !security.authenticated(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

const sendTo = (ws: WebSocket, message: WsServerMessage) => {
    if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(message));
    }
};

/** The whole board goes to every connection on each change, coalesced to one push per tick. */
let boardTimer: NodeJS.Timeout | undefined;
const pushBoard = () => {
    clearTimeout(boardTimer);
    boardTimer = setTimeout(() => {
        const message: WsServerMessage = { type: 'workers', workers: context.workers.list() };
        wss.clients.forEach((client) => sendTo(client, message));
    }, 50);
};
context.workers.onChange(pushBoard);

const PROJECT_DISPATCHER = `${DISPATCHER_ID}:`;

/** `dispatcher` is the Général, `dispatcher:<slug>` a project's orchestrator (undefined for an unknown project). */
const orchestratorOf = (agentId: string) =>
    agentId === DISPATCHER_ID
        ? Promise.resolve(context.orchestrators.general)
        : context.orchestrators.forProject(agentId.slice(PROJECT_DISPATCHER.length));

const handle = async (message: ClientMessage, subscriptions: Map<string, () => void>, send: (m: WsServerMessage) => void) => {
    const isDispatcher = message.agentId === DISPATCHER_ID || message.agentId.startsWith(PROJECT_DISPATCHER);
    const dispatcher = isDispatcher ? await orchestratorOf(message.agentId) : undefined;
    if (isDispatcher ? !dispatcher : !context.workers.has(message.agentId)) {
        send({ type: 'error', agentId: message.agentId, message: `This ${isDispatcher ? 'project' : 'worker'} no longer exists.` });
        return;
    }
    switch (message.type) {
        case 'subscribe':
            subscriptions.get(message.agentId)?.();
            subscriptions.set(message.agentId, dispatcher ? dispatcher.subscribe(send) : context.workers.subscribe(message.agentId, send));
            return;
        case 'unsubscribe':
            subscriptions.get(message.agentId)?.();
            subscriptions.delete(message.agentId);
            return;
        case 'send':
            if (dispatcher) {
                await dispatcher.send(message.text);
            } else {
                await context.workers.send(message.agentId, message.text, 'user');
            }
            return;
        case 'permission':
            if (dispatcher) {
                dispatcher.resolvePermission(message.requestId, message.decision);
            } else {
                context.workers.resolvePermission(message.agentId, message.requestId, message.decision, message.answers);
            }
            return;
        case 'interrupt':
            await (dispatcher ? dispatcher.interrupt() : context.workers.interrupt(message.agentId));
            return;
    }
};

wss.on('connection', (ws: WebSocket) => {
    const subscriptions = new Map<string, () => void>();
    const send = (message: WsServerMessage) => sendTo(ws, message);
    send({ type: 'workers', workers: context.workers.list() });

    ws.on('message', (raw) => {
        let parsed: ClientMessage;
        try {
            parsed = clientMessageSchema.parse(JSON.parse(String(raw)));
        } catch {
            send({ type: 'error', message: 'Malformed message' });
            return;
        }
        handle(parsed, subscriptions, send).catch((error: unknown) =>
            send({ type: 'error', agentId: parsed.agentId, message: error instanceof Error ? error.message : String(error) }),
        );
    });

    ws.on('close', () => subscriptions.forEach((unsubscribe) => unsubscribe()));
});

// ─── Start ───────────────────────────────────────────────────────────────

server.listen(port, '127.0.0.1', () => {
    const url = security.loginUrl();
    console.log(`\n  AIDesk ${isProduction ? '' : '(dev) '}→ ${url}\n`);
    // AIDESK_OPEN=0 keeps the browser closed (scripts, tests).
    if (isProduction && config.openBrowser && appEnv('OPEN') !== '0' && process.platform === 'darwin') {
        execFile('open', [url]);
    }
});

const shutdown = () => {
    context.orchestrators.stopAll();
    void context.workers.stopAll().finally(() => {
        wss.close();
        void vite?.close();
        server.close(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 3_000).unref();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
