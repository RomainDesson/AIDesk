import { CheckCircle2, Copy, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import type { AgentEffort, AgentModel, AgentRole, AppConfigDto, AppModule } from '../../shared/types.ts';
import { useConfig, useHealth, useSaveConfig } from '../api.ts';
import { QueryState } from '../components/QueryState.tsx';
import { timeAgo } from '../format.ts';

const MODELS: { value: AgentModel; label: string }[] = [
    { value: 'default', label: 'Default (your settings)' },
    { value: 'fable', label: 'Fable' },
    { value: 'opus', label: 'Opus' },
    { value: 'sonnet', label: 'Sonnet' },
    { value: 'haiku', label: 'Haiku' },
];

const EFFORTS: { value: AgentEffort; label: string }[] = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
];

const ROLES: { value: AgentRole; label: string; hint: string }[] = [
    { value: 'orchestrator', label: 'Orchestrator', hint: 'It reacts and routes: a fast model keeps it available.' },
    { value: 'split', label: 'Split', hint: 'Reads the spec and the code, designs the tickets: quality pays here.' },
    { value: 'worker', label: 'Worker', hint: 'Used by new workers. Tests define done.' },
    { value: 'brief', label: 'Brief', hint: 'Summarises a worker for its panel.' },
];

const MODULES: { value: AppModule; label: string }[] = [
    { value: 'jira', label: 'Jira (My tickets)' },
    { value: 'github', label: 'GitHub (My PRs)' },
    { value: 'features', label: 'Features' },
    { value: 'artifacts', label: 'Artifacts' },
];

const CopyBlock = ({ text }: { text: string }) => {
    const [copied, setCopied] = useState(false);
    return (
        <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <pre className="mono small" style={{ flex: 1, margin: 0, padding: '8px 10px', background: 'var(--code-bg)', borderRadius: 'var(--radius-sm)', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                {text}
            </pre>
            <button
                type="button"
                className="icon-btn"
                title="Copy"
                onClick={async () => {
                    await navigator.clipboard.writeText(text);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                }}
            >
                {copied ? <CheckCircle2 size={15} /> : <Copy size={15} />}
            </button>
        </div>
    );
};

const Check = ({ ok, title, children }: { ok: boolean; title: string; children: ReactNode }) => (
    <div className="card" style={{ gap: 8 }}>
        <div className="row">
            {ok ? <CheckCircle2 size={17} color="var(--done)" /> : <XCircle size={17} color="var(--danger)" />}
            <h3>{title}</h3>
        </div>
        {children}
    </div>
);

const ConfigForm = ({ config }: { config: AppConfigDto }) => {
    const [draft, setDraft] = useState(config);
    const save = useSaveConfig();
    useEffect(() => setDraft(config), [config]);

    const setRole = (role: AgentRole, patch: Partial<AppConfigDto['roles'][AgentRole]>) =>
        setDraft((current) => ({ ...current, roles: { ...current.roles, [role]: { ...current.roles[role], ...patch } } }));
    const setJira = (patch: Partial<AppConfigDto['jira']>) => setDraft((current) => ({ ...current, jira: { ...current.jira, ...patch } }));
    const setModule = (module: AppModule, on: boolean) =>
        setDraft((current) => ({ ...current, modules: { ...current.modules, [module]: on } }));

    const submit = (event: FormEvent) => {
        event.preventDefault();
        save.mutate({ ...draft, jira: { ...draft.jira, cloudId: draft.jira.cloudId?.trim() || undefined } });
    };

    return (
        <form className="card" onSubmit={submit}>
            <h2>Configuration</h2>
            <span className="small faint">
                Stored in <code>~/.hive-desk/config.json</code>. The Jira token is never stored here: it is read from the macOS Keychain
                entry used by your <code>mcp-jira</code> server.
            </span>
            <div className="field" role="group" aria-label="Modules">
                <span className="field__label">Modules</span>
                <div className="row" style={{ gap: 16 }}>
                    {MODULES.map((module) => (
                        <label key={module.value} className="row">
                            <input
                                type="checkbox"
                                checked={draft.modules[module.value]}
                                onChange={(event) => setModule(module.value, event.target.checked)}
                            />
                            {module.label}
                        </label>
                    ))}
                </div>
                <span className="field__hint">
                    A module turned off loses its pages and its orchestrator tools. The pages follow on Save; the orchestrator picks the change up
                    at its next "New conversation".
                </span>
            </div>
            <div className="row" style={{ alignItems: 'flex-start' }}>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Jira site</span>
                    <input className="input mono" value={draft.jira.siteUrl} onChange={(event) => setJira({ siteUrl: event.target.value })} />
                </label>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Atlassian email (Keychain account)</span>
                    <input className="input" value={draft.jira.email} onChange={(event) => setJira({ email: event.target.value })} />
                </label>
            </div>
            <div className="row" style={{ alignItems: 'flex-start' }}>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Token type</span>
                    <select
                        className="select"
                        value={draft.jira.authMode}
                        onChange={(event) => setJira({ authMode: event.target.value as AppConfigDto['jira']['authMode'] })}
                    >
                        <option value="scoped">Scoped</option>
                        <option value="classic">Classic</option>
                    </select>
                </label>
                <label className="field" style={{ flex: 2 }}>
                    <span className="field__label">Cloud id (optional)</span>
                    <input className="input mono" value={draft.jira.cloudId ?? ''} onChange={(event) => setJira({ cloudId: event.target.value })} />
                </label>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Keychain service</span>
                    <input
                        className="input mono"
                        value={draft.jira.keychainService}
                        onChange={(event) => setJira({ keychainService: event.target.value })}
                    />
                </label>
            </div>
            <label className="field">
                <span className="field__label">Features root</span>
                <input
                    className="input mono"
                    value={draft.featuresRoot}
                    onChange={(event) => setDraft((current) => ({ ...current, featuresRoot: event.target.value }))}
                />
                <span className="field__hint">Folders here are offered when you create a feature.</span>
            </label>
            <div className="row" style={{ alignItems: 'flex-start' }}>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">"Done" statuses (regex)</span>
                    <input
                        className="input mono"
                        value={draft.statusPatterns.done}
                        onChange={(event) => setDraft((current) => ({ ...current, statusPatterns: { ...current.statusPatterns, done: event.target.value } }))}
                    />
                </label>
                <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">"In progress" statuses (regex)</span>
                    <input
                        className="input mono"
                        value={draft.statusPatterns.doing}
                        onChange={(event) => setDraft((current) => ({ ...current, statusPatterns: { ...current.statusPatterns, doing: event.target.value } }))}
                    />
                </label>
            </div>
            {ROLES.map((role) => (
                <div key={role.value} className="row" style={{ alignItems: 'flex-start' }}>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">{role.label} model</span>
                        <select
                            className="select"
                            value={draft.roles[role.value].model}
                            onChange={(event) => setRole(role.value, { model: event.target.value as AgentModel })}
                        >
                            {MODELS.map((model) => (
                                <option key={model.value} value={model.value}>
                                    {model.label}
                                </option>
                            ))}
                        </select>
                        <span className="field__hint">{role.hint}</span>
                    </label>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">{role.label} effort</span>
                        <select
                            className="select"
                            value={draft.roles[role.value].effort}
                            onChange={(event) => setRole(role.value, { effort: event.target.value as AgentEffort })}
                        >
                            {EFFORTS.map((effort) => (
                                <option key={effort.value} value={effort.value}>
                                    {effort.label}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            ))}
            <label className="row">
                <input
                    type="checkbox"
                    checked={draft.proactiveDispatcher}
                    onChange={(event) => setDraft((current) => ({ ...current, proactiveDispatcher: event.target.checked }))}
                />
                Proactive orchestrator: workers wake it up
            </label>
            <label className="field">
                <span className="field__label">Claude executable for agents (optional)</span>
                <input
                    className="input mono"
                    value={draft.claudeExecutable ?? ''}
                    placeholder="Agent SDK built-in"
                    onChange={(event) => setDraft((current) => ({ ...current, claudeExecutable: event.target.value || undefined }))}
                />
            </label>
            {save.isError && <div className="callout callout--error">{save.error.message}</div>}
            <div className="row">
                {save.isSuccess && <span className="small" style={{ color: 'var(--done)' }}>Saved.</span>}
                <span className="spacer" />
                <button type="submit" className="btn btn--primary" disabled={save.isPending}>
                    Save
                </button>
            </div>
        </form>
    );
};

const hookSnippet = (command: string) => `{
  "matcher": "Artifact",
  "hooks": [{ "type": "command", "command": ${JSON.stringify(command)} }]
}`;

export const SettingsPage = () => {
    const config = useConfig();
    const health = useHealth();

    return (
        <div className="page">
            <h1>Settings</h1>

            <QueryState query={health} label="Checking Jira, hooks and MCP registration">
                {(data) => (
                    <div className="stack">
                        <Check ok={data.jira.ok} title="Jira">
                            {data.jira.ok ? (
                                <span className="small muted">Connected as {data.jira.user}.</span>
                            ) : (
                                <span className="small" style={{ color: 'var(--danger)' }}>
                                    {data.jira.error}
                                </span>
                            )}
                        </Check>

                        <Check ok={data.featuresMcpRegistered} title="Features MCP server in Claude Code">
                            <span className="small muted">
                                AIDesk chats always get it. Register it once so terminal and desktop sessions understand "feature billing" too:
                            </span>
                            <CopyBlock text={data.featuresMcpCommand} />
                        </Check>

                        {config.data?.modules.artifacts && (
                            <Check ok={data.artifactHookInstalled} title="Artifact capture hook">
                                <span className="small muted">
                                    {data.artifactCount} artifacts captured
                                    {data.lastArtifactCapture ? `, last ${timeAgo(data.lastArtifactCapture)}` : ''}. The hook is a{' '}
                                    <code>PostToolUse</code> entry in <code>~/.claude/settings.json</code>:
                                </span>
                                <CopyBlock text={hookSnippet(data.hookCommand)} />
                            </Check>
                        )}

                        {config.data?.modules.artifacts && (
                            <Check ok={data.syncSkillInstalled} title="/hive-sync-artifacts skill">
                                <span className="small muted">Lets any Claude Code session refresh the full artifact list:</span>
                                <CopyBlock text={data.skillLinkCommand} />
                            </Check>
                        )}

                        <span className="small faint">Data folder: {data.dataDir}</span>
                    </div>
                )}
            </QueryState>

            <QueryState query={config}>{(data) => <ConfigForm config={data} />}</QueryState>
        </div>
    );
};
