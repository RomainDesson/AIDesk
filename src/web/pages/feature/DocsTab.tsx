import { FileImage, FileText, Folder } from 'lucide-react';
import { useMemo } from 'react';

import type { DocEntry } from '../../../shared/types.ts';
import { docUrl, useDoc } from '../../api.ts';
import { Markdown } from '../../components/Markdown.tsx';
import { QueryState } from '../../components/QueryState.tsx';
import { formatBytes, timeAgo } from '../../format.ts';

type DocsTabProps = {
    slug: string;
    docs: DocEntry[];
    selected: string | undefined;
    onSelect: (path: string) => void;
    onOpenTicket: (key: string) => void;
};

const groupByFolder = (docs: DocEntry[]) => {
    const groups = new Map<string, DocEntry[]>();
    docs.forEach((doc) => {
        const index = doc.path.lastIndexOf('/');
        const folder = index === -1 ? '' : doc.path.slice(0, index);
        groups.set(folder, [...(groups.get(folder) ?? []), doc]);
    });
    return [...groups.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
};

const DocViewer = ({ slug, doc, onOpenTicket }: { slug: string; doc: DocEntry; onOpenTicket: (key: string) => void }) => {
    const content = useDoc(slug, doc.kind === 'image' || doc.kind === 'other' ? undefined : doc.path);

    return (
        <div className="card" style={{ minWidth: 0 }}>
            <div className="row small muted">
                <span className="mono">{doc.path}</span>
                <span className="faint">
                    · {formatBytes(doc.size)} · modified {timeAgo(doc.modifiedAt)}
                </span>
                <span className="spacer" />
                {doc.ticketKey && (
                    <button type="button" className="btn btn--small" onClick={() => onOpenTicket(doc.ticketKey ?? '')}>
                        {doc.ticketKey}
                    </button>
                )}
            </div>
            {doc.kind === 'image' && <img src={docUrl(slug, doc.path)} alt={doc.path} style={{ maxWidth: '100%' }} />}
            {doc.kind === 'other' && <span className="faint">Preview not available for this file type.</span>}
            {(doc.kind === 'markdown' || doc.kind === 'text') && (
                <QueryState query={content} label="Reading">
                    {(data) => (
                        <>
                            {data.kind === 'markdown' ? (
                                <Markdown>{data.content}</Markdown>
                            ) : (
                                <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{data.content}</pre>
                            )}
                            {data.truncated && <div className="callout callout--warning">File truncated at 1 MB.</div>}
                        </>
                    )}
                </QueryState>
            )}
        </div>
    );
};

export const DocsTab = ({ slug, docs, selected, onSelect, onOpenTicket }: DocsTabProps) => {
    const groups = useMemo(() => groupByFolder(docs), [docs]);
    const current = docs.find((doc) => doc.path === selected) ?? docs.find((doc) => doc.path === 'CONTEXT.md') ?? docs[0];

    if (docs.length === 0) {
        return <div className="empty">No local docs. Set a docs folder on this feature (Edit).</div>;
    }

    return (
        <div className="split">
            <div className="list" style={{ alignSelf: 'start', maxHeight: '75vh', overflowY: 'auto' }}>
                {groups.map(([folder, entries]) => (
                    <div key={folder || '.'}>
                        {folder && (
                            <div className="list__item small muted" style={{ background: 'var(--surface-2)' }}>
                                <Folder size={14} /> {folder}
                            </div>
                        )}
                        {entries.map((doc) => (
                            <button
                                key={doc.path}
                                type="button"
                                className="list__item"
                                onClick={() => onSelect(doc.path)}
                                style={{
                                    width: '100%',
                                    border: 'none',
                                    borderBottom: '1px solid var(--border)',
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                    paddingLeft: folder ? 26 : 14,
                                    background: doc.path === current?.path ? 'var(--accent-soft)' : 'transparent',
                                }}
                            >
                                {doc.kind === 'image' ? <FileImage size={14} className="faint" /> : <FileText size={14} className="faint" />}
                                <span className="ellipsis small" style={{ flex: 1 }}>
                                    {doc.path.slice(folder ? folder.length + 1 : 0)}
                                </span>
                            </button>
                        ))}
                    </div>
                ))}
            </div>
            {current && <DocViewer slug={slug} doc={current} onOpenTicket={onOpenTicket} />}
        </div>
    );
};
