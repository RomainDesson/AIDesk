import { z } from 'zod';

import { readJson, writeJson } from './jsonStore.ts';
import { dataFile } from './paths.ts';

/** Statuses are grouped by name because the Jira client returns no status category. Case-insensitive regexes. */
export const DEFAULT_STATUS_PATTERNS = {
    done: '^(termin|done|closed|clos|fermé|resolved|résolu|livré|delivered|released|annul|cancel|won.?t|rejected|rejeté|abandon)',
    doing: '(cours|progress|review|revue|test|qa\\b|valid|bloqu|block|merg|deploy|recette)',
};

const jiraSchema = z.object({
    siteUrl: z.string().default(''),
    email: z.string().default(''),
    authMode: z.enum(['scoped', 'classic']).default('scoped'),
    cloudId: z.string().optional(),
    keychainService: z.string().default('mcp-jira'),
});

const modelSchema = z.enum(['default', 'fable', 'opus', 'sonnet', 'haiku']);
const effortSchema = z.enum(['low', 'medium', 'high']);

const roleSchema = (model: z.infer<typeof modelSchema>, effort: z.infer<typeof effortSchema>) =>
    z.object({ model: modelSchema.default(model), effort: effortSchema.default(effort) }).prefault({});

/** Defaults of `dispatcherModel` / `workerModel` before roles existed: only a different saved value was a choice. */
const LEGACY_MODEL_DEFAULTS = { dispatcherModel: 'sonnet', workerModel: 'default' } as const;
const LEGACY_ROLE = { dispatcherModel: 'orchestrator', workerModel: 'worker' } as const;

/** Reads the legacy model fields into `roles`, then drops them: `saveConfig` no longer writes them. */
const migrateLegacyModels = (raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) {
        return raw;
    }
    const { dispatcherModel, workerModel, ...config } = raw as Record<string, unknown>;
    const roles: Record<string, unknown> = { ...(config.roles as Record<string, unknown> | undefined) };
    for (const [field, legacy] of [
        ['dispatcherModel', dispatcherModel],
        ['workerModel', workerModel],
    ] as const) {
        const role = LEGACY_ROLE[field];
        if (typeof legacy === 'string' && legacy !== LEGACY_MODEL_DEFAULTS[field] && roles[role] === undefined) {
            roles[role] = { model: legacy };
        }
    }
    return { ...config, roles };
};

export const configSchema = z.preprocess(migrateLegacyModels, z.object({
    port: z.number().int().min(1024).max(65535).default(4317),
    /** Where per-feature doc folders live (CONTEXT.md, PRD/, source/…). */
    featuresRoot: z.string().default('~/.claude/features'),
    jira: jiraSchema.prefault({}),
    statusPatterns: z
        .object({
            done: z.string().default(DEFAULT_STATUS_PATTERNS.done),
            doing: z.string().default(DEFAULT_STATUS_PATTERNS.doing),
        })
        .prefault({}),
    /** Optional path to a `claude` binary for chats. The Agent SDK's bundled one is used otherwise. */
    claudeExecutable: z.string().optional(),
    openBrowser: z.boolean().default(true),
    /** Model and reasoning effort per role, chosen for cost: the quality goes where it pays (the split). */
    roles: z
        .object({
            orchestrator: roleSchema('sonnet', 'medium'),
            split: roleSchema('opus', 'high'),
            worker: roleSchema('sonnet', 'medium'),
            brief: roleSchema('haiku', 'low'),
        })
        .prefault({}),
    /** Workers wake the dispatcher: finished turns, questions, errors and unexpected stops reach it, batched. */
    proactiveDispatcher: z.boolean().default(true),
    /** Parts of AIDesk the user can turn off: pages, API routes, dispatcher tools and the workers' features MCP. */
    modules: z
        .object({
            jira: z.boolean().default(true),
            github: z.boolean().default(true),
            features: z.boolean().default(true),
            artifacts: z.boolean().default(true),
        })
        .prefault({}),
}));

export type AppConfig = z.infer<typeof configSchema>;

export const configFile = () => dataFile('config.json');

export const loadConfig = () => readJson(configFile(), configSchema, () => configSchema.parse({}));

export const saveConfig = async (config: AppConfig) => {
    const validated = configSchema.parse(config);
    await writeJson(configFile(), validated);
    return validated;
};
