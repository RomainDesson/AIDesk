import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AppConfig } from '../../core/config.ts';
import type { Project } from '../../core/projects.ts';
import type { Feature } from '../../shared/types.ts';
import { dispatcherPrompt, splitBrief, ticketBrief, workerPrompt } from './prompts.ts';

/** The body of a `# <title>` section, empty when the prompt has no such section. */
const section = (prompt: string, title: string) => prompt.split(/^# /m).find((part) => part.startsWith(title)) ?? '';

/** Matches one line holding every pattern, in any order: the prompts write each rule on one line. */
const lineWith = (...patterns: RegExp[]) => new RegExp(`^${patterns.map((pattern) => `(?=.*(?:${pattern.source}))`).join('')}.*$`, 'im');

/** The closest heading above `text` and the lines down to it: how the prompt introduces `text`. */
const framingOf = (prompt: string, text: string) => {
    const lines = prompt.slice(0, prompt.indexOf(text)).split('\n');
    return lines.slice(lines.findLastIndex((line) => /^#+ /.test(line))).join('\n');
};

const allModules: AppConfig['modules'] = { jira: true, github: true, features: true, artifacts: true };

const pay: Feature = {
    slug: 'pay',
    name: 'Pay Management',
    aliases: ['PAY'],
    epic: 'ABC-5168',
    folder: '~/.claude/features/pay',
    repos: [],
    artifacts: [],
    sessions: [],
    extraTickets: [],
    archived: false,
    createdAt: '',
    updatedAt: '',
};

describe('prompts', () => {
    describe('dispatcher prompt', () => {
        it('should not mention the design gate nor the /approve-* commands', () => {
            // Given
            const featuresRoot = '~/.claude/features';

            // When
            const prompt = dispatcherPrompt({ featuresRoot, modules: allModules });

            // Then
            assert.doesNotMatch(prompt, /design gate/i);
            assert.doesNotMatch(prompt, /\/approve-/i);
        });

        it('should have a Tickets section: start_ticket, 3 workers at most, same files one after the other, never answer for the user', () => {
            // Given
            const featuresRoot = '~/.claude/features';

            // When
            const tickets = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Tickets');

            // Then
            assert.match(tickets, /start_ticket/);
            assert.match(tickets, /\b(3|three)\b[^.\n]*workers?/i);
            assert.match(tickets, /same files/i);
            assert.match(tickets, /\b(never|do not|don't) answer/i);
        });

        it('should say when to give start_ticket a model: a ticket marked complex at the split, or a repeated failure', () => {
            // Given
            const featuresRoot = '~/.claude/features';

            // When
            const tickets = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Tickets');

            // Then
            assert.match(tickets, lineWith(/start_ticket/, /\bmodel\b/, /opus/, /complex/i));
            assert.match(tickets, lineWith(/start_ticket/, /\bmodel\b/, /opus/, /(repeated|fails|failure|failed)/i));
        });

        it('should propose finish_ticket in the Tickets section', () => {
            // Given
            const featuresRoot = '~/.claude/features';

            // When
            const tickets = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Tickets');

            // Then
            assert.match(tickets, /finish_ticket/);
        });

        it('should route « découpe », « split » and « fais les tickets de » to split_task in the Tickets section', () => {
            // Given
            const featuresRoot = '~/.claude/features';

            // When
            const tickets = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Tickets');

            // Then
            assert.match(tickets, /split_task/);
            assert.match(tickets, /découpe/i);
            assert.match(tickets, /\bsplit\b/i);
            assert.match(tickets, /fais les tickets de/i);
        });

        describe('events', () => {
            it('should react in an Events section to the messages that start with [événements]', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(events, /\[événements\]/);
            });

            it('should never answer a decision from "Decisions that need the user" nor an AskUserQuestion, and surface it in one line', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(events, lineWith(/Decisions that need the user/, /AskUserQuestion/, /\b(never|do not|don't) (answer|reply)/, /\bone (short )?line\b/));
            });

            it('should answer an execution question whose answer is in the ticket or the context', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(events, lineWith(/\bexecution\b/, /\banswer/, /\bticket\b/, /\bcontext\b/));
            });

            it('should relaunch a worker once after an unexpected error or stop, and surface it when it happens again', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(
                    events,
                    lineWith(/\bunexpected/, /\berror/, /\bstop/, /\b(relaunch|restart|resume|retry)/, /\bonce\b/, /\bagain\b/, /\b(surface|report|escalate|tell)/),
                );
            });

            it('should tell the user each action it takes, one line per action', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(events, lineWith(/\b(tell|say|report)/, /\baction/, /\bone (short )?line\b/));
            });
        });

        describe('plan', () => {
            it('should fill the plan with plan_add once the user approves a split', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const prompt = dispatcherPrompt({ featuresRoot, modules: allModules });

                // Then
                assert.match(prompt, lineWith(/plan_add/, /\bsplit/, /\b(agree|approv|validat|confirm)/));
            });

            it('should check plan_status at each finished-ticket event and start what can start, 3 tickets at most', () => {
                // Given
                const featuresRoot = '~/.claude/features';

                // When
                const events = section(dispatcherPrompt({ featuresRoot, modules: allModules }), 'Events');

                // Then
                assert.match(events, lineWith(/\bfinish/, /plan_status/, /start_ticket/, /\b(3|three)\b/));
            });
        });

        describe("the user's decisions list", () => {
            it("should include the decisions list under its own heading, framed as the user's own data", () => {
                // Given
                const decisions = ['- **Customers:** an API change; a migration.', '- **Code quality:** a new dependency; a workaround (`eslint-disable`).'].join(
                    '\n',
                );

                // When
                const prompt = dispatcherPrompt({ featuresRoot: '~/.claude/features', modules: allModules, decisions });

                // Then
                assert.equal(prompt.includes(decisions), true);
                const framing = framingOf(prompt, decisions);
                assert.match(framing, /^#+ .*\bdecisions?\b/i);
                assert.match(framing, /\buser['’]s\b/i);
                assert.match(framing, /\b(data|quoted|verbatim)\b/i);
            });

            it('should keep "when in doubt, it is one" when there is no decisions list', () => {
                // Given
                const decisions = undefined;

                // When
                const prompt = dispatcherPrompt({ featuresRoot: '~/.claude/features', modules: allModules, decisions });

                // Then
                assert.match(prompt, lineWith(/Decisions that need the user/, /\bin doubt\b/, /\b(it is|it's) (one|a decision)\b/));
            });
        });

        describe('modules', () => {
            it('should not mention My tickets nor the Jira tools when jira is off', () => {
                // Given
                const modules = { ...allModules, jira: false };

                // When
                const prompt = dispatcherPrompt({ featuresRoot: '~/notes/features', modules });

                // Then
                assert.doesNotMatch(prompt, /my tickets/i);
                assert.doesNotMatch(prompt, /list_my_tickets|get_ticket|register_feature/);
            });

            it('should not mention My PRs nor list_my_prs when github is off', () => {
                // Given
                const modules = { ...allModules, github: false };

                // When
                const prompt = dispatcherPrompt({ featuresRoot: '~/notes/features', modules });

                // Then
                assert.doesNotMatch(prompt, /my PRs/i);
                assert.doesNotMatch(prompt, /list_my_prs/);
            });

            it('should not describe the features nor point to the features tools when features is off', () => {
                // Given
                const featuresRoot = '~/notes/features';
                const modules = { ...allModules, features: false };

                // When
                const prompt = dispatcherPrompt({ featuresRoot, modules });

                // Then
                assert.equal(prompt.includes(featuresRoot), false);
                assert.doesNotMatch(prompt, /list_features|get_feature|register_feature/);
            });
        });
    });

    describe('dispatcher prompt of a project', () => {
        const project: Project = { slug: 'acme', name: 'Acme App Pot', root: '/home/dev/code/acme-app', tickets: 'local', delivery: 'merge' };
        const featuresRoot = '~/.claude/features';

        it('should name the project and its folder', () => {
            // Given
            // (the project above)

            // When
            const prompt = dispatcherPrompt({ featuresRoot, modules: allModules, project });

            // Then
            assert.match(prompt, /Acme App Pot/);
            assert.match(prompt, /\/home\/dev\/code\/acme-app/);
        });

        it('should say that workers start in the project folder', () => {
            // Given
            // (the project above)

            // When
            const prompt = dispatcherPrompt({ featuresRoot, modules: allModules, project });

            // Then
            assert.match(prompt, lineWith(/workers?/i, /start/i, /\/home\/dev\/code\/acme-app/));
        });

        it('should say to create the tickets of an approved split with create_ticket, then plan_add them', () => {
            // Given
            // (the project above, whose tickets are local)

            // When
            const prompt = dispatcherPrompt({ featuresRoot, modules: allModules, project });

            // Then
            assert.match(prompt, lineWith(/create_ticket/, /\b(approv|agree|go\b)/i, /plan_add/));
        });
    });

    describe('worker prompt', () => {
        it('should tell the worker to ask the decisions of the user with AskUserQuestion', () => {
            // Given
            const title = 'Fix Pay badge tooltip';

            // When
            const prompt = workerPrompt(title, 'dispatcher', undefined, allModules);

            // Then
            assert.match(prompt, /AskUserQuestion/);
            assert.match(prompt, /Decisions that need the user/);
        });

        describe('messages from the orchestrator', () => {
            it('should say a message starting with [orchestrateur] comes from the orchestrator', () => {
                // Given
                const title = 'Fix Pay badge tooltip';

                // When
                const prompt = workerPrompt(title, 'dispatcher', undefined, allModules);

                // Then
                assert.match(prompt, lineWith(/\[orchestrateur\]/, /\b(orchestrator|dispatcher)\b/));
            });

            it('should take a decision from "Decisions that need the user" only from the user, never from the orchestrator', () => {
                // Given
                const title = 'Fix Pay badge tooltip';

                // When
                const prompt = workerPrompt(title, 'dispatcher', undefined, allModules);

                // Then
                assert.match(
                    prompt,
                    lineWith(/Decisions that need the user/, /prefix/, /AskUserQuestion/, /\bnever\b.*(\borchestrator\b|\bdispatcher\b|\[orchestrateur\])/),
                );
            });

            it('should no longer treat the messages of the dispatcher as the user', () => {
                // Given
                const title = 'Fix Pay badge tooltip';

                // When
                const prompt = workerPrompt(title, 'dispatcher', undefined, allModules);

                // Then
                assert.doesNotMatch(prompt, /\btreat\b[^.\n]*\bas the user\b/i);
            });
        });

        describe('modules', () => {
            it('should not point a worker with a feature to the features MCP when features is off', () => {
                // Given
                const modules = { ...allModules, features: false };

                // When
                const prompt = workerPrompt('Fix Pay badge tooltip', 'dispatcher', pay, modules);

                // Then
                assert.doesNotMatch(prompt, /get_feature|read_feature_doc/);
            });
        });
    });

    describe('ticket brief', () => {
        it('should point the worker to the ticket in Jira, its branch and the Development workflow, without pushing', () => {
            // Given
            const ticket = { ticket: 'ABC-123', branch: 'fix/ABC-123/pay-tooltip' };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.match(brief, /ABC-123/);
            assert.match(brief, /Jira/);
            assert.match(brief, /fix\/ABC-123\/pay-tooltip/);
            assert.match(brief, /Development workflow/);
            assert.match(brief, /~\/\.claude\/CLAUDE\.md/);
            assert.match(brief, /commit/i);
            assert.match(brief, /\b(never|do not|don't)\b[^.\n]*\bpush/i);
        });

        it('should add the brief of the user when there is one', () => {
            // Given
            const ticket = { ticket: 'ABC-123', branch: 'fix/ABC-123/pay-tooltip', brief: 'Keep the tooltip under 80 characters' };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.match(brief, /Keep the tooltip under 80 characters/);
        });
    });

    describe('ticket brief by delivery', () => {
        const local = { ticket: 'ACME-1', branch: 'feat/ACME-1/pot', file: '/home/dev/.hive-desk/tickets/acme/ACME-1.md' };

        it('should tell the worker of a merge project to rebase onto the base branch, then stop and say it is ready, without merging or pushing', () => {
            // Given
            const ticket = { ...local, delivery: 'merge' as const, baseBranch: 'develop' };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.match(brief, lineWith(/rebase/i, /develop/));
            assert.match(brief, lineWith(/ready/i, /stop/i));
            assert.doesNotMatch(brief, /ff-only/);
            assert.match(brief, /\b(never|do not|don't)\b[^.\n]*\bmerge/i);
            assert.match(brief, /\b(never|do not|don't)\b[^.\n]*\bpush/i);
        });

        it('should keep the brief as it is for a pr project, with no rebase', () => {
            // Given
            const ticket = { ...local, delivery: 'pr' as const, baseBranch: 'develop' };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.doesNotMatch(brief, /rebase/i);
            assert.match(brief, /\b(never|do not|don't)\b[^.\n]*\bpush/i);
        });
    });

    describe('ticket brief of a local ticket', () => {
        it('should tell the worker to read the ticket in its file, given by its absolute path, not in Jira', () => {
            // Given
            const file = '/home/dev/.hive-desk/tickets/acme/ACME-1.md';
            const ticket = { ticket: 'ACME-1', branch: 'feat/ACME-1/pot', file };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.match(brief, lineWith(/read/i, /\/home\/dev\/\.hive-desk\/tickets\/acme\/ACME-1\.md/));
            assert.doesNotMatch(brief, /Jira/);
        });

        it('should still point the worker to Jira for a ticket without a file', () => {
            // Given
            const ticket = { ticket: 'ABC-123', branch: 'fix/ABC-123/pay-tooltip' };

            // When
            const brief = ticketBrief(ticket);

            // Then
            assert.match(brief, /Jira/);
        });
    });

    describe('split brief', () => {
        it('should name the source, and read the spec in Jira, the features MCP and the code', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /ABC-5168/);
            assert.match(brief, /Jira/);
            assert.match(brief, /\bfeatures\b/);
            assert.match(brief, /\bcode\b/i);
        });

        it('should propose tickets with a title, acceptance criteria plus the empty, loading and error states, the files touched and an order', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /\btitle\b/i);
            assert.match(brief, /acceptance criteria/i);
            assert.match(brief, /\bempty\b/i);
            assert.match(brief, /\bloading\b/i);
            assert.match(brief, /\berror\b/i);
            assert.match(brief, /\bfiles?\b/i);
            assert.match(brief, /\border\b/i);
        });

        it('should chain two tickets that touch the same files', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /same files/i);
            assert.match(brief, /\b(chain|one after the other|depends? on|sequential)/i);
        });

        it('should discuss the tickets with the user through AskUserQuestion', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /AskUserQuestion/);
        });

        it('should create the Jira tickets only once the user agrees, with the Jira preview tools', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /\b(only after|once|until)\b[^.\n]*\b(agree|approv|go\b|confirm)/i);
            assert.match(brief, /preview/i);
        });

        it('should end with the list ready for start_ticket: ticket and branch', () => {
            // Given
            const task = { source: 'ABC-5168' };

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /start_ticket/);
            assert.match(brief, /\bbranch\b/i);
        });
    });

    describe('split brief of a local project', () => {
        const task = { source: 'Make the acme pot sticky', tickets: 'local' } as const;

        it('should end with the list of tickets, title and body each', () => {
            // Given
            // (the task above)

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, lineWith(/end/i, /list/i, /title/i, /body/i));
        });

        it('should create nothing, neither in Jira nor as files', () => {
            // Given
            // (the task above)

            // When
            const brief = splitBrief(task);

            // Then
            assert.match(brief, /(create nothing|do not create)/i);
            assert.doesNotMatch(brief, /jira_preview_create_issue|jira_confirm/);
        });
    });

    describe('neutral wording', () => {
        const forbidden = /bee hive|\bwt\b|\bversion\b|release checkout/i;
        const project: Project = { slug: 'acme', name: 'Acme App Pot', root: '/code/acme-app', tickets: 'jira', delivery: 'pr' };

        const texts: [string, string][] = [
            ['dispatcher prompt of the Général', dispatcherPrompt({ featuresRoot: '~/features', modules: allModules })],
            ['dispatcher prompt of a project', dispatcherPrompt({ featuresRoot: '~/features', modules: allModules, project })],
            ['ticket brief of a Jira ticket', ticketBrief({ ticket: 'ACME-1', branch: 'feat/ACME-1/pot' })],
            ['split brief of a Jira project', splitBrief({ source: 'Make the acme pot sticky' })],
        ];

        texts.forEach(([name, text]) => {
            it(`should not mention Bee Hive, wt, versions nor a release checkout in the ${name}`, () => {
                // Given
                // (the text above)

                // When
                const found = text.match(forbidden)?.[0];

                // Then
                assert.equal(found, undefined);
            });
        });
    });
});
