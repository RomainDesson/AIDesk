import { GitBranch, Pin } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { SessionSummary } from '../../shared/types.ts';
import { useConfig } from '../api.ts';
import { shortPath, timeAgo } from '../format.ts';

type SessionRowProps = {
    session: SessionSummary;
    /** On a feature page: that feature's chip is replaced by a "pinned" badge when relevant. */
    currentFeature?: string | undefined;
    actions?: ReactNode;
};

export const SessionRow = ({ session, currentFeature, actions }: SessionRowProps) => {
    // The feature page is gone while features is off: the badges stay, as plain text.
    const modules = useConfig().data?.modules;

    return (
        <div className="list__item">
            <Link to={`/sessions/${session.id}`} className="list__main" style={{ textDecoration: 'none' }}>
                <span className="ellipsis" style={{ fontWeight: 540 }}>
                    {session.title}
                </span>
                <span className="row small muted" style={{ gap: 6 }}>
                    {session.cwd && <span className="mono">{shortPath(session.cwd)}</span>}
                    {session.gitBranch && session.gitBranch !== 'HEAD' && (
                        <span className="row" style={{ gap: 3 }}>
                            <GitBranch size={12} />
                            <span className="mono ellipsis">{session.gitBranch}</span>
                        </span>
                    )}
                    <span className="faint">· {timeAgo(session.lastModified)}</span>
                </span>
            </Link>
            {session.features
                .filter((link) => link.slug !== currentFeature)
                .map((link) =>
                    modules?.features ? (
                        <Link key={link.slug} to={`/features/${link.slug}`} className="badge badge--accent" style={{ textDecoration: 'none' }}>
                            {link.reason === 'pinned' && <Pin size={11} />}
                            {link.slug}
                        </Link>
                    ) : (
                        <span key={link.slug} className="badge badge--accent">
                            {link.reason === 'pinned' && <Pin size={11} />}
                            {link.slug}
                        </span>
                    ),
                )}
            {session.features.some((link) => link.slug === currentFeature && link.reason === 'pinned') && (
                <span className="badge">
                    <Pin size={11} /> pinned
                </span>
            )}
            {actions}
        </div>
    );
};
