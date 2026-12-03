import { query, type SDKControlGetUsageResponse, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import { SDK_CLIENT_APP } from '../core/appInfo.ts';
import type { AppConfig } from '../core/config.ts';
import { dataDir, expandHome } from '../core/paths.ts';
import type { UsageDto, UsageWindow } from '../shared/types.ts';

const CACHE_TTL_MS = 5 * 60_000;
/** The first answer of a fresh process can come before the CLI fetched the limits: ask again a few times. */
const RETRIES = 6;
const RETRY_DELAY_MS = 1_500;

type RateLimits = NonNullable<SDKControlGetUsageResponse['rate_limits']>;

const toWindow = (window: { utilization: number | null; resets_at: string | null } | null | undefined): UsageWindow | undefined =>
    window && typeof window.utilization === 'number'
        ? { utilization: Math.round(window.utilization), resetsAt: window.resets_at ?? undefined }
        : undefined;

export const toUsageDto = (response: Pick<SDKControlGetUsageResponse, 'subscription_type' | 'rate_limits_available' | 'rate_limits'>, fetchedAt: string): UsageDto => {
    const limits: RateLimits | null = response.rate_limits;
    if (!response.rate_limits_available) {
        return { available: false, plan: response.subscription_type ?? undefined, fetchedAt, error: 'Plan limits do not apply to this login.' };
    }
    if (!limits) {
        return { available: false, plan: response.subscription_type ?? undefined, fetchedAt, error: 'Claude Code did not return the limits yet.' };
    }
    return {
        available: true,
        plan: response.subscription_type ?? undefined,
        fiveHour: toWindow(limits.five_hour),
        sevenDay: toWindow(limits.seven_day),
        fetchedAt,
    };
};

/** A prompt stream that never yields: the process starts, but nothing is ever sent to the model (cost $0). */
const silentPrompt: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<SDKUserMessage>>(() => undefined) }),
};

/**
 * Reads the claude.ai plan limits behind Claude Code's `/usage`, through the Agent SDK.
 * ⚠️ The SDK method is explicitly experimental: the SDK version is pinned, and any failure shows "unavailable".
 */
const fetchUsage = async (config: AppConfig): Promise<UsageDto> => {
    const probe = query({
        prompt: silentPrompt,
        options: {
            cwd: dataDir(),
            settingSources: [],
            tools: [],
            persistSession: false,
            ...(config.claudeExecutable && { pathToClaudeCodeExecutable: expandHome(config.claudeExecutable) }),
            env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: SDK_CLIENT_APP },
        },
    });
    try {
        const read = probe.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
        if (typeof read !== 'function') {
            return { available: false, fetchedAt: new Date().toISOString(), error: 'This Agent SDK version has no usage API.' };
        }
        let dto = toUsageDto(await read.call(probe, { skipBehaviors: true }), new Date().toISOString());
        for (let attempt = 1; attempt < RETRIES && !dto.available && dto.error?.includes('yet'); attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
            dto = toUsageDto(await read.call(probe, { skipBehaviors: true }), new Date().toISOString());
        }
        return dto;
    } finally {
        probe.close();
    }
};

export const createUsageProbe = (getConfig: () => Promise<AppConfig>) => {
    let cached: { at: number; value: UsageDto } | undefined;
    let inFlight: Promise<UsageDto> | undefined;

    return {
        get: (refresh = false): Promise<UsageDto> => {
            if (cached && !refresh && Date.now() - cached.at < CACHE_TTL_MS) {
                return Promise.resolve(cached.value);
            }
            inFlight ??= getConfig()
                .then(fetchUsage)
                .catch((error: unknown): UsageDto => ({
                    available: false,
                    fetchedAt: new Date().toISOString(),
                    error: error instanceof Error ? error.message : String(error),
                }))
                .then((value) => {
                    // Keep a failure only briefly: the next poll retries.
                    cached = { at: value.available ? Date.now() : Date.now() - CACHE_TTL_MS + 30_000, value };
                    return value;
                })
                .finally(() => {
                    inFlight = undefined;
                });
            return inFlight;
        },
    };
};

export type UsageProbe = ReturnType<typeof createUsageProbe>;
