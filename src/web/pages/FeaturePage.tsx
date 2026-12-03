import { ArrowLeft, ExternalLink, Pencil, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';

import type { FeatureDetail, FeatureTicket } from '../../shared/types.ts';
import { api, keys, useDeleteFeature, useFeature, usePinSession } from '../api.ts';
import { FeatureForm } from '../components/FeatureForm.tsx';
import { Markdown } from '../components/Markdown.tsx';
import { QueryState } from '../components/QueryState.tsx';
import { SessionRow } from '../components/SessionRow.tsx';
import { ProgressBar, ProgressLegend, StatusBadge } from '../components/Status.tsx';
import { ArtifactsTab } from './feature/ArtifactsTab.tsx';
import { DocsTab } from './feature/DocsTab.tsx';
import { TicketDrawer } from './feature/TicketDrawer.tsx';
import { TicketsTab } from './feature/TicketsTab.tsx';

type Tab = 'overview' | 'tickets' | 'docs' | 'sessions' | 'artifacts';

const TABS: { value: Tab; label: string; count?: (detail: FeatureDetail) => number }[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'tickets', label: 'Tickets', count: (detail) => detail.tickets.length },
    { value: 'docs', label: 'Docs', count: (detail) => detail.docs.length },
    { value: 'sessions', label: 'Sessions', count: (detail) => detail.sessions.length },
    { value: 'artifacts', label: 'Artifacts', count: (detail) => detail.artifacts.length },
];

const Overview = ({
    detail,
    onSelectTicket,
    onTab,
}: {
    detail: FeatureDetail;
    onSelectTicket: (ticket: FeatureTicket) => void;
    onTab: (tab: Tab) => void;
}) => {
    const active = detail.tickets.filter((ticket) => ticket.statusGroup !== 'done');
    return (
        <div className="split" style={{ gridTemplateColumns: 'minmax(0, 1fr) 340px' }}>
            <div className="card">
                {detail.context ? (
                    <>
                        <span className="small faint mono">{detail.context.path}</span>
                        <Markdown>{detail.context.content}</Markdown>
                    </>
                ) : detail.epic?.description ? (
                    <>
                        <span className="small faint">Epic description</span>
                        <Markdown>{detail.epic.description}</Markdown>
                    </>
                ) : (
                    <span className="faint">No CONTEXT.md in the docs folder and no epic description.</span>
                )}
            </div>

            <div className="stack" style={{ gap: 18 }}>
                <div className="section">
                    <div className="section__header">
                        <h3>Open tickets</h3>
                        <button type="button" className="btn btn--ghost btn--small" onClick={() => onTab('tickets')}>
                            All →
                        </button>
                    </div>
                    {active.length === 0 ? (
                        <span className="small faint">Nothing open. 🎉</span>
                    ) : (
                        <div className="list">
                            {active.slice(0, 10).map((ticket) => (
                                <button
                                    key={ticket.key}
                                    type="button"
                                    className="list__item"
                                    style={{ border: 'none', borderBottom: '1px solid var(--border)', background: 'none', textAlign: 'left', cursor: 'pointer' }}
                                    onClick={() => onSelectTicket(ticket)}
                                >
                                    <div className="list__main">
                                        <span className="row" style={{ gap: 6 }}>
                                            <span className="key">{ticket.key}</span>
                                            <StatusBadge status={ticket.status} group={ticket.statusGroup} />
                                        </span>
                                        <span className="small ellipsis">{ticket.summary}</span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <div className="section">
                    <div className="section__header">
                        <h3>Recent sessions</h3>
                        <button type="button" className="btn btn--ghost btn--small" onClick={() => onTab('sessions')}>
                            All →
                        </button>
                    </div>
                    {detail.sessions.length === 0 ? (
                        <span className="small faint">No session linked yet.</span>
                    ) : (
                        <div className="list">
                            {detail.sessions.slice(0, 5).map((session) => (
                                <SessionRow key={session.id} session={session} currentFeature={detail.feature.slug} />
                            ))}
                        </div>
                    )}
                </div>

                <div className="section">
                    <div className="section__header">
                        <h3>Artifacts</h3>
                        <button type="button" className="btn btn--ghost btn--small" onClick={() => onTab('artifacts')}>
                            All →
                        </button>
                    </div>
                    {detail.artifacts.length === 0 ? (
                        <span className="small faint">
                            None linked{detail.artifactSuggestions.length > 0 ? ` · ${detail.artifactSuggestions.length} suggested` : ''}.
                        </span>
                    ) : (
                        <div className="list">
                            {detail.artifacts.slice(0, 6).map((artifact) => (
                                <a key={artifact.url} href={artifact.url} target="_blank" rel="noopener noreferrer" className="list__item">
                                    <span className="list__main ellipsis small">{artifact.title}</span>
                                    <ExternalLink size={13} className="faint" />
                                </a>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export const FeaturePage = () => {
    const { slug = '' } = useParams();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const feature = useFeature(slug);
    const [params, setParams] = useSearchParams();
    const [editing, setEditing] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [selectedTicket, setSelectedTicket] = useState<FeatureTicket | undefined>();
    const deleteFeature = useDeleteFeature();
    const pin = usePinSession();

    const tab = (params.get('tab') as Tab | null) ?? 'overview';
    const selectedDoc = params.get('doc') ?? undefined;
    const setTab = (next: Tab, extra: Record<string, string> = {}) => setParams({ tab: next, ...extra }, { replace: true });

    const refresh = async () => {
        setRefreshing(true);
        try {
            const fresh = await api.get<FeatureDetail>(`/features/${encodeURIComponent(slug)}?refresh=1`);
            queryClient.setQueryData(keys.feature(slug), fresh);
            await queryClient.invalidateQueries({ queryKey: keys.features });
        } finally {
            setRefreshing(false);
        }
    };

    const openTicketByKey = (detail: FeatureDetail, key: string) => {
        const ticket = detail.tickets.find((item) => item.key === key);
        if (ticket) {
            setSelectedTicket(ticket);
        } else {
            // Not part of the feature: open it in Jira, on the same site as the feature's tickets.
            const site = (detail.epic?.url ?? detail.tickets[0]?.url)?.replace(/\/browse\/.*/, '');
            if (site) {
                window.open(`${site}/browse/${encodeURIComponent(key)}`, '_blank', 'noopener');
            }
        }
    };

    return (
        <div className="page">
            <Link to="/features" className="row small muted" style={{ textDecoration: 'none' }}>
                <ArrowLeft size={14} /> Features
            </Link>
            <QueryState query={feature} label="Loading feature, Jira and docs">
                {(detail) => (
                    <>
                        <div className="page-header">
                            <div className="page-header__title">
                                <h1>{detail.feature.name}</h1>
                                <div className="row small">
                                    {detail.epic ? (
                                        <>
                                            <a className="key" href={detail.epic.url} target="_blank" rel="noopener noreferrer">
                                                {detail.epic.key}
                                            </a>
                                            <span className="muted">{detail.epic.summary}</span>
                                            <StatusBadge status={detail.epic.status} group={detail.epic.statusGroup} />
                                        </>
                                    ) : (
                                        <span className="faint">{detail.feature.epic ? `${detail.feature.epic} (not loaded)` : 'No epic'}</span>
                                    )}
                                    {detail.feature.aliases.map((alias) => (
                                        <span key={alias} className="badge">
                                            {alias}
                                        </span>
                                    ))}
                                </div>
                                {detail.feature.folder && <span className="small faint mono">{detail.feature.folder}</span>}
                            </div>
                            <div className="row">
                                <button type="button" className="btn" onClick={refresh} disabled={refreshing} title="Bypass the Jira cache">
                                    <RefreshCw size={14} className={refreshing ? 'spin' : undefined} /> Refresh
                                </button>
                                <button type="button" className="btn" onClick={() => setEditing(true)}>
                                    <Pencil size={14} /> Edit
                                </button>
                                <button
                                    type="button"
                                    className="btn btn--primary"
                                    onClick={() =>
                                        navigate(`/?prefill=${encodeURIComponent(`About feature ${detail.feature.name} (${slug}): `)}`)
                                    }
                                >
                                    <Send size={14} /> Ask the orchestrator
                                </button>
                            </div>
                        </div>

                        {detail.jiraError && <div className="callout callout--error">Jira: {detail.jiraError}</div>}
                        {detail.folderError && <div className="callout callout--warning">Docs folder: {detail.folderError}</div>}

                        {detail.progress.total > 0 && (
                            <div className="card" style={{ gap: 8 }}>
                                <ProgressBar progress={detail.progress} />
                                <div className="row">
                                    <ProgressLegend progress={detail.progress} />
                                    <span className="spacer" />
                                    <span className="small faint">
                                        {detail.progress.total} tickets · {detail.docs.length} docs · {detail.sessions.length} sessions ·{' '}
                                        {detail.artifacts.length} artifacts
                                    </span>
                                </div>
                            </div>
                        )}

                        <div className="tabs" role="tablist">
                            {TABS.map((item) => (
                                <button
                                    key={item.value}
                                    type="button"
                                    role="tab"
                                    className="tab"
                                    aria-selected={tab === item.value}
                                    onClick={() => setTab(item.value)}
                                >
                                    {item.label}
                                    {item.count && <span className="count">{item.count(detail)}</span>}
                                </button>
                            ))}
                        </div>

                        {tab === 'overview' && <Overview detail={detail} onSelectTicket={setSelectedTicket} onTab={setTab} />}
                        {tab === 'tickets' && (
                            <TicketsTab tickets={detail.tickets} onSelect={setSelectedTicket} selectedKey={selectedTicket?.key} />
                        )}
                        {tab === 'docs' && (
                            <DocsTab
                                slug={slug}
                                docs={detail.docs}
                                selected={selectedDoc}
                                onSelect={(path) => setTab('docs', { doc: path })}
                                onOpenTicket={(key) => openTicketByKey(detail, key)}
                            />
                        )}
                        {tab === 'sessions' &&
                            (detail.sessions.length === 0 ? (
                                <div className="empty">
                                    No session yet. Sessions link automatically when their git branch or first prompt names one of this
                                    feature's tickets. You can also pin one from its page.
                                </div>
                            ) : (
                                <div className="list">
                                    {detail.sessions.map((session) => (
                                        <SessionRow
                                            key={session.id}
                                            session={session}
                                            currentFeature={slug}
                                            actions={
                                                session.features.some((link) => link.slug === slug && link.reason === 'pinned') && (
                                                    <button
                                                        type="button"
                                                        className="btn btn--small btn--ghost"
                                                        onClick={() => pin.mutate({ slug, sessionId: session.id, pinned: false })}
                                                    >
                                                        Unpin
                                                    </button>
                                                )
                                            }
                                        />
                                    ))}
                                </div>
                            ))}
                        {tab === 'artifacts' && (
                            <ArtifactsTab slug={slug} artifacts={detail.artifacts} suggestions={detail.artifactSuggestions} />
                        )}

                        <div className="row" style={{ marginTop: 24 }}>
                            <span className="spacer" />
                            <button
                                type="button"
                                className="btn btn--small btn--ghost btn--danger"
                                onClick={() => {
                                    if (window.confirm(`Remove "${detail.feature.name}" from AIDesk? Its docs folder and Jira are not touched.`)) {
                                        deleteFeature.mutate(slug, { onSuccess: () => navigate('/features') });
                                    }
                                }}
                            >
                                <Trash2 size={13} /> Remove feature
                            </button>
                        </div>

                        {selectedTicket && (
                            <TicketDrawer
                                ticket={selectedTicket}
                                onClose={() => setSelectedTicket(undefined)}
                                onOpenDoc={(path) => {
                                    setSelectedTicket(undefined);
                                    setTab('docs', { doc: path });
                                }}
                                onOpenTicket={(key) => openTicketByKey(detail, key)}
                            />
                        )}
                        {editing && <FeatureForm feature={detail.feature} onClose={() => setEditing(false)} />}
                    </>
                )}
            </QueryState>
        </div>
    );
};
