import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import type { SessionSummary } from '../../shared/types.ts';
import { api, keys, useFeatures, useSessions } from '../api.ts';
import { QueryState } from '../components/QueryState.tsx';
import { SessionRow } from '../components/SessionRow.tsx';
import { shortPath } from '../format.ts';

const ALL = '__all__';
const UNLINKED = '__unlinked__';

const matchesSearch = (session: SessionSummary, needle: string) =>
    !needle ||
    [session.title, session.firstPrompt, session.gitBranch, session.cwd, ...session.ticketKeys].some((value) =>
        (value ?? '').toLowerCase().includes(needle),
    );

export const SessionsPage = () => {
    const sessions = useSessions();
    const features = useFeatures();
    const queryClient = useQueryClient();
    const [search, setSearch] = useState('');
    const [feature, setFeature] = useState(ALL);
    const [project, setProject] = useState(ALL);
    const [refreshing, setRefreshing] = useState(false);

    const projects = useMemo(
        () => [...new Set((sessions.data ?? []).map((session) => session.cwd).filter((cwd): cwd is string => Boolean(cwd)))].sort(),
        [sessions.data],
    );

    const refresh = async () => {
        setRefreshing(true);
        try {
            queryClient.setQueryData(keys.sessions, await api.get<SessionSummary[]>('/sessions?refresh=1'));
        } finally {
            setRefreshing(false);
        }
    };

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>Sessions</h1>
                    <span className="muted">Every Claude Code session on this machine (terminal, desktop and AIDesk chats).</span>
                </div>
                <button type="button" className="btn" onClick={refresh} disabled={refreshing}>
                    <RefreshCw size={14} className={refreshing ? 'spin' : undefined} /> Refresh
                </button>
            </div>

            <div className="row">
                <input
                    className="input"
                    style={{ flex: 2, minWidth: 220 }}
                    placeholder="Search title, prompt, branch, ticket…"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                />
                <select className="select" style={{ flex: 1, minWidth: 160 }} value={feature} onChange={(event) => setFeature(event.target.value)}>
                    <option value={ALL}>All features</option>
                    <option value={UNLINKED}>Not linked to a feature</option>
                    {features.data?.map((item) => (
                        <option key={item.slug} value={item.slug}>
                            {item.name}
                        </option>
                    ))}
                </select>
                <select className="select" style={{ flex: 1, minWidth: 160 }} value={project} onChange={(event) => setProject(event.target.value)}>
                    <option value={ALL}>All folders</option>
                    {projects.map((cwd) => (
                        <option key={cwd} value={cwd}>
                            {shortPath(cwd)}
                        </option>
                    ))}
                </select>
            </div>

            <QueryState query={sessions} label="Reading Claude Code sessions">
                {(data) => {
                    const needle = search.trim().toLowerCase();
                    const shown = data.filter(
                        (session) =>
                            matchesSearch(session, needle) &&
                            (project === ALL || session.cwd === project) &&
                            (feature === ALL ||
                                (feature === UNLINKED
                                    ? session.features.length === 0
                                    : session.features.some((link) => link.slug === feature))),
                    );
                    return (
                        <>
                            <span className="small faint">
                                {shown.length} of {data.length} sessions
                            </span>
                            {shown.length === 0 ? (
                                <div className="empty">No session matches.</div>
                            ) : (
                                <div className="list">
                                    {shown.map((session) => (
                                        <SessionRow key={session.id} session={session} />
                                    ))}
                                </div>
                            )}
                        </>
                    );
                }}
            </QueryState>
        </div>
    );
};
