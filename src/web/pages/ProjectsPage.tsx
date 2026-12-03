import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import type { Project, ProjectDto } from '../../shared/types.ts';
import { useCreateProject, useDeleteProject, useProjects, useProjectSuggestions, useUpdateProject } from '../api.ts';
import { Dialog } from '../components/Overlay.tsx';
import { QueryState } from '../components/QueryState.tsx';

const splitList = (value: string) =>
    value
        .split(/[\n,]/)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);

const slugify = (value: string) =>
    value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);

const lastSegment = (folder: string) => folder.replace(/\/+$/, '').split('/').pop() ?? '';

type Draft = {
    name: string;
    slug: string;
    root: string;
    tickets: Project['tickets'];
    jiraKeys: string;
    delivery: Project['delivery'];
    setupCommand: string;
};

const toDraft = (project?: Project): Draft => ({
    name: project?.name ?? '',
    slug: project?.slug ?? '',
    root: project?.root ?? '',
    tickets: project?.tickets ?? 'jira',
    jiraKeys: project?.jiraKeys?.join(', ') ?? '',
    delivery: project?.delivery ?? 'pr',
    setupCommand: project?.setupCommand ?? '',
});

type ProjectFormProps = { project?: Project | undefined; onClose: () => void };

const ProjectForm = ({ project, onClose }: ProjectFormProps) => {
    const editing = Boolean(project);
    const [draft, setDraft] = useState<Draft>(() => toDraft(project));
    const [slugTouched, setSlugTouched] = useState(editing);
    const suggestions = useProjectSuggestions(!editing);
    const create = useCreateProject();
    const update = useUpdateProject(project?.slug ?? '');
    const mutation = editing ? update : create;

    const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
        setDraft((current) => ({
            ...current,
            [key]: value,
            ...(key === 'name' && !slugTouched && { slug: slugify(String(value)) }),
        }));

    const applySuggestion = (folder: string) => {
        const name = lastSegment(folder);
        setSlugTouched(false);
        setDraft((current) => ({ ...current, root: folder, name: current.name || name, slug: current.name ? current.slug : slugify(name) }));
    };

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const jiraKeys = draft.tickets === 'jira' ? splitList(draft.jiraKeys) : [];
        const setupCommand = draft.setupCommand.trim();
        const common = {
            name: draft.name.trim(),
            root: draft.root.trim(),
            tickets: draft.tickets,
            delivery: draft.delivery,
            ...(jiraKeys.length > 0 && { jiraKeys }),
            ...(setupCommand && { setupCommand }),
        };
        if (editing) {
            update.mutate({ ...common, jiraKeys, setupCommand }, { onSuccess: onClose });
        } else {
            create.mutate({ ...common, slug: draft.slug.trim() }, { onSuccess: onClose });
        }
    };

    return (
        <Dialog title={editing ? `Edit ${project?.name}` : 'New project'} onClose={onClose}>
            {!editing && (suggestions.data?.length ?? 0) > 0 && (
                <div className="callout stack" style={{ gap: 6 }}>
                    <span className="small muted">Git repos from your recent sessions, not in a project yet:</span>
                    {suggestions.data?.map((folder) => (
                        <div key={folder} className="row">
                            <span className="mono small ellipsis" style={{ flex: 1 }}>
                                {folder}
                            </span>
                            <button type="button" className="btn btn--small" onClick={() => applySuggestion(folder)}>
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
                        <span className="field__hint">Short id the orchestrator uses: "start in my-app".</span>
                    </label>
                )}
                <label className="field">
                    <span className="field__label">Folder</span>
                    <input
                        className="input mono"
                        value={draft.root}
                        placeholder="~/code/my-app"
                        onChange={(event) => set('root', event.target.value)}
                        required
                    />
                    <span className="field__hint">The repo. Its worktrees live next to it, in &lt;folder&gt;.worktrees/.</span>
                </label>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">Tickets</span>
                        <select className="select" value={draft.tickets} onChange={(event) => set('tickets', event.target.value as Project['tickets'])}>
                            <option value="jira">Jira</option>
                            <option value="local">Local markdown files</option>
                        </select>
                    </label>
                    <label className="field" style={{ flex: 1 }}>
                        <span className="field__label">Delivery</span>
                        <select className="select" value={draft.delivery} onChange={(event) => set('delivery', event.target.value as Project['delivery'])}>
                            <option value="pr">Pull request</option>
                            <option value="merge">Merge into the main branch</option>
                        </select>
                    </label>
                </div>
                {draft.tickets === 'jira' && (
                    <label className="field">
                        <span className="field__label">Jira keys</span>
                        <input className="input mono" value={draft.jiraKeys} placeholder="ABC, XYZ" onChange={(event) => set('jiraKeys', event.target.value)} />
                        <span className="field__hint">Ticket key prefixes of this project, comma separated.</span>
                    </label>
                )}
                <label className="field">
                    <span className="field__label">Setup command (optional)</span>
                    <input
                        className="input mono"
                        value={draft.setupCommand}
                        placeholder="npm ci"
                        onChange={(event) => set('setupCommand', event.target.value)}
                    />
                    <span className="field__hint">Runs in each new ticket worktree before its worker starts. If it fails, no worker starts.</span>
                </label>

                {mutation.isError && <div className="callout callout--error">{mutation.error.message}</div>}

                <div className="row">
                    <span className="spacer" />
                    <button type="button" className="btn" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="submit" className="btn btn--primary" disabled={mutation.isPending}>
                        {editing ? 'Save' : 'Add'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
};

type ProjectRowProps = { project: ProjectDto; onEdit: () => void };

const ProjectRow = ({ project, onEdit }: ProjectRowProps) => {
    const remove = useDeleteProject();
    return (
        <tr>
            <td>
                <div>{project.name}</div>
                <div className="small faint">
                    <span className="key">{project.slug}</span> · {project.tickets === 'jira' ? `Jira${project.jiraKeys?.length ? ` ${project.jiraKeys.join(', ')}` : ''}` : 'local tickets'} ·{' '}
                    {project.delivery === 'pr' ? 'PR' : 'merge'}
                </div>
            </td>
            <td className="mono small">{project.root}</td>
            <td>{project.branch && <span className="key">{project.branch}</span>}</td>
            <td>{project.workerCount}</td>
            {project.prs && <td>{project.prs.length > 0 ? <Link to="/prs">{project.prs.length}</Link> : 0}</td>}
            {project.features && (
                <td>
                    {project.features.map((feature) => (
                        <div key={feature.slug}>
                            <Link to={`/features/${feature.slug}`}>{feature.name}</Link>
                        </div>
                    ))}
                </td>
            )}
            <td>
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    <Link to={`/?project=${project.slug}`} className="btn btn--small" title={`Talk to the orchestrator of ${project.name} on the Desk`}>
                        Orchestrator
                    </Link>
                    <button type="button" className="icon-btn" onClick={onEdit} title="Edit" aria-label={`Edit ${project.name}`}>
                        <Pencil size={14} />
                    </button>
                    <button
                        type="button"
                        className="icon-btn"
                        disabled={remove.isPending}
                        title="Remove"
                        aria-label={`Remove ${project.name}`}
                        onClick={() => {
                            if (window.confirm(`Remove "${project.name}" from AIDesk? Its folder is not touched.`)) {
                                remove.mutate(project.slug);
                            }
                        }}
                    >
                        <Trash2 size={14} />
                    </button>
                </div>
                {remove.isError && (
                    <div className="small" role="alert" style={{ color: 'var(--danger)' }}>
                        {remove.error.message}
                    </div>
                )}
            </td>
        </tr>
    );
};

/** The local repos the dispatcher can start workers in. */
export const ProjectsPage = () => {
    const projects = useProjects();
    const [form, setForm] = useState<{ project?: Project | undefined } | undefined>();

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>Projects</h1>
                    <span className="muted">The local repos the orchestrator can start workers in.</span>
                </div>
                <div className="row">
                    <button type="button" className="btn btn--primary" onClick={() => setForm({})}>
                        <Plus size={16} /> New project
                    </button>
                </div>
            </div>

            <QueryState query={projects} label="Reading your projects">
                {(data) => {
                    if (data.length === 0) {
                        return (
                            <div className="empty">
                                No project yet.{' '}
                                <button type="button" className="btn btn--small" onClick={() => setForm({})}>
                                    Add one
                                </button>
                            </div>
                        );
                    }
                    const withPrs = data.some((project) => project.prs);
                    const withFeatures = data.some((project) => project.features);
                    return (
                        <table className="table">
                            <thead>
                                <tr>
                                    <th className="table__main">Project</th>
                                    <th>Folder</th>
                                    <th>Branch</th>
                                    <th>Workers</th>
                                    {withPrs && <th>Open PRs</th>}
                                    {withFeatures && <th>Features</th>}
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {data.map((project) => (
                                    <ProjectRow key={project.slug} project={project} onEdit={() => setForm({ project })} />
                                ))}
                            </tbody>
                        </table>
                    );
                }}
            </QueryState>

            {form && <ProjectForm project={form.project} onClose={() => setForm(undefined)} />}
        </div>
    );
};
