import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Layers, Plus, RefreshCw, Send } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import type { LocalTicketStatus, MyTicket, MyTicketsDto, ProjectDto } from '../../shared/types.ts';
import { api, keys, useConfig, useCreateLocalTicket, useLocalTickets, useMyTickets, useProjects, useSetLocalTicketStatus } from '../api.ts';
import { Dialog } from '../components/Overlay.tsx';
import { QueryState } from '../components/QueryState.tsx';
import { StatusBadge } from '../components/Status.tsx';
import { timeAgo } from '../format.ts';

const matches = (ticket: MyTicket, needle: string) =>
    !needle ||
    [ticket.key, ticket.summary, ticket.parentKey, ticket.parentSummary, ticket.status, ...ticket.features].some((value) =>
        (value ?? '').toLowerCase().includes(needle),
    );

const TicketRow = ({ ticket }: { ticket: MyTicket }) => {
    const navigate = useNavigate();
    // The feature page is gone while features is off: the names stay, as plain text.
    const featuresOn = useConfig().data?.modules.features;
    const askDispatcher = () => navigate(`/?prefill=${encodeURIComponent(`Work on ${ticket.key}: `)}`);

    return (
        <tr>
            <td>
                <a className="key" href={ticket.url} target="_blank" rel="noopener noreferrer">
                    {ticket.key}
                </a>
            </td>
            <td>
                <div>{ticket.summary}</div>
                {ticket.parentKey && (
                    <div className="small faint ellipsis" style={{ maxWidth: 420 }} title={ticket.parentSummary}>
                        ↳ {ticket.parentKey}
                        {ticket.parentSummary ? ` · ${ticket.parentSummary}` : ''}
                    </div>
                )}
            </td>
            <td className="small muted" style={{ whiteSpace: 'nowrap' }}>
                {ticket.type}
            </td>
            <td>
                <StatusBadge status={ticket.status} group={ticket.statusGroup} />
            </td>
            <td className="small muted" style={{ whiteSpace: 'nowrap' }}>
                {ticket.priority ?? '—'}
            </td>
            <td>
                <div className="row" style={{ gap: 4 }}>
                    {ticket.features.map((slug) => (
                        featuresOn ? (
                            <Link key={slug} to={`/features/${slug}?tab=tickets`} className="badge badge--accent" style={{ textDecoration: 'none' }}>
                                <Layers size={11} /> {slug}
                            </Link>
                        ) : (
                            <span key={slug} className="badge badge--accent">
                                <Layers size={11} /> {slug}
                            </span>
                        )
                    ))}
                </div>
            </td>
            <td className="small faint" style={{ whiteSpace: 'nowrap' }}>
                {timeAgo(ticket.updated)}
            </td>
            <td>
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    <button type="button" className="icon-btn" onClick={askDispatcher} title="Ask orchestrator" aria-label="Ask orchestrator">
                        <Send size={14} />
                    </button>
                    <a className="icon-btn" href={ticket.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${ticket.key} in Jira`}>
                        <ExternalLink size={14} />
                    </a>
                </div>
            </td>
        </tr>
    );
};

const TicketGroup = ({ title, tickets }: { title: string; tickets: MyTicket[] }) =>
    tickets.length === 0 ? null : (
        <section className="section" aria-label={title}>
            <h2 className="row">
                {title} <span className="count">{tickets.length}</span>
            </h2>
            <table className="table">
                <thead>
                    <tr>
                        <th>Key</th>
                        <th className="table__main">Summary</th>
                        <th>Type</th>
                        <th>Status</th>
                        <th>Priority</th>
                        <th>Feature</th>
                        <th>Updated</th>
                        <th />
                    </tr>
                </thead>
                <tbody>
                    {tickets.map((ticket) => (
                        <TicketRow key={ticket.key} ticket={ticket} />
                    ))}
                </tbody>
            </table>
        </section>
    );

const LOCAL_STATUSES: { value: LocalTicketStatus; label: string }[] = [
    { value: 'todo', label: 'To do' },
    { value: 'doing', label: 'In progress' },
    { value: 'done', label: 'Done' },
];

const NewLocalTicketForm = ({ slug, onClose }: { slug: string; onClose: () => void }) => {
    const create = useCreateLocalTicket(slug);
    const [title, setTitle] = useState('');
    const [body, setBody] = useState('');

    const submit = (event: FormEvent) => {
        event.preventDefault();
        create.mutate(
            { title: title.trim(), body },
            {
                onSuccess: onClose,
            },
        );
    };

    return (
        <form className="stack" onSubmit={submit} aria-label={`New ticket in ${slug}`}>
            <label className="field">
                <span className="field__label">Title</span>
                <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} required />
            </label>
            <label className="field">
                <span className="field__label">Body</span>
                <textarea className="textarea" rows={4} value={body} onChange={(event) => setBody(event.target.value)} />
            </label>
            {create.isError && <div className="callout callout--error">{create.error.message}</div>}
            <div className="row">
                <button type="submit" className="btn btn--primary" disabled={create.isPending || !title.trim()}>
                    <Plus size={14} /> Create
                </button>
                <button type="button" className="btn" onClick={onClose}>
                    Cancel
                </button>
            </div>
        </form>
    );
};

const LocalProjectSection = ({ project }: { project: ProjectDto }) => {
    const tickets = useLocalTickets(project.slug);
    const setStatus = useSetLocalTicketStatus(project.slug);
    const [creating, setCreating] = useState(false);
    const navigate = useNavigate();
    const askOrchestrator = (key: string) =>
        navigate(`/?project=${encodeURIComponent(project.slug)}&prefill=${encodeURIComponent(`Start ${key}`)}`);

    return (
        <section className="section" aria-label={project.name}>
            <h2 className="row">
                {project.name} <span className="count">{tickets.data?.length ?? 0}</span>
                <span className="spacer" />
                <button type="button" className="btn btn--small" onClick={() => setCreating(true)}>
                    <Plus size={13} /> New ticket
                </button>
            </h2>
            <QueryState query={tickets} label={`Reading the tickets of ${project.name}`}>
                {(data) =>
                    data.length === 0 ? (
                        <div className="empty">No ticket yet.</div>
                    ) : (
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>Key</th>
                                    <th className="table__main">Title</th>
                                    <th>Status</th>
                                    <th>Created</th>
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {data.map((ticket) => (
                                    <tr key={ticket.key}>
                                        <td className="key">{ticket.key}</td>
                                        <td>
                                            <div>{ticket.title}</div>
                                            {ticket.body && <div className="small faint ellipsis" style={{ maxWidth: 420 }}>{ticket.body}</div>}
                                        </td>
                                        <td>
                                            <select
                                                className="select"
                                                style={{ width: 'auto' }}
                                                aria-label={`Status of ${ticket.key}`}
                                                value={ticket.status}
                                                disabled={setStatus.isPending}
                                                onChange={(event) => setStatus.mutate({ key: ticket.key, status: event.target.value as LocalTicketStatus })}
                                            >
                                                {LOCAL_STATUSES.map(({ value, label }) => (
                                                    <option key={value} value={value}>
                                                        {label}
                                                    </option>
                                                ))}
                                            </select>
                                        </td>
                                        <td className="small faint" style={{ whiteSpace: 'nowrap' }}>
                                            {ticket.created}
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className="icon-btn"
                                                onClick={() => askOrchestrator(ticket.key)}
                                                title="Ask orchestrator"
                                                aria-label={`Ask orchestrator to start ${ticket.key}`}
                                            >
                                                <Send size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )
                }
            </QueryState>
            {setStatus.isError && <div className="callout callout--error">{setStatus.error.message}</div>}
            {creating && (
                <Dialog title={`New ticket in ${project.name}`} onClose={() => setCreating(false)}>
                    <NewLocalTicketForm slug={project.slug} onClose={() => setCreating(false)} />
                </Dialog>
            )}
        </section>
    );
};

/** Open Jira tickets assigned to you, all projects, with the AIDesk feature each one belongs to. */
const JiraSection = () => {
    const myTickets = useMyTickets();
    const queryClient = useQueryClient();
    const [search, setSearch] = useState('');
    const [refreshing, setRefreshing] = useState(false);

    const refresh = async () => {
        setRefreshing(true);
        try {
            queryClient.setQueryData(keys.myTickets, await api.get<MyTicketsDto>('/my-tickets?refresh=1'));
        } finally {
            setRefreshing(false);
        }
    };

    const needle = search.trim().toLowerCase();
    const groups = useMemo(() => {
        const shown = (myTickets.data?.tickets ?? []).filter((ticket) => matches(ticket, needle));
        return {
            doing: shown.filter((ticket) => ticket.statusGroup === 'doing'),
            todo: shown.filter((ticket) => ticket.statusGroup !== 'doing'),
        };
    }, [myTickets.data, needle]);

    return (
        <section className="section" aria-label="Jira">
            <div className="page-header">
                <div className="page-header__title">
                    <h2>Jira</h2>
                    <span className="muted">Open Jira tickets assigned to you, all projects.</span>
                </div>
                <div className="row">
                    {myTickets.data && (
                        <span className="small faint">
                            updated {new Date(myTickets.data.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                    )}
                    <button type="button" className="btn" onClick={refresh} disabled={refreshing}>
                        <RefreshCw size={14} className={refreshing ? 'spin' : undefined} /> Refresh
                    </button>
                </div>
            </div>

            <input
                className="input"
                style={{ maxWidth: 360 }}
                placeholder="Filter by key, summary, parent, feature…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
            />

            <QueryState query={myTickets} label="Reading your tickets from Jira">
                {(data) => {
                    if (data.jiraError) {
                        return <div className="callout callout--error">Jira: {data.jiraError}</div>;
                    }
                    if (data.tickets.length === 0) {
                        return <div className="empty">Nothing open is assigned to you.</div>;
                    }
                    if (groups.doing.length + groups.todo.length === 0) {
                        return <div className="empty">No ticket matches.</div>;
                    }
                    return (
                        <>
                            <TicketGroup title="In progress" tickets={groups.doing} />
                            <TicketGroup title="To do" tickets={groups.todo} />
                        </>
                    );
                }}
            </QueryState>
        </section>
    );
};

/** Your tickets: the Jira ones while the module is on, then the local tickets of each `local` project. */
export const MyTicketsPage = () => {
    const config = useConfig();
    const projects = useProjects();
    const jiraOn = config.data?.modules.jira ?? false;
    const localProjects = (projects.data ?? []).filter((project) => project.tickets === 'local');

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>My tickets</h1>
                </div>
            </div>

            {jiraOn && <JiraSection />}
            {localProjects.map((project) => (
                <LocalProjectSection key={project.slug} project={project} />
            ))}
            {config.data && projects.data && !jiraOn && localProjects.length === 0 && (
                <div className="empty">
                    No tickets here yet. Add a project with local tickets on the <Link to="/projects">Projects</Link> page.
                </div>
            )}
        </div>
    );
};
