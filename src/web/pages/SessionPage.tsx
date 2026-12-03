import { ArrowLeft, Copy, GitBranch, Pin, Play } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { TranscriptView } from '../agent/TranscriptView.tsx';
import { useConfig, useFeatures, usePinSession, useResumeWorker, useSessions, useTranscript } from '../api.ts';
import { LinkTargetsProvider } from '../components/Markdown.tsx';
import { QueryState } from '../components/QueryState.tsx';
import { formatDate, timeAgo } from '../format.ts';

export const SessionPage = () => {
    const { id = '' } = useParams();
    const sessions = useSessions();
    const transcript = useTranscript(id);
    const features = useFeatures();
    // The feature page is gone while features is off: the badges stay, as plain text.
    const modules = useConfig().data?.modules;
    const pin = usePinSession();
    const navigate = useNavigate();
    const resume = useResumeWorker();
    const [pinTarget, setPinTarget] = useState('');
    const [copied, setCopied] = useState(false);

    const session = sessions.data?.find((item) => item.id === id);
    const resumeCommand = `cd ${JSON.stringify(session?.cwd ?? '.')} && claude --resume ${id}`;

    const copy = async () => {
        await navigator.clipboard.writeText(resumeCommand);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div className="page">
            <Link to="/sessions" className="row small muted" style={{ textDecoration: 'none' }}>
                <ArrowLeft size={14} /> Sessions
            </Link>

            <div className="page-header">
                <div className="page-header__title" style={{ flex: 1 }}>
                    <h1>{session?.title ?? 'Session'}</h1>
                    <div className="row small muted">
                        {session?.cwd && <span className="mono">{session.cwd}</span>}
                        {session?.gitBranch && session.gitBranch !== 'HEAD' && (
                            <span className="row" style={{ gap: 3 }}>
                                <GitBranch size={12} /> <span className="mono">{session.gitBranch}</span>
                            </span>
                        )}
                        {session?.createdAt && <span>started {formatDate(session.createdAt)}</span>}
                        {session && <span>· last activity {timeAgo(session.lastModified)}</span>}
                    </div>
                    <div className="row">
                        {session?.ticketKeys.map((key) => (
                            <span key={key} className="key">
                                {key}
                            </span>
                        ))}
                        {session?.features.map((link) => (
                            <span key={link.slug} className="badge badge--accent">
                                {link.reason === 'pinned' && <Pin size={11} />}
                                {modules?.features ? (
                                    <Link to={`/features/${link.slug}`} style={{ textDecoration: 'none' }}>
                                        {link.slug}
                                    </Link>
                                ) : (
                                    link.slug
                                )}
                                {link.reason === 'pinned' && modules?.features && (
                                    <button
                                        type="button"
                                        className="icon-btn"
                                        style={{ width: 16, height: 16 }}
                                        title="Unpin"
                                        onClick={() => pin.mutate({ slug: link.slug, sessionId: id, pinned: false })}
                                    >
                                        ×
                                    </button>
                                )}
                            </span>
                        ))}
                    </div>
                </div>
                <div className="stack" style={{ gap: 8, alignItems: 'flex-end' }}>
                    <div className="row">
                        <button type="button" className="btn" onClick={copy} title={resumeCommand}>
                            <Copy size={14} /> {copied ? 'Copied' : 'Terminal command'}
                        </button>
                        <button
                            type="button"
                            className="btn btn--primary"
                            disabled={!session?.cwd || resume.isPending}
                            onClick={() => resume.mutate({ sessionId: id }, { onSuccess: (worker) => navigate(`/workers/${worker.id}`) })}
                        >
                            <Play size={14} /> {resume.isPending ? 'Resuming…' : 'Resume as worker'}
                        </button>
                    </div>
                    {modules?.features && (
                        <div className="row">
                            <select className="select" style={{ width: 200 }} value={pinTarget} onChange={(event) => setPinTarget(event.target.value)}>
                                <option value="">Pin to a feature…</option>
                                {features.data
                                    ?.filter((feature) => !session?.features.some((link) => link.slug === feature.slug && link.reason === 'pinned'))
                                    .map((feature) => (
                                        <option key={feature.slug} value={feature.slug}>
                                            {feature.name}
                                        </option>
                                    ))}
                            </select>
                            <button
                                type="button"
                                className="btn"
                                disabled={!pinTarget || pin.isPending}
                                onClick={() => pin.mutate({ slug: pinTarget, sessionId: id, pinned: true }, { onSuccess: () => setPinTarget('') })}
                            >
                                <Pin size={14} /> Pin
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <QueryState query={transcript} label="Reading transcript">
                {(messages) =>
                    messages.length === 0 ? (
                        <div className="empty">This session has no messages.</div>
                    ) : (
                        <LinkTargetsProvider cwd={session?.cwd}>
                            <TranscriptView messages={messages} />
                        </LinkTargetsProvider>
                    )
                }
            </QueryState>

            {resume.isError && <div className="callout callout--error">{resume.error.message}</div>}
        </div>
    );
};
