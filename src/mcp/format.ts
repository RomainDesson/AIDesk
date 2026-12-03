import type {
    FeatureDetail,
    FeatureSummary,
    FeatureTicket,
    MyPrsDto,
    MyTicketsDto,
    PrCiState,
    PrMergeState,
    PrReviewState,
    StatusGroup,
} from '../shared/types.ts';

const MAX_TICKETS = 150;
const MAX_CONTEXT_CHARS = 12_000;
const MAX_EPIC_DESCRIPTION_CHARS = 3_000;
const MAX_SESSIONS = 10;

const GROUP_ORDER: Record<StatusGroup, number> = { doing: 0, todo: 1, done: 2 };
const GROUP_LABEL: Record<StatusGroup, string> = { doing: 'in progress', todo: 'to do', done: 'done' };

const ORIGIN_LABEL: Record<FeatureTicket['origin'], string> = { epic: 'epic', extra: 'extra', doc: 'local doc' };

const cell = (text: string | undefined) => (text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

const truncate = (text: string, max: number) =>
    text.length > max ? `${text.slice(0, max)}\n\n… (truncated, ${text.length - max} more characters)` : text;

const day = (time: number | undefined) => (time ? new Date(time).toISOString().slice(0, 10) : '');

/** Active work first, then backlog, then done; rank order kept inside each group. */
export const sortTickets = (tickets: FeatureTicket[]) =>
    tickets
        .map((ticket, index) => ({ ticket, index }))
        .sort((a, b) => GROUP_ORDER[a.ticket.statusGroup] - GROUP_ORDER[b.ticket.statusGroup] || a.index - b.index)
        .map(({ ticket }) => ticket);

export const ticketTable = (tickets: FeatureTicket[]) => {
    if (tickets.length === 0) {
        return '_No tickets._';
    }
    const shown = sortTickets(tickets).slice(0, MAX_TICKETS);
    const rows = shown.map(
        (ticket) =>
            `| ${ticket.key} | ${cell(ticket.parentKey)} | ${ORIGIN_LABEL[ticket.origin]} | ${cell(ticket.type)} | ${cell(ticket.status)} | ${cell(ticket.assignee)} | ${cell(ticket.summary)} | ${ticket.docs.join(', ')} |`,
    );
    const more = tickets.length > shown.length ? `\n\n… ${tickets.length - shown.length} more tickets not shown.` : '';
    return [
        '| Key | Parent | Via | Type | Status | Assignee | Summary | Local docs |',
        '|---|---|---|---|---|---|---|---|',
        ...rows,
    ].join('\n') + more;
};

export const formatFeatureList = (features: FeatureSummary[]) => {
    if (features.length === 0) {
        return 'No features are registered yet. The user adds them in the AIDesk app.';
    }
    return features
        .map((feature) => {
            const parts = [
                `- **${feature.name}** — slug \`${feature.slug}\``,
                feature.epic ? `epic ${feature.epic}${feature.epicStatus ? ` (${feature.epicStatus})` : ''}` : 'no epic',
                feature.aliases.length > 0 ? `aliases: ${feature.aliases.join(', ')}` : '',
                feature.progress ? `${feature.progress.done}/${feature.progress.total} tickets done` : '',
                feature.archived ? 'archived' : '',
            ];
            return parts.filter(Boolean).join(' · ');
        })
        .join('\n');
};

export const formatFeature = (detail: FeatureDetail) => {
    const { feature, epic, progress } = detail;
    const lines: string[] = [`# ${feature.name} (\`${feature.slug}\`)`, ''];

    if (epic) {
        lines.push(`**Epic:** ${epic.key} — ${epic.summary} · ${epic.status} — ${epic.url}`);
    } else if (feature.epic) {
        lines.push(`**Epic:** ${feature.epic} (could not be loaded)`);
    }
    if (feature.aliases.length > 0) {
        lines.push(`**Aliases:** ${feature.aliases.join(', ')}`);
    }
    if (feature.folder) {
        lines.push(`**Local docs folder:** ${feature.folder}`);
    }
    if (feature.repos.length > 0) {
        lines.push(`**Repos:** ${feature.repos.join(', ')}`);
    }
    lines.push(
        `**Progress:** ${progress.total} tickets — ${progress.done} done, ${progress.doing} in progress, ${progress.todo} to do`,
    );
    if (detail.jiraError) {
        lines.push('', `> Jira error: ${detail.jiraError}`);
    }
    if (detail.folderError) {
        lines.push('', `> Docs folder error: ${detail.folderError}`);
    }

    if (epic?.description) {
        lines.push('', '## Epic description', '', truncate(epic.description, MAX_EPIC_DESCRIPTION_CHARS));
    }

    lines.push('', `## Tickets (${GROUP_LABEL.doing} first, then ${GROUP_LABEL.todo}, then ${GROUP_LABEL.done})`, '', ticketTable(detail.tickets));

    if (detail.docs.length > 0) {
        lines.push(
            '',
            `## Local docs (${detail.docs.length} files — open one with read_feature_doc)`,
            '',
            ...detail.docs.map((doc) => `- ${doc.path}${doc.ticketKey ? ` (ticket ${doc.ticketKey})` : ''}`),
        );
    }

    if (detail.context) {
        lines.push('', `## ${detail.context.path}`, '', truncate(detail.context.content, MAX_CONTEXT_CHARS));
    }

    if (detail.artifacts.length > 0) {
        lines.push('', '## Linked artifacts', '', ...detail.artifacts.map((artifact) => `- ${artifact.title} — ${artifact.url}`));
    }

    if (detail.sessions.length > 0) {
        lines.push(
            '',
            `## Recent Claude Code sessions (${Math.min(detail.sessions.length, MAX_SESSIONS)} of ${detail.sessions.length})`,
            '',
            ...detail.sessions
                .slice(0, MAX_SESSIONS)
                .map(
                    (session) =>
                        `- ${day(session.lastModified)} · ${session.title}${session.gitBranch ? ` · branch ${session.gitBranch}` : ''}${session.cwd ? ` · ${session.cwd}` : ''} · id ${session.id}`,
                ),
        );
    }

    return lines.join('\n');
};

/** The user's open tickets, for agents: in progress first, with the feature that owns each one. */
export const formatMyTickets = ({ tickets, jiraError }: MyTicketsDto, filter: 'all' | 'doing' | 'todo' = 'all') => {
    if (jiraError) {
        return `Could not read the user's tickets from Jira: ${jiraError}`;
    }
    const shown = tickets.filter((ticket) => filter === 'all' || (filter === 'doing' ? ticket.statusGroup === 'doing' : ticket.statusGroup !== 'doing'));
    if (shown.length === 0) {
        return filter === 'all' ? 'No open ticket is assigned to the user.' : `No open ticket in "${filter}".`;
    }
    const rows = shown.map(
        (ticket) =>
            `| ${ticket.key} | ${cell(ticket.status)} | ${cell(ticket.type)} | ${cell(ticket.priority)} | ${ticket.features.join(', ') || '—'} | ${cell(ticket.summary)} | ${ticket.parentKey ? `${ticket.parentKey}${ticket.parentSummary ? ` ${cell(ticket.parentSummary)}` : ''}` : ''} |`,
    );
    return [
        `${shown.length} open ticket(s) assigned to the user (in progress first, then by last update):`,
        '',
        '| Key | Status | Type | Priority | AIDesk feature | Summary | Parent |',
        '|---|---|---|---|---|---|---|',
        ...rows,
    ].join('\n');
};

const MERGE_LABEL: Record<PrMergeState, string> = {
    mergeable: 'mergeable',
    conflicts: 'conflicts',
    behind: 'behind base, needs a rebase',
    blocked: 'no conflict, blocked by branch protection',
    unknown: 'not computed yet',
};
const REVIEW_LABEL: Record<PrReviewState, string> = {
    approved: 'approved',
    changes_requested: 'changes requested',
    review_required: 'review required',
    none: 'no review rule',
};
const CI_LABEL: Record<PrCiState, string> = { success: 'green', failure: 'red', pending: 'running', none: 'no checks' };

/** The user's open PRs, for agents: most recently updated first. */
export const formatMyPrs = ({ prs, ghError }: MyPrsDto) => {
    if (ghError) {
        return `Could not read the user's PRs from GitHub: ${ghError}`;
    }
    if (prs.length === 0) {
        return 'The user has no open PR (authored or assigned).';
    }
    const rows = prs.map((pr) => {
        const review = `${REVIEW_LABEL[pr.review]} · ${pr.reviewCount} review(s)${pr.pendingReviewers > 0 ? `, ${pr.pendingReviewers} requested` : ''}`;
        const comments = `${pr.comments}${pr.unresolvedThreads > 0 ? `, ${pr.unresolvedThreads} unresolved thread(s)` : ''}`;
        const ci = `${CI_LABEL[pr.ci]}${pr.failedChecks.length > 0 ? `: ${cell(pr.failedChecks.join(', '))}` : ''}`;
        return `| ${pr.repo}#${pr.number} | ${cell(pr.title)} | ${pr.draft ? 'draft' : 'open'} | ${cell(pr.baseBranch)} | ${MERGE_LABEL[pr.merge]} | ${review} | ${comments} | ${ci} | ${pr.assignedOnly ? `assigned, by ${pr.author}` : 'author'} |`;
    });
    return [
        `${prs.length} open PR(s) of the user, authored or assigned (most recently updated first):`,
        '',
        '| PR | Title | State | Base | Merge | Reviews | Comments | CI | Role |',
        '|---|---|---|---|---|---|---|---|---|',
        ...rows,
    ].join('\n');
};
