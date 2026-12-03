import { ExternalLink, Link2, Unlink } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import type { ArtifactEntry } from '../../../shared/types.ts';
import { useLinkArtifact } from '../../api.ts';

type ArtifactsTabProps = { slug: string; artifacts: ArtifactEntry[]; suggestions: ArtifactEntry[] };

const ArtifactLine = ({ artifact, action }: { artifact: ArtifactEntry; action: React.ReactNode }) => (
    <div className="list__item">
        <a href={artifact.url} target="_blank" rel="noopener noreferrer" className="list__main" style={{ textDecoration: 'none' }}>
            <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <span className="ellipsis" style={{ fontWeight: 540 }}>
                    {artifact.title}
                </span>
                <ExternalLink size={13} className="faint" />
            </span>
            {artifact.description && <span className="small muted ellipsis">{artifact.description}</span>}
        </a>
        {artifact.owner !== 'unknown' && <span className="badge">{artifact.owner}</span>}
        {artifact.updatedAt && <span className="small faint">{artifact.updatedAt}</span>}
        {action}
    </div>
);

export const ArtifactsTab = ({ slug, artifacts, suggestions }: ArtifactsTabProps) => {
    const link = useLinkArtifact();
    const [url, setUrl] = useState('');
    const [title, setTitle] = useState('');

    const submit = (event: FormEvent) => {
        event.preventDefault();
        link.mutate(
            { slug, url: url.trim(), title: title.trim() || undefined, linked: true },
            {
                onSuccess: () => {
                    setUrl('');
                    setTitle('');
                },
            },
        );
    };

    return (
        <div className="stack" style={{ gap: 20 }}>
            <div className="section">
                <h3>Linked artifacts</h3>
                {artifacts.length === 0 ? (
                    <div className="empty">No artifact linked to this feature yet.</div>
                ) : (
                    <div className="list">
                        {artifacts.map((artifact) => (
                            <ArtifactLine
                                key={artifact.url}
                                artifact={artifact}
                                action={
                                    <button
                                        type="button"
                                        className="icon-btn"
                                        title="Unlink"
                                        onClick={() => link.mutate({ slug, url: artifact.url, linked: false })}
                                    >
                                        <Unlink size={14} />
                                    </button>
                                }
                            />
                        ))}
                    </div>
                )}
            </div>

            {suggestions.length > 0 && (
                <div className="section">
                    <h3>Suggested (title matches this feature)</h3>
                    <div className="list">
                        {suggestions.map((artifact) => (
                            <ArtifactLine
                                key={artifact.url}
                                artifact={artifact}
                                action={
                                    <button
                                        type="button"
                                        className="btn btn--small"
                                        onClick={() => link.mutate({ slug, url: artifact.url, linked: true })}
                                    >
                                        <Link2 size={13} /> Link
                                    </button>
                                }
                            />
                        ))}
                    </div>
                </div>
            )}

            <form className="section" onSubmit={submit}>
                <h3>Link an artifact by URL</h3>
                <div className="row">
                    <input
                        className="input mono"
                        style={{ flex: 2, minWidth: 260 }}
                        placeholder="https://claude.ai/artifact/…"
                        value={url}
                        onChange={(event) => setUrl(event.target.value)}
                        required
                    />
                    <input
                        className="input"
                        style={{ flex: 1, minWidth: 160 }}
                        placeholder="Title (if not captured yet)"
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                    />
                    <button type="submit" className="btn" disabled={link.isPending}>
                        Link
                    </button>
                </div>
                {link.isError && <div className="callout callout--error">{link.error.message}</div>}
            </form>
        </div>
    );
};
