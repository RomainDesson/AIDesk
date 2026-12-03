/**
 * Claude Code PostToolUse hook for the Artifact tool.
 * Reads the hook payload on stdin and stores published/listed artifacts in ~/.hive-desk/artifacts.json.
 * It must never disturb the session: it prints nothing and always exits 0. Failures go to capture-errors.log.
 */
import { appendFile, mkdir } from 'node:fs/promises';

import { saveLastCapture, sightingsFromHook, upsertArtifacts, type HookPayload } from '../core/artifacts.ts';
import { dataDir, dataFile } from '../core/paths.ts';

const MAX_STDIN_BYTES = 5_000_000;

const readStdin = async () => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += buffer.length;
        if (size > MAX_STDIN_BYTES) {
            throw new Error('Hook payload too large');
        }
        chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
};

const main = async () => {
    const payload = JSON.parse(await readStdin()) as HookPayload;
    if (payload.tool_name !== 'Artifact') {
        return;
    }
    const input = typeof payload.tool_input === 'object' && payload.tool_input !== null ? payload.tool_input : {};
    const action = 'action' in input && typeof input.action === 'string' ? input.action : 'publish';
    if (action === 'list' || action === 'publish') {
        await saveLastCapture(action, payload);
    }
    const sightings = await sightingsFromHook(payload, new Date().toISOString());
    if (sightings.length > 0) {
        await upsertArtifacts(sightings);
    }
};

try {
    await main();
} catch (error) {
    try {
        await mkdir(dataDir(), { recursive: true, mode: 0o700 });
        await appendFile(
            dataFile('capture-errors.log'),
            `${new Date().toISOString()} ${error instanceof Error ? error.message : String(error)}\n`,
            { mode: 0o600 },
        );
    } catch {
        // Nothing else to do: never fail the hook.
    }
}
process.exit(0);
