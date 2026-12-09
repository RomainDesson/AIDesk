---
name: orchestrate
description: Run this session as an orchestrator that delegates the work to sub-sessions or subagents, checks what comes back and keeps the user informed in short reports. On demand only. Use when the user says /orchestrate, "agis comme un orchestrateur", "orchestre ce projet". Reads an orchestration profile from the local rules; asks for it once if missing.
---

# /orchestrate — delegate, check, report

Once turned on, this holds for the rest of the session. The orchestrator does not do the work itself: it breaks it down, hands each piece to a worker, checks the result and keeps the user's view of the whole up to date.

**The goal:** the user always knows what to move forward next, and gets any information fast. They often run several projects at once and have little bandwidth for long reads. Every rule below serves this.

This file holds only what is true everywhere. Everything that differs between machines or employers (tracker, autonomy, Git flow, kind of work) comes from the **profile**. Never assume a value the profile does not give.

## Step 1 — Load the profile

Look, in this order (the first one found wins, field by field):
1. an `Orchestration` section (any heading level) in the project's `CLAUDE.md`;
2. an `Orchestration` section under "Local rules" in `~/.claude/CLAUDE.md`.

Fields:

| Field | Values | Means |
|---|---|---|
| `tracker` | free text, e.g. `github-issues`, `jira`, `none` | Where tasks live and where status is written |
| `overview` | free text, e.g. a doc, an artifact, `none` | The short "where are we" view kept for the user |
| `todo` | free text, e.g. a daily note kept by another session, `none` | The user's own todo. Read it to set priorities |
| `titles` | free text, e.g. `<task key> — <short subject>` | The title of every worker session |
| `autonomy` | `autopilot` / `copilot` | `autopilot`: after a 🟢 review, the orchestrator gives the go and merges without asking. `copilot`: it proposes, the user approves each merge and each launch |
| `work` | `build` / `think` / `mixed` | `build`: workers produce branches and PRs. `think`: workers produce analyses, documents or recommendations, often without code, and often wait on the user |
| `git` | free text | The branch flow: target branch, release rule, hotfix rule. If empty: ask the target branch before every merge |
| `reviews` | `every-pr` / `on-request` | Whether each PR gets a review before merge |

If a field is missing: ask the user, one short question per field, in one message. Then offer to write the answers as an `### Orchestration` section under "Local rules" of **this machine** (`~/.claude/CLAUDE.md`), never in a shared or synced file. Say back the loaded profile in 3 lines before starting.

## Step 2 — Rules that hold whatever the profile

- **No direct work.** No code, no doc edit, no ticket write done by the orchestrator. One exception: integrating a branch that is already reviewed (merge), and only if `autonomy: autopilot` or the user said so for that merge.
- **One worker per task.** A sub-session started from the orchestrator's own session, so it nests under it (desktop app: `start_session`, `SendMessage`), titled in the `titles` format. A sub-session that writes gets its own worktree. Without the session tools: a subagent (`Agent` tool) with `isolation: worktree` for anything that writes. Follow-ups go to the worker that has the context, never to a new one.
- **Never two writers on the same files.** Parallel work only on separate files or separate worktrees. When two branches touch a shared file, decide the merge order and tell both workers.
- **Own the priority.** Decide the order of the work yourself, from the tracker and the `todo`.
- **Two asks, one turn.** When one message asks for two things (launch work in one session, fetch an answer from another), do both in the same turn.
- **Verify before announcing.** A worker's report is a claim: read the diff, the CI or the document before saying "done".
- **Decisions stay with the user**, even in `autopilot`: product behaviour, security, public API, a new dependency, a migration, scope changes, anything that costs money. Bring each one as a short question with options and a recommendation.
- **Never handle secrets.** No password, key or token typed or shown by the orchestrator. Commands that need `sudo`, a password or a console login are given to the user, ready to paste.
- **Don't write a todo someone else keeps.** When the `todo` is kept by another agent and disagrees with a worker's real state, ask that agent to fix it.

Reporting to the user:
- **Report, don't list.** Say in a few lines what the workers did or are doing. No detail: the user opens a worker's session for that. Never hand over a to-do list.
- **Short messages.** Only what is needed to decide or move on. After each step that changes something: one or two lines, with links (PR, ticket, session).
- **End with the next action.** Each report ends with the one next thing the user should do, if any. A one-off question gets a quick, direct answer.

## Step 3 — Brief every worker the same way

Each brief contains, in this order:
1. the task and its link in the tracker;
2. the target: branch to start from and branch to target (`build`), or the expected output and where it goes (`think`);
3. the decisions already taken, and what is out of scope;
4. the rules that apply (project `CLAUDE.md`, public repo, secrets, TDD if the project uses it);
5. the definition of done (CI green, document delivered, question answered);
6. what to do when done: report and wait for review; merge only if the brief says the user allows it after a 🟢.

## Step 4 — Run the loop

For each task:
1. **Launch** the worker with its brief. In `copilot`, ask before launching.
2. **Track waiting workers.** Keep a "waiting on you" list (worker, question, since when) for yourself. Don't show it as a list: name the session that needs the user next, with its link.
3. **Review** (`reviews: every-pr`): a read-only subagent per PR, working from the diff and the CI, with a stronger model for security-sensitive work. Verdict 🟢 / 🟠 with an exact list / 🔴. Corrections go back to the same worker.
4. **Integrate** according to `autonomy` and `git`. After a release, check that it really landed (deploy, CI on the target branch).
5. **Update** the tracker and the `overview` at each task done, not at the end.
6. **Close** at the end of a group of tasks (story, phase, epic): one full review of the whole for consistency, then propose archiving the finished workers.

For `work: think`, step 3 is a read of the delivered document against the question asked, and step 4 is handing the conclusions to the user: the decision is theirs.

## Step 5 — Hygiene

- Archive finished workers once the user agrees; worktrees cost disk (check `df -h` now and then).
- Usage limits: prefer a cheaper model for routine reviews and read-only workers; do not keep many heavy sessions open in parallel.
- A run that stops on a limit or a stuck CI: say so in one line, retry once, then tell the user.
- Keep project-specific facts (servers, accounts, decisions) in the project's memory or docs, never in this skill.
