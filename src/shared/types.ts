/**
 * Contract between the server and the web UI (REST + WebSocket).
 * Types and a few constants only: imported by both the Node side and the browser bundle.
 */

export type StatusGroup = 'todo' | 'doing' | 'done';

// ─── Features registry ──────────────────────────────────────────────────────

export type Feature = {
    slug: string;
    name: string;
    /** Extra words that refer to this feature ("billing", "invoices"). */
    aliases: string[];
    /** Jira epic key, e.g. ABC-123. */
    epic?: string | undefined;
    /** Local docs folder (CONTEXT.md, PRD/, source/…), `~`-prefixed. */
    folder?: string | undefined;
    /** Working copies used when starting a chat on this feature. */
    repos: string[];
    /** claude.ai artifact URLs linked to this feature. */
    artifacts: string[];
    /** Claude Code session ids pinned to this feature. */
    sessions: string[];
    /** Tickets that belong to the feature but not to the epic. */
    extraTickets: string[];
    archived: boolean;
    createdAt: string;
    updatedAt: string;
};

export type FeatureInput = {
    slug: string;
    name: string;
    aliases?: string[] | undefined;
    epic?: string | undefined;
    folder?: string | undefined;
    repos?: string[] | undefined;
    extraTickets?: string[] | undefined;
    archived?: boolean | undefined;
};

export type FeaturePatch = Partial<Omit<FeatureInput, 'slug'>>;

/** A folder under featuresRoot not yet in the registry. */
export type FeatureCandidate = {
    slug: string;
    folder: string;
    /** Epic key guessed from CONTEXT.md ("EPIC **ABC-123**"). A suggestion only. */
    guessedEpic?: string | undefined;
    guessedName?: string | undefined;
};

export type Progress = { todo: number; doing: number; done: number; total: number };

export type FeatureSummary = Feature & {
    epicSummary?: string | undefined;
    epicStatus?: string | undefined;
    progress?: Progress | undefined;
    sessionCount: number;
    lastActivity?: number | undefined;
    jiraError?: string | undefined;
};

// ─── Projects registry ──────────────────────────────────────────────────────

/** A local git repo the dispatcher can start workers in. */
export type Project = {
    slug: string;
    name: string;
    /** The repo folder. Its worktrees live next to it, in `<root>.worktrees/<ticket>`. */
    root: string;
    /** Where the tickets live: Jira, or markdown files in the data folder. */
    tickets: 'jira' | 'local';
    /** Jira key prefixes of the project, e.g. DL. */
    jiraKeys?: string[] | undefined;
    /** `merge`: the worker merges into the main branch itself, without a PR. */
    delivery: 'pr' | 'merge';
    /** Shell command run in each new ticket worktree before its worker starts, e.g. `npm ci`. */
    setupCommand?: string | undefined;
};

export type ProjectPatch = Partial<Omit<Project, 'slug'>>;

/** A project as the Projects page shows it. `prs` and `features` are absent while their module is off. */
export type ProjectDto = Project & {
    branch?: string | undefined;
    /** Workers running in the project folder or one of its worktrees. */
    workerCount: number;
    prs?: MyPr[] | undefined;
    features?: FeatureSummary[] | undefined;
};

// ─── Local tickets ──────────────────────────────────────────────────────────

export type LocalTicketStatus = 'todo' | 'doing' | 'done';

/** A ticket of a `local` project: a markdown file in the data folder. */
export type LocalTicket = { key: string; title: string; status: LocalTicketStatus; created: string; body: string };

export type LocalTicketInput = { title: string; body: string };

// ─── Jira ───────────────────────────────────────────────────────────────────

export type TicketSummary = {
    key: string;
    summary: string;
    type: string;
    status: string;
    statusGroup: StatusGroup;
    priority?: string | undefined;
    assignee?: string | undefined;
    parentKey?: string | undefined;
    parentSummary?: string | undefined;
    updated?: string | undefined;
    url: string;
};

export type TicketLink = { relation: string; key: string; summary?: string | undefined; status?: string | undefined };

export type TicketComment = { author: string; created?: string | undefined; body: string };

export type TicketDetail = TicketSummary & {
    description: string;
    reporter?: string | undefined;
    labels: string[];
    fixVersions: string[];
    components: string[];
    created?: string | undefined;
    links: TicketLink[];
    subtasks: TicketLink[];
    comments: TicketComment[];
};

// ─── Feature docs ───────────────────────────────────────────────────────────

export type DocKind = 'markdown' | 'text' | 'image' | 'other';

export type DocEntry = {
    /** Path relative to the feature folder, `/`-separated. */
    path: string;
    size: number;
    modifiedAt: number;
    kind: DocKind;
    /** Ticket key found in the file name (PRD/ABC-123.md → ABC-123). */
    ticketKey?: string | undefined;
};

export type DocContent = { path: string; kind: DocKind; content: string; truncated: boolean };

// ─── Sessions ───────────────────────────────────────────────────────────────

export type SessionSummary = {
    id: string;
    title: string;
    firstPrompt?: string | undefined;
    cwd?: string | undefined;
    gitBranch?: string | undefined;
    tag?: string | undefined;
    createdAt?: number | undefined;
    lastModified: number;
    fileSize?: number | undefined;
    ticketKeys: string[];
    /** Features this session is attached to (pinned or matched by ticket key). */
    features: { slug: string; reason: 'pinned' | 'ticket' }[];
};

export type TranscriptBlock =
    | { kind: 'text'; text: string }
    | { kind: 'thinking'; text: string }
    | { kind: 'tool_use'; id: string; name: string; input: unknown }
    | { kind: 'tool_result'; toolUseId: string; content: string; isError: boolean }
    | { kind: 'image' };

export type TranscriptMessage = {
    uuid: string;
    role: 'user' | 'assistant' | 'system';
    /** Set for messages produced inside a subagent. */
    parentToolUseId: string | null;
    blocks: TranscriptBlock[];
};

// ─── Artifacts ──────────────────────────────────────────────────────────────

export type ArtifactEntry = {
    url: string;
    title: string;
    owner: 'mine' | 'shared' | 'unknown';
    description?: string | undefined;
    /** "updated" date as reported by claude.ai, when known (YYYY-MM-DD). */
    updatedAt?: string | undefined;
    /** Last time a hook capture saw this artifact (ISO). */
    lastSeenAt: string;
    source: 'list' | 'publish' | 'manual';
};

export type ArtifactWithFeatures = ArtifactEntry & { features: string[]; suggestedFeatures: string[] };

// ─── Feature overview ───────────────────────────────────────────────────────

export type FeatureTicket = TicketSummary & {
    /** Local doc paths whose file name carries this ticket key. */
    docs: string[];
    sessionCount: number;
    /**
     * Why the ticket belongs to the feature: under the epic (child or sub-task), listed in `extraTickets`,
     * or named by a local doc file (PRD/ABC-126.md).
     */
    origin: 'epic' | 'extra' | 'doc';
};

export type FeatureDetail = {
    feature: Feature;
    epic?: TicketDetail | undefined;
    tickets: FeatureTicket[];
    progress: Progress;
    docs: DocEntry[];
    /** Content of CONTEXT.md (or README.md) when the folder has one. */
    context?: DocContent | undefined;
    sessions: SessionSummary[];
    artifacts: ArtifactEntry[];
    artifactSuggestions: ArtifactEntry[];
    jiraError?: string | undefined;
    folderError?: string | undefined;
};

// ─── Settings / health ──────────────────────────────────────────────────────

/** A part of AIDesk the user can turn off in Settings. */
export type AppModule = 'jira' | 'github' | 'features' | 'artifacts';

export type AppConfigDto = {
    port: number;
    featuresRoot: string;
    jira: {
        siteUrl: string;
        email: string;
        authMode: 'scoped' | 'classic';
        cloudId?: string | undefined;
        keychainService: string;
    };
    statusPatterns: { done: string; doing: string };
    claudeExecutable?: string | undefined;
    openBrowser: boolean;
    roles: Record<AgentRole, { model: AgentModel; effort: AgentEffort }>;
    proactiveDispatcher: boolean;
    modules: Record<AppModule, boolean>;
};

/** Facts about the machine the web app needs, e.g. to turn `~/…` into an absolute path. */
export type HostDto = { homeDir: string };

export type HealthDto = {
    dataDir: string;
    jira: { ok: boolean; user?: string | undefined; error?: string | undefined };
    artifactHookInstalled: boolean;
    syncSkillInstalled: boolean;
    featuresMcpRegistered: boolean;
    /** Setup commands to copy, pointing at the folder this server runs from. */
    featuresMcpCommand: string;
    hookCommand: string;
    skillLinkCommand: string;
    artifactCount: number;
    lastArtifactCapture?: string | undefined;
};

// ─── Agents: the dispatcher and its workers ─────────────────────────────────

export type AgentModel = 'default' | 'fable' | 'opus' | 'sonnet' | 'haiku';
export type AgentEffort = 'low' | 'medium' | 'high';
export type AgentRole = 'orchestrator' | 'split' | 'worker' | 'brief';

/** `stopped`: no process. A worker resumes when it receives a message. */
export type AgentState = 'starting' | 'idle' | 'running' | 'requires_action' | 'stopped' | 'error';

/** The Général orchestrator. A project's orchestrator is `dispatcher:<slug>` (`dispatcherId`). */
export const DISPATCHER_ID = 'dispatcher';

export type DispatcherId = typeof DISPATCHER_ID | `${typeof DISPATCHER_ID}:${string}`;

export const dispatcherId = (project?: string): DispatcherId => (project ? `${DISPATCHER_ID}:${project}` : DISPATCHER_ID);

/** First line of the message that brings worker events to the dispatcher: the Desk shows it apart from yours. */
export const WORKER_EVENTS_MARK = '[événements]';

/** A permission prompt waiting for you, summarised for the board. */
export type PendingPrompt = {
    requestId: string;
    toolName: string;
    /** One line: the command, the file path, the question… */
    summary: string;
    /** AskUserQuestion / ExitPlanMode need the full worker view to answer. */
    needsWorkerView: boolean;
};

export type WorkerInfo = {
    kind: 'worker';
    id: string;
    sessionId?: string | undefined;
    title: string;
    /** The brief the worker was started with. */
    task?: string | undefined;
    cwd: string;
    /** GitHub `owner/name` of the folder's origin remote: what a bare `#123` refers to. */
    repo?: string | undefined;
    featureSlug?: string | undefined;
    ticketKeys: string[];
    model: AgentModel;
    effort?: AgentEffort | undefined;
    createdBy: 'dispatcher' | 'user';
    state: AgentState;
    pendingPrompts: PendingPrompt[];
    /** Last assistant text, truncated: what the worker said last. */
    lastText?: string | undefined;
    costUsd: number;
    createdAt: number;
    lastActivity: number;
};

export type DispatcherInfo = {
    kind: 'dispatcher';
    id: DispatcherId;
    sessionId?: string | undefined;
    model: AgentModel;
    state: AgentState;
    lastActivity: number;
};

export type AgentInfo = WorkerInfo | DispatcherInfo;

export type ResumeWorkerInput = { sessionId: string; model?: AgentModel | undefined; effort?: AgentEffort | undefined };

export type PermissionDecision = 'allow' | 'allow_always' | 'deny';

/** Normalised events streamed for an agent. The server replays them to late subscribers. */
export type AgentEvent =
    | { kind: 'info'; info: AgentInfo }
    | { kind: 'history'; messages: TranscriptMessage[] }
    | { kind: 'user'; id: string; text: string }
    | { kind: 'assistant_delta'; messageId: string; text: string }
    | { kind: 'assistant'; messageId: string; parentToolUseId: string | null; blocks: TranscriptBlock[] }
    | { kind: 'tool_result'; parentToolUseId: string | null; toolUseId: string; content: string; isError: boolean }
    | {
          kind: 'permission_request';
          requestId: string;
          toolName: string;
          input: unknown;
          reason?: string | undefined;
          canAlwaysAllow: boolean;
      }
    | { kind: 'permission_resolved'; requestId: string; decision: PermissionDecision }
    | { kind: 'result'; isError: boolean; text?: string | undefined; costUsd?: number | undefined; durationMs?: number | undefined }
    | { kind: 'notice'; level: 'info' | 'warning' | 'error'; text: string };

export type WsClientMessage =
    | { type: 'subscribe'; agentId: string }
    | { type: 'unsubscribe'; agentId: string }
    | { type: 'send'; agentId: string; text: string }
    | {
          type: 'permission';
          agentId: string;
          requestId: string;
          decision: PermissionDecision;
          /** AskUserQuestion only: question text → chosen label (multi-select: comma-separated). */
          answers?: Record<string, string> | undefined;
      }
    | { type: 'interrupt'; agentId: string };

export type WsServerMessage =
    | { type: 'event'; agentId: string; seq: number; event: AgentEvent }
    /** The whole workers board, pushed to every connection on each change. */
    | { type: 'workers'; workers: WorkerInfo[] }
    | { type: 'error'; agentId?: string | undefined; message: string };

// ─── Ticket plan ────────────────────────────────────────────────────────────

export type PlanStatus = 'queued' | 'running' | 'done' | 'blocked';

/** A ticket of the orchestrator's plan (`~/.hive-desk/plan.json`). */
export type PlannedTicket = {
    ticket: string;
    /** Branch the worktree starts from. Absent: the branch the project root is on. */
    base?: string | undefined;
    branch: string;
    title?: string | undefined;
    /** Tickets that must be `done` before this one can start. */
    after: string[];
    status: PlanStatus;
    workerId?: string | undefined;
    note?: string | undefined;
};

export type PlanDto = {
    entries: PlannedTicket[];
    /** Queued tickets whose dependencies are all done, in plan order. */
    canStart: string[];
};

// ─── Claude plan usage ──────────────────────────────────────────────────────

export type UsageWindow = {
    /** Percentage of the window used, 0-100. */
    utilization: number;
    /** ISO timestamp when the window resets. */
    resetsAt?: string | undefined;
};

export type UsageDto = {
    /** False for API-key or third-party sessions, or when the experimental SDK call is gone. */
    available: boolean;
    plan?: string | undefined;
    fiveHour?: UsageWindow | undefined;
    sevenDay?: UsageWindow | undefined;
    fetchedAt: string;
    error?: string | undefined;
};

// ─── Worker quick view ──────────────────────────────────────────────────────

/** Exact facts read from a worker's transcript (no model involved). */
export type WorkerFacts = {
    /** The worker's last answer in the main thread, in full (markdown). */
    lastAnswer?: string | undefined;
    /** Paths written by Edit / Write / MultiEdit / NotebookEdit, in first-touched order. */
    filesChanged: string[];
    /** The most recent shell commands, newest last. */
    recentCommands: string[];
    commandCount: number;
    toolCallCount: number;
    errorCount: number;
    userMessageCount: number;
};

export type WorkerBrief = {
    markdown: string;
    generatedAt: string;
    model: string;
    costUsd?: number | undefined;
};

export type WorkerQuickView = {
    worker: WorkerInfo;
    facts: WorkerFacts;
    brief?: WorkerBrief | undefined;
    /** The worker did something since the brief (or there is no brief yet). */
    stale: boolean;
    /** A brief is being written right now. */
    writing: boolean;
};

// ─── My tickets ─────────────────────────────────────────────────────────────

/** An open ticket assigned to you, with the AIDesk features that own it. */
export type MyTicket = TicketSummary & { features: string[] };

export type MyTicketsDto = {
    tickets: MyTicket[];
    fetchedAt: string;
    jiraError?: string | undefined;
};

// ─── My PRs ─────────────────────────────────────────────────────────────────

/** `behind`: the base moved on, the branch needs a rebase. `blocked`: no conflict, but branch protection (reviews, required checks) holds it. */
export type PrMergeState = 'mergeable' | 'conflicts' | 'behind' | 'blocked' | 'unknown';

export type PrReviewState = 'approved' | 'changes_requested' | 'review_required' | 'none';

export type PrCiState = 'success' | 'failure' | 'pending' | 'none';

/** An open pull request you authored or are assigned to. */
export type MyPr = {
    /** GitHub `owner/name`. */
    repo: string;
    number: number;
    title: string;
    url: string;
    author: string;
    /** Assigned to you, written by someone else. */
    assignedOnly: boolean;
    draft: boolean;
    baseBranch: string;
    headBranch: string;
    updatedAt: string;
    merge: PrMergeState;
    review: PrReviewState;
    reviewCount: number;
    /** Reviewers asked who have not answered yet. */
    pendingReviewers: number;
    comments: number;
    unresolvedThreads: number;
    ci: PrCiState;
    failedChecks: string[];
    /** A finished GitHub Actions run has failed jobs: "Restart failed checks" has something to rerun. */
    canRerun: boolean;
};

export type MyPrsDto = {
    prs: MyPr[];
    fetchedAt: string;
    /** gh missing, not logged in, or GitHub unreachable. */
    ghError?: string | undefined;
};

/** Ids of the workflow runs whose failed jobs were restarted, and the runs that refused. */
export type RerunFailedDto = { restarted: number[]; errors: string[] };
