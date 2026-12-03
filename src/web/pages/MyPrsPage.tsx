import { CircleCheck, CircleDashed, CircleX, ExternalLink, MessageSquare, RefreshCw, RotateCcw } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import type { MyPr, PrCiState, PrMergeState, PrReviewState } from '../../shared/types.ts';
import { useConfig, useMyPrs, useRefreshMyPrs, useRerunFailedChecks } from '../api.ts';
import { QueryState } from '../components/QueryState.tsx';
import { timeAgo } from '../format.ts';
import { splitTicketKeys } from '../prTitle.ts';

type Look = { label: string; tone?: 'done' | 'doing' | 'todo' | 'danger' | 'warning' };

const badgeClass = ({ tone }: Look) => (tone ? `badge badge--${tone}` : 'badge');

const MERGE: Record<PrMergeState, Look & { hint: string }> = {
    mergeable: { label: 'Mergeable', tone: 'done', hint: 'No conflict with the base branch' },
    conflicts: { label: 'Conflicts', tone: 'danger', hint: 'Conflicts with the base branch' },
    behind: { label: 'Behind base', tone: 'warning', hint: 'The base branch moved on: needs a rebase' },
    blocked: { label: 'Blocked', tone: 'todo', hint: 'No conflict, but branch protection holds it (reviews or required checks)' },
    unknown: { label: 'Checking…', hint: 'GitHub is still computing it: refresh in a moment' },
};

const REVIEW: Record<PrReviewState, Look | undefined> = {
    approved: { label: 'Approved', tone: 'done' },
    changes_requested: { label: 'Changes requested', tone: 'danger' },
    review_required: { label: 'Review required', tone: 'todo' },
    none: undefined,
};

const CI: Record<PrCiState, Look & { icon?: ReactNode }> = {
    success: { label: 'Passing', tone: 'done', icon: <CircleCheck size={12} /> },
    failure: { label: 'Failing', tone: 'danger', icon: <CircleX size={12} /> },
    pending: { label: 'Running', tone: 'doing', icon: <CircleDashed size={12} /> },
    none: { label: 'No checks' },
};

const MAX_FAILED_SHOWN = 3;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const matches = (pr: MyPr, needle: string) =>
    !needle ||
    [pr.title, pr.repo, `#${pr.number}`, pr.baseBranch, pr.headBranch, pr.author, ...pr.failedChecks].some((value) =>
        value.toLowerCase().includes(needle),
    );

const PrRow = ({ pr, jiraSiteUrl }: { pr: MyPr; jiraSiteUrl: string | undefined }) => {
    const rerun = useRerunFailedChecks();
    const merge = MERGE[pr.merge];
    const review = REVIEW[pr.review];
    const ci = CI[pr.ci];
    const shownFailures = pr.failedChecks.slice(0, MAX_FAILED_SHOWN);
    const rerunLabel = rerun.isPending ? 'Restarting…' : 'Restart failed checks';

    return (
        <tr>
            <td>
                <div>
                    {splitTicketKeys(pr.title).map((part, index) =>
                        part.ticketKey && jiraSiteUrl ? (
                            <a
                                key={index}
                                className="key"
                                href={`${jiraSiteUrl}/browse/${part.ticketKey}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Open ${part.ticketKey} in Jira`}
                            >
                                {part.text}
                            </a>
                        ) : (
                            <a key={index} className="pr-title" href={pr.url} target="_blank" rel="noopener noreferrer">
                                {part.text}
                            </a>
                        ),
                    )}
                </div>
                <div className="small faint">
                    {pr.repo}#{pr.number} · into <span className="key">{pr.baseBranch}</span>
                    {pr.assignedOnly ? ` · by ${pr.author}` : ''}
                </div>
            </td>
            <td>
                <span className={pr.draft ? 'badge badge--todo' : 'badge badge--doing'}>{pr.draft ? 'Draft' : 'Open'}</span>
            </td>
            <td>
                <span className={badgeClass(merge)} title={merge.hint}>
                    {merge.label}
                </span>
            </td>
            <td>
                {review && <span className={badgeClass(review)}>{review.label}</span>}
                <div className="small muted" style={{ whiteSpace: 'nowrap' }}>
                    {plural(pr.reviewCount, 'review')}
                    {pr.pendingReviewers > 0 ? ` · ${pr.pendingReviewers} requested` : ''}
                </div>
            </td>
            <td className="small muted" style={{ whiteSpace: 'nowrap' }}>
                <span className="row" style={{ gap: 4 }} aria-label={plural(pr.comments, 'comment')}>
                    <MessageSquare size={12} /> {pr.comments}
                </span>
                {pr.unresolvedThreads > 0 && <div style={{ color: 'var(--warning)' }}>{pr.unresolvedThreads} unresolved</div>}
            </td>
            <td>
                <span className={badgeClass(ci)}>
                    {ci.icon} {ci.label}
                </span>
                {shownFailures.length > 0 && (
                    <div className="small ellipsis" style={{ color: 'var(--danger)', maxWidth: 220 }} title={pr.failedChecks.join('\n')}>
                        {shownFailures.join(', ')}
                        {pr.failedChecks.length > shownFailures.length ? ` +${pr.failedChecks.length - shownFailures.length}` : ''}
                    </div>
                )}
            </td>
            <td className="small faint" style={{ whiteSpace: 'nowrap' }}>
                {timeAgo(pr.updatedAt)}
            </td>
            <td>
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    {pr.ci === 'failure' && pr.canRerun && (
                        <button
                            type="button"
                            className="icon-btn"
                            onClick={() => rerun.mutate(pr)}
                            disabled={rerun.isPending}
                            title={rerunLabel}
                            aria-label={rerunLabel}
                        >
                            <RotateCcw size={14} className={rerun.isPending ? 'spin' : undefined} />
                        </button>
                    )}
                    <a
                        className="icon-btn"
                        href={`${pr.url}/checks`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open the checks of ${pr.repo}#${pr.number} on GitHub`}
                    >
                        <ExternalLink size={14} />
                    </a>
                </div>
                {rerun.isSuccess && rerun.data.restarted.length > 0 && (
                    <div className="small" role="status" style={{ color: 'var(--done)' }}>
                        Restarted {plural(rerun.data.restarted.length, 'run')}
                    </div>
                )}
                {rerun.isSuccess &&
                    rerun.data.errors.map((error) => (
                        <div key={error} className="small" role="alert" style={{ color: 'var(--danger)', maxWidth: 260 }}>
                            {error}
                        </div>
                    ))}
                {rerun.isError && (
                    <div className="small" role="alert" style={{ color: 'var(--danger)', maxWidth: 260 }}>
                        {rerun.error.message}
                    </div>
                )}
            </td>
        </tr>
    );
};

const PrGroup = ({ title, prs, jiraSiteUrl }: { title: string; prs: MyPr[]; jiraSiteUrl: string | undefined }) =>
    prs.length === 0 ? null : (
        <section className="section" aria-label={title}>
            <h2 className="row">
                {title} <span className="count">{prs.length}</span>
            </h2>
            <table className="table">
                <thead>
                    <tr>
                        <th className="table__main">Pull request</th>
                        <th>State</th>
                        <th>Merge</th>
                        <th>Reviews</th>
                        <th>Comments</th>
                        <th>CI</th>
                        <th>Updated</th>
                        <th />
                    </tr>
                </thead>
                <tbody>
                    {prs.map((pr) => (
                        <PrRow key={pr.url} pr={pr} jiraSiteUrl={jiraSiteUrl} />
                    ))}
                </tbody>
            </table>
        </section>
    );

/** Open pull requests you authored or are assigned to, read through the gh CLI. */
export const MyPrsPage = () => {
    const myPrs = useMyPrs();
    const config = useConfig();
    const refreshMyPrs = useRefreshMyPrs();
    const [search, setSearch] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const jiraSiteUrl = config.data?.jira.siteUrl.replace(/\/+$/, '');

    const refresh = async () => {
        setRefreshing(true);
        try {
            await refreshMyPrs();
        } finally {
            setRefreshing(false);
        }
    };

    const needle = search.trim().toLowerCase();
    const groups = useMemo(() => {
        const shown = (myPrs.data?.prs ?? []).filter((pr) => matches(pr, needle));
        return {
            authored: shown.filter((pr) => !pr.assignedOnly),
            assigned: shown.filter((pr) => pr.assignedOnly),
        };
    }, [myPrs.data, needle]);

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>My PRs</h1>
                    <span className="muted">Open pull requests you authored or are assigned to, all repos.</span>
                </div>
                <div className="row">
                    {myPrs.data && (
                        <span className="small faint">
                            updated {new Date(myPrs.data.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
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
                placeholder="Filter by title, repo, branch, failed check…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
            />

            <QueryState query={myPrs} label="Reading your PRs from GitHub">
                {(data) => {
                    if (data.ghError) {
                        return <div className="callout callout--error">GitHub: {data.ghError}</div>;
                    }
                    if (data.prs.length === 0) {
                        return <div className="empty">You have no open PR.</div>;
                    }
                    if (groups.authored.length + groups.assigned.length === 0) {
                        return <div className="empty">No PR matches.</div>;
                    }
                    return (
                        <>
                            <PrGroup title="Authored by you" prs={groups.authored} jiraSiteUrl={jiraSiteUrl} />
                            <PrGroup title="Assigned to you" prs={groups.assigned} jiraSiteUrl={jiraSiteUrl} />
                        </>
                    );
                }}
            </QueryState>
        </div>
    );
};
