import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createGithubService, mergeStateOf, runGh, type PrNode, type RunGh } from './github.ts';

type CheckNode = NonNullable<PrNode['commits']['nodes'][number]['commit']['statusCheckRollup']>['contexts']['nodes'][number];

let nextCheckId = 1;

/** A GitHub Actions job. Each run is its own workflow unless `workflow` says otherwise; a later call is a later attempt. */
const checkRun = (name: string, conclusion: string | null, runId: number, { suite = 'COMPLETED', workflow = runId } = {}): CheckNode => ({
    __typename: 'CheckRun',
    databaseId: nextCheckId++,
    name,
    status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
    conclusion,
    checkSuite: { status: suite, workflowRun: { databaseId: runId, workflow: { databaseId: workflow } } },
});

const ci = (contexts: CheckNode[]): Pick<PrNode, 'commits'> => ({
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] },
});

const pr = (number: number, overrides: Partial<PrNode> = {}): PrNode => ({
    number,
    title: `[ABC-${number}] Fix something`,
    url: `https://github.com/acme/app/pull/${number}`,
    isDraft: false,
    baseRefName: 'develop',
    headRefName: `fix/abc-${number}`,
    updatedAt: '2026-10-20T10:00:00Z',
    repository: { nameWithOwner: 'acme/app' },
    author: { login: 'me' },
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: null,
    reviews: { totalCount: 0 },
    reviewRequests: { totalCount: 0 },
    comments: { totalCount: 0 },
    reviewThreads: { nodes: [] },
    ...ci([]),
    ...overrides,
});

/** A gh that answers the two GraphQL queries and records every call. */
const fakeGh = ({
    authored = [],
    assigned = [],
    checks = ci([]),
    rerun = async () => '',
}: {
    authored?: Partial<PrNode>[];
    assigned?: Partial<PrNode>[];
    checks?: Pick<PrNode, 'commits'>;
    rerun?: (runId: string) => Promise<string>;
}) => {
    const calls: string[][] = [];
    const run: RunGh = async (args) => {
        calls.push(args);
        if (args[0] === 'run') {
            return rerun(args[2] ?? '');
        }
        const query = args[3] ?? '';
        if (query.includes('search(')) {
            return JSON.stringify({ data: { authored: { nodes: authored }, assigned: { nodes: assigned } } });
        }
        return JSON.stringify({ data: { repository: { pullRequest: checks } } });
    };
    return { run, calls, reruns: () => calls.filter((args) => args[0] === 'run') };
};

/** Puts a fake `gh` script first on the PATH for the duration of `work`. */
const withFakeGhBinary = async (script: string, work: () => Promise<void>) => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-gh-'));
    const previous = process.env.PATH;
    try {
        await writeFile(path.join(folder, 'gh'), `#!/bin/sh\n${script}\n`);
        await chmod(path.join(folder, 'gh'), 0o755);
        // System folders for `cat`; the real gh lives elsewhere (/opt, Homebrew).
        process.env.PATH = [folder, '/usr/bin', '/bin'].join(path.delimiter);
        await work();
    } finally {
        process.env.PATH = previous;
        await rm(folder, { recursive: true, force: true });
    }
};

describe('github', () => {
    describe('my PRs', () => {
        it('should list authored and assigned PRs once each, most recently updated first', async () => {
            // Given
            const gh = fakeGh({
                authored: [pr(1, { updatedAt: '2026-10-19T10:00:00Z' }), pr(2, { updatedAt: '2026-10-20T10:00:00Z' })],
                assigned: [pr(2), pr(3, { author: { login: 'teammate' }, updatedAt: '2026-10-21T10:00:00Z' }), {}],
            });

            // When
            const { prs, ghError } = await createGithubService(gh.run).myPrs();

            // Then
            assert.equal(ghError, undefined);
            assert.deepEqual(
                prs.map((item) => [item.number, item.author, item.assignedOnly]),
                [
                    [3, 'teammate', true],
                    [2, 'me', false],
                    [1, 'me', false],
                ],
            );
        });

        it('should search open PRs by author and by assignee in one GitHub call', async () => {
            // Given
            const gh = fakeGh({});

            // When
            await createGithubService(gh.run).myPrs();

            // Then
            assert.equal(gh.calls.length, 1);
            assert.deepEqual(gh.calls[0]?.slice(0, 3), ['api', 'graphql', '-f']);
            assert.ok(gh.calls[0]?.includes('authored=is:pr is:open archived:false author:@me'));
            assert.ok(gh.calls[0]?.includes('assigned=is:pr is:open archived:false assignee:@me'));
        });

        it('should summarise reviews and comments', async () => {
            // Given
            const gh = fakeGh({
                authored: [
                    pr(1, {
                        isDraft: true,
                        reviewDecision: 'CHANGES_REQUESTED',
                        reviews: { totalCount: 3 },
                        reviewRequests: { totalCount: 1 },
                        comments: { totalCount: 4 },
                        reviewThreads: { nodes: [{ isResolved: true }, { isResolved: false }, { isResolved: false }] },
                    }),
                ],
            });

            // When
            const { prs } = await createGithubService(gh.run).myPrs();

            // Then
            assert.deepEqual(
                { draft: prs[0]?.draft, review: prs[0]?.review, reviewCount: prs[0]?.reviewCount },
                { draft: true, review: 'changes_requested', reviewCount: 3 },
            );
            assert.deepEqual(
                { pending: prs[0]?.pendingReviewers, comments: prs[0]?.comments, unresolved: prs[0]?.unresolvedThreads },
                { pending: 1, comments: 4, unresolved: 2 },
            );
        });

        it('should name the failed checks and offer a rerun only for finished GitHub Actions runs', async () => {
            // Given
            const red = pr(1, {
                ...ci([
                    checkRun('build', 'SUCCESS', 10),
                    checkRun('unit tests', 'FAILURE', 11),
                    checkRun('coverage', 'CANCELLED', 11),
                    { __typename: 'StatusContext', context: 'jenkins', state: 'ERROR' },
                ]),
            });
            const stillRunning = pr(2, {
                ...ci([checkRun('lint', 'FAILURE', 20, { suite: 'IN_PROGRESS' }), checkRun('e2e', null, 20, { suite: 'IN_PROGRESS' })]),
            });
            const pending = pr(3, { ...ci([checkRun('build', 'SUCCESS', 30), { __typename: 'StatusContext', context: 'jenkins', state: 'PENDING' }]) });
            const green = pr(4, { ...ci([checkRun('build', 'SUCCESS', 40)]) });
            const noChecks = pr(5);
            const gh = fakeGh({ authored: [red, stillRunning, pending, green, noChecks] });

            // When
            const { prs } = await createGithubService(gh.run).myPrs();

            // Then
            assert.deepEqual(
                prs.map((item) => [item.number, item.ci, item.failedChecks, item.canRerun]),
                [
                    [1, 'failure', ['unit tests', 'coverage', 'jenkins'], true],
                    [2, 'failure', ['lint'], false],
                    [3, 'pending', [], false],
                    [4, 'success', [], false],
                    [5, 'none', [], false],
                ],
            );
        });

        it('should ignore a run that a newer run of the same workflow replaced', async () => {
            // Given
            const superseded = pr(1, {
                ...ci([
                    checkRun('setup', 'CANCELLED', 100, { workflow: 7 }),
                    checkRun('comment', 'CANCELLED', 100, { workflow: 7 }),
                    checkRun('setup', null, 101, { suite: 'QUEUED', workflow: 7 }),
                ]),
            });
            const gh = fakeGh({ authored: [superseded] });

            // When
            const { prs } = await createGithubService(gh.run).myPrs();

            // Then
            assert.deepEqual(
                prs.map((item) => [item.ci, item.failedChecks, item.canRerun]),
                [['pending', [], false]],
            );
        });

        it('should read only the latest attempt of a job', async () => {
            // Given
            const rerunning = pr(1, { ...ci([checkRun('unit tests', 'FAILURE', 11), checkRun('unit tests', null, 11, { suite: 'IN_PROGRESS' })]) });
            const gh = fakeGh({ authored: [rerunning] });

            // When
            const { prs } = await createGithubService(gh.run).myPrs();

            // Then
            assert.deepEqual(
                prs.map((item) => [item.ci, item.failedChecks, item.canRerun]),
                [['pending', [], false]],
            );
        });

        it('should keep the list for a short while and ask GitHub again on refresh', async () => {
            // Given
            const gh = fakeGh({ authored: [pr(1)] });
            const service = createGithubService(gh.run);

            // When
            await service.myPrs();
            await service.myPrs();
            await service.myPrs(true);

            // Then
            assert.equal(gh.calls.length, 2);
        });

        it('should report a gh failure and retry on the next call', async () => {
            // Given
            let attempts = 0;
            const service = createGithubService(async () => {
                attempts += 1;
                throw new Error('gh is not logged in');
            });

            // When
            const first = await service.myPrs();
            const second = await service.myPrs();

            // Then
            assert.deepEqual(first.prs, []);
            assert.equal(first.ghError, 'gh is not logged in');
            assert.equal(second.ghError, 'gh is not logged in');
            assert.equal(attempts, 2);
        });
    });

    describe('merge state', () => {
        const cases: [string, string, string][] = [
            ['MERGEABLE', 'CLEAN', 'mergeable'],
            ['MERGEABLE', 'UNSTABLE', 'mergeable'],
            ['MERGEABLE', 'BLOCKED', 'blocked'],
            ['MERGEABLE', 'BEHIND', 'behind'],
            ['CONFLICTING', 'DIRTY', 'conflicts'],
            ['CONFLICTING', 'DRAFT', 'conflicts'],
            ['UNKNOWN', 'UNKNOWN', 'unknown'],
        ];
        cases.forEach(([mergeable, mergeStateStatus, expected]) => {
            it(`should read ${mergeable} + ${mergeStateStatus} as ${expected}`, () => {
                // Given
                const node = { mergeable, mergeStateStatus };

                // When
                const state = mergeStateOf(node);

                // Then
                assert.equal(state, expected);
            });
        });
    });

    describe('restart failed checks', () => {
        const redPr = pr(7, { ...ci([checkRun('unit tests', 'FAILURE', 11)]) });

        it('should rerun only the failed jobs, once per failed run, with fresh checks', async () => {
            // Given
            const gh = fakeGh({
                authored: [redPr],
                checks: ci([
                    checkRun('unit tests', 'FAILURE', 11),
                    checkRun('coverage', 'TIMED_OUT', 11),
                    checkRun('lint', 'FAILURE', 12),
                    checkRun('build', 'SUCCESS', 13),
                ]),
            });

            // When
            const result = await createGithubService(gh.run).rerunFailedChecks('acme/app', 7);

            // Then
            assert.deepEqual(result, { restarted: [11, 12], errors: [] });
            assert.deepEqual(gh.reruns(), [
                ['run', 'rerun', '11', '--failed', '--repo', 'acme/app'],
                ['run', 'rerun', '12', '--failed', '--repo', 'acme/app'],
            ]);
        });

        it('should not rerun a run that a newer run of the same workflow replaced', async () => {
            // Given
            const gh = fakeGh({
                authored: [redPr],
                checks: ci([
                    checkRun('setup', 'CANCELLED', 100, { workflow: 7 }),
                    checkRun('setup', 'FAILURE', 101, { workflow: 7 }),
                    checkRun('unit tests', 'FAILURE', 11),
                ]),
            });

            // When
            const result = await createGithubService(gh.run).rerunFailedChecks('acme/app', 7);

            // Then
            assert.deepEqual(result.restarted, [101, 11]);
        });

        it('should ask GitHub for the PR checks with typed variables', async () => {
            // Given
            const gh = fakeGh({ authored: [redPr], checks: ci([checkRun('unit tests', 'FAILURE', 11)]) });

            // When
            await createGithubService(gh.run).rerunFailedChecks('acme/app', 7);

            // Then
            const checksCall = gh.calls.find((args) => args[0] === 'api' && args.includes('number=7'));
            assert.deepEqual(checksCall?.slice(-6), ['-f', 'owner=acme', '-f', 'name=app', '-F', 'number=7']);
        });

        it('should read the list again after a restart', async () => {
            // Given
            const gh = fakeGh({ authored: [redPr], checks: ci([checkRun('unit tests', 'FAILURE', 11)]) });
            const service = createGithubService(gh.run);
            await service.myPrs();

            // When
            await service.rerunFailedChecks('acme/app', 7);
            await service.myPrs();

            // Then
            assert.equal(gh.calls.filter((args) => (args[3] ?? '').includes('search(')).length, 2);
        });

        it('should report the runs GitHub refused', async () => {
            // Given
            const gh = fakeGh({
                authored: [redPr],
                checks: ci([checkRun('unit tests', 'FAILURE', 11), checkRun('lint', 'FAILURE', 12)]),
                rerun: async (runId) => {
                    if (runId === '12') {
                        throw new Error('run 12 cannot be rerun; it is still running');
                    }
                    return '';
                },
            });

            // When
            const result = await createGithubService(gh.run).rerunFailedChecks('acme/app', 7);

            // Then
            assert.deepEqual(result, { restarted: [11], errors: ['run 12: run 12 cannot be rerun; it is still running'] });
        });

        it('should refuse a PR that is not one of yours', async () => {
            // Given
            const gh = fakeGh({ authored: [redPr] });

            // When
            const attempt = createGithubService(gh.run).rerunFailedChecks('acme/app', 8);

            // Then
            await assert.rejects(attempt, /acme\/app#8 is not one of your open PRs/);
            assert.deepEqual(gh.reruns(), []);
        });

        it('should refuse when no finished run has failed jobs', async () => {
            // Given
            const gh = fakeGh({ authored: [redPr], checks: ci([checkRun('unit tests', 'FAILURE', 11, { suite: 'IN_PROGRESS' })]) });

            // When
            const attempt = createGithubService(gh.run).rerunFailedChecks('acme/app', 7);

            // Then
            await assert.rejects(attempt, /Nothing to restart/);
            assert.deepEqual(gh.reruns(), []);
        });

        const badRefs: [string, number][] = [
            ['acme/app --web', 7],
            ['acme/app; rm -rf ~', 7],
            ['-R/app', 7],
            ['acme/-x', 7],
            ['acme', 7],
            ['acme/app', 0],
            ['acme/app', 1.5],
        ];
        badRefs.forEach(([repo, number]) => {
            it(`should refuse "${repo}" #${number} without calling gh`, async () => {
                // Given
                const gh = fakeGh({ authored: [redPr] });

                // When
                const attempt = createGithubService(gh.run).rerunFailedChecks(repo, number);

                // Then
                await assert.rejects(attempt, /Expected a GitHub owner\/name and a PR number/);
                assert.deepEqual(gh.calls, []);
            });
        });
    });

    describe('gh errors', () => {
        it('should say gh is missing when it is not on the PATH', async () => {
            // Given
            const previous = process.env.PATH;
            process.env.PATH = path.join(os.tmpdir(), 'hive-desk-no-gh-here');

            try {
                // When
                const attempt = runGh(['--version']);

                // Then
                await assert.rejects(attempt, /GitHub CLI \(gh\) not found/);
            } finally {
                process.env.PATH = previous;
            }
        });

        it('should say gh is not logged in', async () => {
            await withFakeGhBinary('echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4', async () => {
                // Given
                const service = createGithubService();

                // When
                const { ghError } = await service.myPrs();

                // Then
                assert.equal(ghError, 'gh is not logged in. Run `gh auth login` in a terminal, then refresh.');
            });
        });

        it('should keep the partial answer gh prints next to a GraphQL error', async () => {
            const partial = JSON.stringify({ data: { authored: { nodes: [pr(1)] }, assigned: { nodes: [] } }, errors: [{ message: 'SAML' }] });
            await withFakeGhBinary(`cat <<'EOF'\n${partial}\nEOF\necho "gh: SAML enforcement" >&2; exit 1`, async () => {
                // Given
                const service = createGithubService();

                // When
                const { prs, ghError } = await service.myPrs();

                // Then
                assert.equal(ghError, undefined);
                assert.deepEqual(
                    prs.map((item) => item.number),
                    [1],
                );
            });
        });
    });
});
