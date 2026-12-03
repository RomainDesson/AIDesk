import { CornerDownRight, FileText, History } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { FeatureTicket } from '../../../shared/types.ts';
import { StatusBadge } from '../../components/Status.tsx';

type Filter = 'open' | 'all' | 'done' | 'doc';

const FILTERS: { value: Filter; label: string }[] = [
    { value: 'open', label: 'Open' },
    { value: 'all', label: 'All' },
    { value: 'done', label: 'Done' },
    { value: 'doc', label: 'Has local doc' },
];

type Row = { ticket: FeatureTicket; depth: 0 | 1 };

/** Stories first, each followed by its sub-tasks; tickets whose parent is not in the list stay top-level. */
export const nestTickets = (tickets: FeatureTicket[]): Row[] => {
    const keys = new Set(tickets.map((ticket) => ticket.key));
    const childrenOf = new Map<string, FeatureTicket[]>();
    tickets.forEach((ticket) => {
        if (ticket.parentKey && keys.has(ticket.parentKey)) {
            childrenOf.set(ticket.parentKey, [...(childrenOf.get(ticket.parentKey) ?? []), ticket]);
        }
    });
    return tickets
        .filter((ticket) => !ticket.parentKey || !keys.has(ticket.parentKey))
        .flatMap((ticket) => [
            { ticket, depth: 0 as const },
            ...(childrenOf.get(ticket.key) ?? []).map((child) => ({ ticket: child, depth: 1 as const })),
        ]);
};

const matches = (ticket: FeatureTicket, filter: Filter, search: string) => {
    if (filter === 'open' && ticket.statusGroup === 'done') {
        return false;
    }
    if (filter === 'done' && ticket.statusGroup !== 'done') {
        return false;
    }
    if (filter === 'doc' && ticket.docs.length === 0) {
        return false;
    }
    const needle = search.trim().toLowerCase();
    return (
        !needle ||
        ticket.key.toLowerCase().includes(needle) ||
        ticket.summary.toLowerCase().includes(needle) ||
        (ticket.assignee ?? '').toLowerCase().includes(needle)
    );
};

type TicketsTabProps = { tickets: FeatureTicket[]; onSelect: (ticket: FeatureTicket) => void; selectedKey?: string | undefined };

export const TicketsTab = ({ tickets, onSelect, selectedKey }: TicketsTabProps) => {
    const openCount = tickets.filter((ticket) => ticket.statusGroup !== 'done').length;
    const [filter, setFilter] = useState<Filter>(openCount > 0 ? 'open' : 'all');
    const [search, setSearch] = useState('');

    // A sub-task that matches keeps its parent row visible, for context.
    const rows = useMemo(() => {
        const visible = new Set(tickets.filter((ticket) => matches(ticket, filter, search)).map((ticket) => ticket.key));
        const withParents = new Set(visible);
        tickets.forEach((ticket) => {
            if (visible.has(ticket.key) && ticket.parentKey) {
                withParents.add(ticket.parentKey);
            }
        });
        return nestTickets(tickets.filter((ticket) => withParents.has(ticket.key))).map((row) => ({
            ...row,
            dimmed: !visible.has(row.ticket.key),
        }));
    }, [tickets, filter, search]);

    return (
        <div className="stack">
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
                    style={{ maxWidth: 260 }}
                    placeholder="Filter by key, summary, assignee"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                />
            </div>

            {rows.length === 0 ? (
                <div className="empty">No ticket matches.</div>
            ) : (
                <table className="table">
                    <thead>
                        <tr>
                            <th>Key</th>
                            <th>Summary</th>
                            <th>Type</th>
                            <th>Status</th>
                            <th>Assignee</th>
                            <th title="Local docs and linked sessions" />
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ ticket, depth, dimmed }) => (
                            <tr
                                key={ticket.key}
                                className={`clickable${ticket.key === selectedKey ? ' selected' : ''}`}
                                style={dimmed ? { opacity: 0.55 } : undefined}
                                onClick={() => onSelect(ticket)}
                            >
                                <td>
                                    <span className="row" style={{ gap: 4, flexWrap: 'nowrap', paddingLeft: depth * 16 }}>
                                        {depth === 1 && <CornerDownRight size={12} className="faint" />}
                                        <span className="key">{ticket.key}</span>
                                    </span>
                                </td>
                                <td>
                                    {ticket.summary}
                                    {ticket.origin !== 'epic' && (
                                        <span className="badge" style={{ marginLeft: 6 }}>
                                            via {ticket.origin === 'doc' ? 'doc' : 'extra'}
                                        </span>
                                    )}
                                </td>
                                <td className="small muted">{ticket.type}</td>
                                <td>
                                    <StatusBadge status={ticket.status} group={ticket.statusGroup} />
                                </td>
                                <td className="small muted">{ticket.assignee ?? '—'}</td>
                                <td>
                                    <span className="row small faint" style={{ flexWrap: 'nowrap' }}>
                                        {ticket.docs.length > 0 && (
                                            <span className="row" style={{ gap: 2 }} title={ticket.docs.join('\n')}>
                                                <FileText size={13} /> {ticket.docs.length}
                                            </span>
                                        )}
                                        {ticket.sessionCount > 0 && (
                                            <span className="row" style={{ gap: 2 }} title="Claude Code sessions">
                                                <History size={13} /> {ticket.sessionCount}
                                            </span>
                                        )}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
};
