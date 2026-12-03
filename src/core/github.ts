import { execFile } from 'node:child_process';

import type { MyPr, MyPrsDto, PrCiState, PrMergeState, PrReviewState, RerunFailedDto } from '../shared/types.ts';

/** Runs `gh` with these arguments (never through a shell) and resolves with its stdout. */
export type RunGh = (args: string[]) => Promise<string>;

/** Short: CI states move fast. It mostly shares one GitHub call between the sidebar, the page and a refresh. */
const CACHE_TTL_MS = 20_000;
const GH_TIMEOUT_MS = 30_000;
/** Per search. More open PRs than this would not fit on one screen anyway. */
const MAX_PRS = 50;

/** `owner/name` as GitHub allows them. Nothing starts with `-`, so gh cannot read it as a flag. */
export const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;

/** Conclusions GitHub counts as a red CI. */
const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ACTION_REQUIRED']);
/** What `gh run rerun --failed` restarts. `ACTION_REQUIRED` waits for an approval instead. */
const RERUNNABLE = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE']);

type CheckRunNode = {
    __typename: 'CheckRun';
    databaseId: number;
    name: string;
    status: string;
    conclusion: string | null;
    checkSuite: { status: string; workflowRun: { databaseId: number; workflow: { databaseId: number } } | null } | null;
};

type CheckNode = CheckRunNode | { __typename: 'StatusContext'; context: string; state: string };

type ChecksNode = {
    commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: CheckNode[] } } | null } }[] };
};

export type PrNode = ChecksNode & {
    number: number;
    title: string;
    url: string;
    isDraft: boolean;
    baseRefName: string;
    headRefName: string;
    updatedAt: string;
    repository: { nameWithOwner: string };
    author: { login: string } | null;
    mergeable: string;
    mergeStateStatus: string;
    reviewDecision: string | null;
    reviews: { totalCount: number };
    reviewRequests: { totalCount: number };
    comments: { totalCount: number };
    reviewThreads: { nodes: { isResolved: boolean }[] };
};

const CHECKS_FRAGMENT = `fragment checks on PullRequest {
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { databaseId name status conclusion checkSuite { status workflowRun { databaseId workflow { databaseId } } } }
    ... on StatusContext { context state }
  } } } } } }
}`;

const MY_PRS_QUERY = `query($authored: String!, $assigned: String!) {
  authored: search(query: $authored, type: ISSUE, first: ${MAX_PRS}) { nodes { ...pr } }
  assigned: search(query: $assigned, type: ISSUE, first: ${MAX_PRS}) { nodes { ...pr } }
}
fragment pr on PullRequest {
  number title url isDraft baseRefName headRefName updatedAt
  repository { nameWithOwner }
  author { login }
  mergeable mergeStateStatus reviewDecision
  reviews { totalCount }
  reviewRequests { totalCount }
  comments { totalCount }
  reviewThreads(first: 100) { nodes { isResolved } }
  ...checks
}
${CHECKS_FRAGMENT}`;

const PR_CHECKS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { ...checks } }
}
${CHECKS_FRAGMENT}`;

const OPEN_PRS = 'is:pr is:open archived:false';

class GhError extends Error {
    constructor(
        message: string,
        /** gh exits 1 on a GraphQL error but still prints the partial answer. */
        readonly stdout = '',
    ) {
        super(message);
    }
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const describeFailure = (error: { code?: unknown; killed?: boolean | undefined; message: string }, stderr: string) => {
    if (error.code === 'ENOENT') {
        return 'GitHub CLI (gh) not found. Install it (brew install gh), run `gh auth login`, then refresh.';
    }
    if (/gh auth login|not logged in|HTTP 401|bad credentials/i.test(stderr)) {
        return 'gh is not logged in. Run `gh auth login` in a terminal, then refresh.';
    }
    if (error.killed) {
        return `gh did not answer within ${GH_TIMEOUT_MS / 1000} s.`;
    }
    return stderr.trim().split('\n').find(Boolean) ?? error.message;
};

export const runGh: RunGh = (args) =>
    new Promise((resolve, reject) => {
        execFile(
            'gh',
            args,
            {
                timeout: GH_TIMEOUT_MS,
                maxBuffer: 16 * 1024 * 1024,
                env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
            },
            (error, stdout, stderr) => (error ? reject(new GhError(describeFailure(error, stderr), stdout)) : resolve(stdout)),
        );
    });

/** Strings go through `-f` (taken as is); `-F` would read a value starting with `@` as a file. */
const graphql = async <T>(run: RunGh, query: string, variables: Record<string, string | number>): Promise<T> => {
    const args = [
        'api',
        'graphql',
        '-f',
        `query=${query}`,
        ...Object.entries(variables).flatMap(([name, value]) => [typeof value === 'number' ? '-F' : '-f', `${name}=${value}`]),
    ];
    const stdout = await run(args).catch((error: unknown) => {
        if (error instanceof GhError && error.stdout.trim()) {
            return error.stdout;
        }
        throw error;
    });
    const payload = JSON.parse(stdout) as { data?: T | null; errors?: { message: string }[] };
    if (!payload.data) {
        throw new Error(payload.errors?.[0]?.message ?? 'GitHub sent an empty answer');
    }
    return payload.data;
};

export const isPrRef = (repo: string, number: number) => GITHUB_REPO.test(repo) && Number.isSafeInteger(number) && number > 0;

/**
 * The checks that tell the PR's state today. A workflow triggered again on the same commit (label, concurrency
 * group) leaves older runs behind, often cancelled: only its latest run counts, as in the Actions tab, and
 * only the latest attempt of each of its jobs.
 */
const currentChecks = (pr: ChecksNode): CheckNode[] => {
    const checks = pr.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
    const runOf = (check: CheckNode) => (check.__typename === 'CheckRun' ? (check.checkSuite?.workflowRun ?? undefined) : undefined);
    const latestRun = new Map<number, number>();
    const latestJob = new Map<string, number>();
    const keep = <K>(map: Map<K, number>, key: K, id: number) => map.set(key, Math.max(map.get(key) ?? 0, id));
    checks.forEach((check) => {
        const run = runOf(check);
        if (run && check.__typename === 'CheckRun') {
            keep(latestRun, run.workflow.databaseId, run.databaseId);
            keep(latestJob, `${run.databaseId}:${check.name}`, check.databaseId);
        }
    });
    return checks.filter((check) => {
        const run = runOf(check);
        return (
            !run ||
            check.__typename !== 'CheckRun' ||
            (latestRun.get(run.workflow.databaseId) === run.databaseId && latestJob.get(`${run.databaseId}:${check.name}`) === check.databaseId)
        );
    });
};

const isFailed = (check: CheckNode) =>
    check.__typename === 'CheckRun' ? check.conclusion !== null && FAILED.has(check.conclusion) : check.state === 'FAILURE' || check.state === 'ERROR';

const isRunning = (check: CheckNode) =>
    check.__typename === 'CheckRun' ? check.status !== 'COMPLETED' : check.state === 'PENDING' || check.state === 'EXPECTED';

export const mergeStateOf = ({ mergeable, mergeStateStatus }: Pick<PrNode, 'mergeable' | 'mergeStateStatus'>): PrMergeState => {
    if (mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY') {
        return 'conflicts';
    }
    if (mergeStateStatus === 'BEHIND') {
        return 'behind';
    }
    if (mergeStateStatus === 'BLOCKED') {
        return 'blocked';
    }
    // GitHub computes mergeability lazily: UNKNOWN until it has, usually a few seconds.
    return mergeable === 'MERGEABLE' ? 'mergeable' : 'unknown';
};

/** Not GitHub's rollup state: it still counts the superseded runs. */
const ciStateOf = (checks: CheckNode[]): PrCiState => {
    if (checks.length === 0) {
        return 'none';
    }
    if (checks.some(isFailed)) {
        return 'failure';
    }
    return checks.some(isRunning) ? 'pending' : 'success';
};

const failedCheckNames = (checks: CheckNode[]) => [
    ...new Set(checks.filter(isFailed).map((check) => (check.__typename === 'CheckRun' ? check.name : check.context))),
];

/** Latest GitHub Actions runs with failed jobs that are over: a run still going cannot be rerun. */
export const failedRunIds = (pr: ChecksNode) => [
    ...new Set(
        currentChecks(pr).flatMap((check) =>
            check.__typename === 'CheckRun' &&
            check.conclusion &&
            RERUNNABLE.has(check.conclusion) &&
            check.checkSuite?.status === 'COMPLETED' &&
            check.checkSuite.workflowRun
                ? [check.checkSuite.workflowRun.databaseId]
                : [],
        ),
    ),
];

const REVIEW: Record<string, PrReviewState> = {
    APPROVED: 'approved',
    CHANGES_REQUESTED: 'changes_requested',
    REVIEW_REQUIRED: 'review_required',
};

export const toMyPr = (pr: PrNode, assignedOnly: boolean): MyPr => {
    const checks = currentChecks(pr);
    return {
        repo: pr.repository.nameWithOwner,
        number: pr.number,
        title: pr.title,
        url: pr.url,
        author: pr.author?.login ?? 'ghost',
        assignedOnly,
        draft: pr.isDraft,
        baseBranch: pr.baseRefName,
        headBranch: pr.headRefName,
        updatedAt: pr.updatedAt,
        merge: mergeStateOf(pr),
        review: REVIEW[pr.reviewDecision ?? ''] ?? 'none',
        reviewCount: pr.reviews.totalCount,
        pendingReviewers: pr.reviewRequests.totalCount,
        comments: pr.comments.totalCount,
        unresolvedThreads: pr.reviewThreads.nodes.filter((thread) => !thread.isResolved).length,
        ci: ciStateOf(checks),
        failedChecks: failedCheckNames(checks),
        canRerun: failedRunIds(pr).length > 0,
    };
};

/** Search hits the token cannot read come back as empty objects. */
const isPr = (node: Partial<PrNode>): node is PrNode => typeof node.number === 'number' && node.repository !== undefined;

export type GithubService = {
    /** Open PRs you authored or are assigned to, most recently updated first. Never throws: failures land in `ghError`. */
    myPrs: (refresh?: boolean) => Promise<MyPrsDto>;
    /** Reruns the failed jobs of the PR's finished GitHub Actions runs. Only for a PR `myPrs` lists. */
    rerunFailedChecks: (repo: string, number: number) => Promise<RerunFailedDto>;
};

export const createGithubService = (run: RunGh = runGh): GithubService => {
    let cached: { at: number; value: Promise<MyPrsDto> } | undefined;

    const load = async (): Promise<MyPrsDto> => {
        const fetchedAt = new Date().toISOString();
        try {
            const data = await graphql<{ authored: { nodes: Partial<PrNode>[] }; assigned: { nodes: Partial<PrNode>[] } }>(run, MY_PRS_QUERY, {
                authored: `${OPEN_PRS} author:@me`,
                assigned: `${OPEN_PRS} assignee:@me`,
            });
            const prs = new Map<string, MyPr>();
            data.authored.nodes.filter(isPr).forEach((pr) => prs.set(pr.url, toMyPr(pr, false)));
            data.assigned.nodes.filter(isPr).forEach((pr) => {
                if (!prs.has(pr.url)) {
                    prs.set(pr.url, toMyPr(pr, true));
                }
            });
            return { prs: [...prs.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), fetchedAt };
        } catch (error) {
            return { prs: [], fetchedAt, ghError: errorMessage(error) };
        }
    };

    const myPrs = (refresh = false) => {
        if (!cached || refresh || Date.now() - cached.at >= CACHE_TTL_MS) {
            const entry = { at: Date.now(), value: load() };
            void entry.value.then(({ ghError }) => {
                // Never keep a failure: the next call retries.
                if (ghError && cached === entry) {
                    cached = undefined;
                }
            });
            cached = entry;
        }
        return cached.value;
    };

    const rerunFailedChecks = async (repo: string, number: number): Promise<RerunFailedDto> => {
        if (!isPrRef(repo, number)) {
            throw new Error('Expected a GitHub owner/name and a PR number');
        }
        const { prs, ghError } = await myPrs();
        if (ghError) {
            throw new Error(ghError);
        }
        if (!prs.some((pr) => pr.repo === repo && pr.number === number)) {
            throw new Error(`${repo}#${number} is not one of your open PRs`);
        }
        // Fresh checks, not the cached list: a run may have been restarted since.
        const [owner = '', name = ''] = repo.split('/');
        const data = await graphql<{ repository: { pullRequest: ChecksNode | null } | null }>(run, PR_CHECKS_QUERY, { owner, name, number });
        const pr = data.repository?.pullRequest;
        if (!pr) {
            throw new Error(`${repo}#${number} not found on GitHub`);
        }
        const runIds = failedRunIds(pr);
        if (runIds.length === 0) {
            throw new Error('Nothing to restart: no finished GitHub Actions run has failed jobs.');
        }
        const results = await Promise.allSettled(runIds.map((id) => run(['run', 'rerun', String(id), '--failed', '--repo', repo])));
        cached = undefined;
        return {
            restarted: runIds.filter((_, index) => results[index]?.status === 'fulfilled'),
            errors: results.flatMap((result, index) => (result.status === 'rejected' ? [`run ${runIds[index]}: ${errorMessage(result.reason)}`] : [])),
        };
    };

    return { myPrs, rerunFailedChecks };
};
