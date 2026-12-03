import { ExternalLink, Link2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { ArtifactWithFeatures } from '../../shared/types.ts';
import { useArtifacts, useConfig, useFeatures, useHealth, useLinkArtifact } from '../api.ts';
import { QueryState } from '../components/QueryState.tsx';
import { timeAgo } from '../format.ts';

type Filter = 'all' | 'mine' | 'shared' | 'unlinked';

const FILTERS: { value: Filter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'mine', label: 'Mine' },
    { value: 'shared', label: 'Shared with me' },
    { value: 'unlinked', label: 'Not linked' },
];

const LinkSelect = ({ artifact }: { artifact: ArtifactWithFeatures }) => {
    const features = useFeatures();
    const link = useLinkArtifact();
    const options = features.data?.filter((feature) => !artifact.features.includes(feature.slug) && !feature.archived) ?? [];
    if (options.length === 0) {
        return null;
    }
    return (
        <select
            className="select"
            style={{ width: 150 }}
            value=""
            disabled={link.isPending}
            onChange={(event) => event.target.value && link.mutate({ slug: event.target.value, url: artifact.url, linked: true })}
        >
            <option value="">Link to…</option>
            {options.map((feature) => (
                <option key={feature.slug} value={feature.slug}>
                    {feature.name}
                </option>
            ))}
        </select>
    );
};

const ArtifactItem = ({ artifact }: { artifact: ArtifactWithFeatures }) => {
    const link = useLinkArtifact();
    // The feature page is gone while features is off: the names stay, as plain text.
    const featuresOn = useConfig().data?.modules.features;
    return (
        <div className="list__item">
            <a href={artifact.url} target="_blank" rel="noopener noreferrer" className="list__main" style={{ textDecoration: 'none' }}>
                <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <span className="ellipsis" style={{ fontWeight: 540 }}>
                        {artifact.title}
                    </span>
                    <ExternalLink size={13} className="faint" />
                </span>
                <span className="small faint ellipsis">
                    {artifact.description ?? artifact.url}
                </span>
            </a>
            {artifact.owner !== 'unknown' && <span className="badge">{artifact.owner}</span>}
            {artifact.updatedAt && <span className="small faint">{artifact.updatedAt}</span>}
            {artifact.features.map((slug) => (
                featuresOn ? (
                    <Link key={slug} to={`/features/${slug}?tab=artifacts`} className="badge badge--accent" style={{ textDecoration: 'none' }}>
                        {slug}
                    </Link>
                ) : (
                    <span key={slug} className="badge badge--accent">
                        {slug}
                    </span>
                )
            ))}
            {featuresOn &&
                artifact.suggestedFeatures.map((slug) => (
                    <button
                        key={slug}
                        type="button"
                        className="btn btn--small"
                        title={`Title matches the feature "${slug}"`}
                        onClick={() => link.mutate({ slug, url: artifact.url, linked: true })}
                    >
                        <Link2 size={12} /> {slug}?
                        </button>
            ))}
            {featuresOn && <LinkSelect artifact={artifact} />}
        </div>
    );
};

export const ArtifactsPage = () => {
    const artifacts = useArtifacts();
    const health = useHealth();
    const [filter, setFilter] = useState<Filter>('all');
    const [search, setSearch] = useState('');

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>Artifacts</h1>
                    <span className="muted">Your claude.ai artifacts, captured from Claude Code and linked to features.</span>
                </div>
                <button type="button" className="btn" onClick={() => void artifacts.refetch()}>
                    <RefreshCw size={14} /> Reload
                </button>
            </div>

            <div className="callout small">
                {health.data?.artifactHookInstalled ? (
                    <>
                        Capture hook active
                        {health.data.lastArtifactCapture && <> · last capture {timeAgo(health.data.lastArtifactCapture)}</>}. Every artifact you
                        publish in Claude Code lands here. To refresh the full list, run <code>/hive-sync-artifacts</code> in any Claude Code
                        session.
                    </>
                ) : (
                    <>
                        The capture hook is not installed yet, so only artifacts linked by hand show up. See{' '}
                        <Link to="/settings">Settings</Link>.
                    </>
                )}
            </div>

            <div className="row">
                {FILTERS.map((option) => (
                    <button
                        key={option.value}
                        type="button"
                        className={`btn btn--small${filter === option.value ? ' btn--primary' : ''}`}
                        onClick={() => setFilter(option.value)}
                    >
                        {option.label}
                    </button>
                ))}
                <span className="spacer" />
                <input
                    className="input"
                    style={{ maxWidth: 280 }}
                    placeholder="Search titles"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                />
            </div>

            <QueryState query={artifacts} label="Loading artifacts">
                {(data) => {
                    const needle = search.trim().toLowerCase();
                    const shown = data.filter(
                        (artifact) =>
                            (filter === 'all' ||
                                (filter === 'unlinked' ? artifact.features.length === 0 : artifact.owner === filter)) &&
                            (!needle || artifact.title.toLowerCase().includes(needle)),
                    );
                    return shown.length === 0 ? (
                        <div className="empty">No artifact here yet.</div>
                    ) : (
                        <div className="list">
                            {shown.map((artifact) => (
                                <ArtifactItem key={artifact.url} artifact={artifact} />
                            ))}
                        </div>
                    );
                }}
            </QueryState>
        </div>
    );
};
