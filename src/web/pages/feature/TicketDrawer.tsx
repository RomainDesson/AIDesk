import { ExternalLink, FileText } from 'lucide-react';

import type { FeatureTicket } from '../../../shared/types.ts';
import { useTicket } from '../../api.ts';
import { Markdown } from '../../components/Markdown.tsx';
import { Drawer } from '../../components/Overlay.tsx';
import { QueryState } from '../../components/QueryState.tsx';
import { StatusBadge } from '../../components/Status.tsx';
import { formatDate } from '../../format.ts';

type TicketDrawerProps = {
    ticket: FeatureTicket;
    onClose: () => void;
    onOpenDoc: (path: string) => void;
    onOpenTicket: (key: string) => void;
};

const Fact = ({ label, value }: { label: string; value: string | undefined }) =>
    value ? (
        <div className="stack" style={{ gap: 2 }}>
            <span className="small faint">{label}</span>
            <span>{value}</span>
        </div>
    ) : null;

export const TicketDrawer = ({ ticket, onClose, onOpenDoc, onOpenTicket }: TicketDrawerProps) => {
    const detail = useTicket(ticket.key);

    return (
        <Drawer
            title={ticket.summary}
            subtitle={
                <div className="row">
                    <span className="key">{ticket.key}</span>
                    <span className="badge">{ticket.type}</span>
                    <StatusBadge status={ticket.status} group={ticket.statusGroup} />
                    {ticket.origin !== 'epic' && <span className="badge">via {ticket.origin === 'doc' ? 'local doc' : 'extra'}</span>}
                </div>
            }
            actions={
                <a className="btn btn--small" href={ticket.url} target="_blank" rel="noopener noreferrer">
                    Jira <ExternalLink size={13} />
                </a>
            }
            onClose={onClose}
        >
            {ticket.docs.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                    <h3>Local docs</h3>
                    <div className="row">
                        {ticket.docs.map((path) => (
                            <button key={path} type="button" className="btn btn--small" onClick={() => onOpenDoc(path)}>
                                <FileText size={13} /> {path}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            <QueryState query={detail} label="Loading ticket">
                {(data) => (
                    <>
                        <div className="row" style={{ gap: 24, alignItems: 'flex-start' }}>
                            <Fact label="Assignee" value={data.assignee ?? 'Unassigned'} />
                            <Fact label="Reporter" value={data.reporter} />
                            <Fact label="Priority" value={data.priority} />
                            <Fact label="Parent" value={data.parentKey} />
                            <Fact label="Created" value={formatDate(data.created)} />
                            <Fact label="Updated" value={formatDate(data.updated)} />
                        </div>
                        {(data.labels.length > 0 || data.fixVersions.length > 0 || data.components.length > 0) && (
                            <div className="row">
                                {data.fixVersions.map((version) => (
                                    <span key={version} className="badge badge--accent">
                                        {version}
                                    </span>
                                ))}
                                {data.components.map((component) => (
                                    <span key={component} className="badge">
                                        {component}
                                    </span>
                                ))}
                                {data.labels.map((label) => (
                                    <span key={label} className="badge">
                                        #{label}
                                    </span>
                                ))}
                            </div>
                        )}

                        <div className="stack" style={{ gap: 6 }}>
                            <h3>Description</h3>
                            {data.description ? (
                                <div className="card">
                                    <Markdown>{data.description}</Markdown>
                                </div>
                            ) : (
                                <span className="faint">No description.</span>
                            )}
                        </div>

                        {[...data.subtasks, ...data.links].length > 0 && (
                            <div className="stack" style={{ gap: 6 }}>
                                <h3>Linked issues</h3>
                                <div className="list">
                                    {[...data.subtasks, ...data.links].map((link) => (
                                        <button
                                            key={`${link.relation}-${link.key}`}
                                            type="button"
                                            className="list__item"
                                            style={{ border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer' }}
                                            onClick={() => onOpenTicket(link.key)}
                                        >
                                            <span className="small faint" style={{ width: 110 }}>
                                                {link.relation}
                                            </span>
                                            <span className="key">{link.key}</span>
                                            <span className="list__main ellipsis">{link.summary}</span>
                                            {link.status && <span className="badge">{link.status}</span>}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {data.comments.length > 0 && (
                            <div className="stack" style={{ gap: 6 }}>
                                <h3>Recent comments</h3>
                                {data.comments.map((comment, index) => (
                                    <div key={index} className="card" style={{ gap: 4 }}>
                                        <span className="small muted">
                                            <strong>{comment.author}</strong> · {formatDate(comment.created)}
                                        </span>
                                        <Markdown>{comment.body}</Markdown>
                                    </div>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </QueryState>
        </Drawer>
    );
};
