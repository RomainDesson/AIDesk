import { useState, type FormEvent } from 'react';

import type { Feature, FeatureCandidate } from '../../shared/types.ts';
import { useCandidates, useCreateFeature, useUpdateFeature } from '../api.ts';
import { Dialog } from './Overlay.tsx';

const splitList = (value: string) =>
    value
        .split(/[\n,]/)
        .map((item) => item.trim())
        .filter(Boolean);

const slugify = (value: string) =>
    value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);

type Draft = {
    name: string;
    slug: string;
    epic: string;
    aliases: string;
    folder: string;
    repos: string;
    extraTickets: string;
    archived: boolean;
};

const toDraft = (feature?: Feature): Draft => ({
    name: feature?.name ?? '',
    slug: feature?.slug ?? '',
    epic: feature?.epic ?? '',
    aliases: feature?.aliases.join(', ') ?? '',
    folder: feature?.folder ?? '',
    repos: feature?.repos.join('\n') ?? '',
    extraTickets: feature?.extraTickets.join(', ') ?? '',
    archived: feature?.archived ?? false,
});

type FeatureFormProps = { feature?: Feature | undefined; onClose: () => void; onSaved?: (slug: string) => void };

export const FeatureForm = ({ feature, onClose, onSaved }: FeatureFormProps) => {
    const editing = Boolean(feature);
    const [draft, setDraft] = useState<Draft>(() => toDraft(feature));
    const [slugTouched, setSlugTouched] = useState(editing);
    const candidates = useCandidates(!editing);
    const create = useCreateFeature();
    const update = useUpdateFeature(feature?.slug ?? '');
    const mutation = editing ? update : create;

    const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
        setDraft((current) => ({
            ...current,
            [key]: value,
            ...(key === 'name' && !slugTouched && { slug: slugify(String(value)) }),
        }));

    const applyCandidate = (candidate: FeatureCandidate) => {
        setSlugTouched(true);
        setDraft((current) => ({
            ...current,
            slug: candidate.slug,
            folder: candidate.folder,
            name: current.name || candidate.guessedName || candidate.slug.toUpperCase(),
            epic: current.epic || candidate.guessedEpic || '',
            aliases: current.aliases || candidate.slug,
        }));
    };

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const common = {
            name: draft.name.trim(),
            epic: draft.epic.trim(),
            aliases: splitList(draft.aliases),
            folder: draft.folder.trim(),
            repos: splitList(draft.repos),
            extraTickets: splitList(draft.extraTickets).map((key) => key.toUpperCase()),
        };
        if (editing) {
            update.mutate({ ...common, archived: draft.archived }, { onSuccess: (saved) => (onSaved?.(saved.slug), onClose()) });
        } else {
            create.mutate({ ...common, slug: draft.slug.trim() }, { onSuccess: (saved) => (onSaved?.(saved.slug), onClose()) });
        }
    };

    return (
        <Dialog title={editing ? `Edit ${feature?.name}` : 'New feature'} onClose={onClose}>
            {!editing && (candidates.data?.length ?? 0) > 0 && (
                <div className="callout stack" style={{ gap: 6 }}>
                    <span className="small muted">Folders found in your features root, not registered yet:</span>
                    {candidates.data?.map((candidate) => (
                        <div key={candidate.folder} className="row">
                            <span className="mono small ellipsis" style={{ flex: 1 }}>
                                {candidate.folder}
                            </span>
                            {candidate.guessedEpic && <span className="key">{candidate.guessedEpic}?</span>}
                            <button type="button" className="btn btn--small" onClick={() => applyCandidate(candidate)}>
                                Use
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <form className="stack" onSubmit={submit}>
                <label className="field">
                    <span className="field__label">Name</span>
                    <input className="input" value={draft.name} onChange={(event) => set('name', event.target.value)} required />
                </label>
                {!editing && (
                    <label className="field">
                        <span className="field__label">Slug</span>
                        <input
                            className="input mono"
                            value={draft.slug}
                            onChange={(event) => {
                                setSlugTouched(true);
                                set('slug', event.target.value);
                            }}
                            pattern="[a-z0-9][a-z0-9-]*"
                            required
                        />
                        <span className="field__hint">Short id agents can use: "feature billing".</span>
                    </label>
                )}
                <div className="row" style={{ alignItems: 'flex-start' }}>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">Jira epic</span>
                        <input
                            className="input mono"
                            value={draft.epic}
                            placeholder="ABC-123"
                            onChange={(event) => set('epic', event.target.value.toUpperCase())}
                        />
                    </label>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">Aliases</span>
                        <input
                            className="input"
                            value={draft.aliases}
                            placeholder="billing, invoices"
                            onChange={(event) => set('aliases', event.target.value)}
                        />
                    </label>
                </div>
                <label className="field">
                    <span className="field__label">Local docs folder</span>
                    <input
                        className="input mono"
                        value={draft.folder}
                        placeholder="~/.claude/features/billing"
                        onChange={(event) => set('folder', event.target.value)}
                    />
                </label>
                <label className="field">
                    <span className="field__label">Repos (one per line)</span>
                    <textarea
                        className="textarea mono"
                        rows={2}
                        style={{ minHeight: 56 }}
                        value={draft.repos}
                        placeholder="~/code/my-app"
                        onChange={(event) => set('repos', event.target.value)}
                    />
                    <span className="field__hint">Offered first when you start a chat on this feature.</span>
                </label>
                <label className="field">
                    <span className="field__label">Extra tickets</span>
                    <input
                        className="input mono"
                        value={draft.extraTickets}
                        placeholder="ABC-124, ABC-125"
                        onChange={(event) => set('extraTickets', event.target.value)}
                    />
                    <span className="field__hint">Tickets outside the epic that belong to this feature.</span>
                </label>
                {editing && (
                    <label className="row">
                        <input type="checkbox" checked={draft.archived} onChange={(event) => set('archived', event.target.checked)} />
                        Archived
                    </label>
                )}

                {mutation.isError && <div className="callout callout--error">{mutation.error.message}</div>}

                <div className="row">
                    <span className="spacer" />
                    <button type="button" className="btn" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="submit" className="btn btn--primary" disabled={mutation.isPending}>
                        {editing ? 'Save' : 'Create'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
};
