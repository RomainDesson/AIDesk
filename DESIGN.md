# AIDesk design

AIDesk is a local web app for your Claude Code work. You talk to one orchestrator per project. It splits a task into tickets, starts one worker per ticket, and tells you when a worker needs you. This file says how it is built and why.

## What it is

- A Node server on `127.0.0.1` and a React UI in the browser. Everything runs on your machine.
- The workers are real Claude Code sessions, run through the Agent SDK. They load your `~/.claude` setup.
- The orchestrator is a Claude agent that cannot work. It has no file or shell tools, only the in-process `hive` tools: start, message and stop workers, manage tickets and the plan, read your Jira tickets and PRs.
- The user decides, the agents execute. Anything that needs a decision of yours reaches the **Needs you** section.

## Parts

### Orchestrators, one per project

- A project is a local git repo: `{ slug, name, root, tickets: 'jira' | 'local', jiraKeys?, delivery: 'pr' | 'merge', setupCommand? }`, stored in `projects.json`.
- Each project has its own orchestrator, with its own conversation, plan and workers. `General` is the orchestrator for requests outside any project.
- An orchestrator starts at its first message or event, and starts a new conversation each day, so its history stays short.
- A folder belongs to a project when it is the root, below it, or in `<root>.worktrees/`.
- In a project, `list_workers` lists only its workers. A tool that targets a worker of another project refuses and names that project.
- Ticket tools (`split_task`, `start_ticket`, `finish_ticket`, `create_ticket`) exist only in a project's orchestrator, because they need the project folder.

Why one per project:
- One conversation for every project mixes contexts. "The test is wrong" no longer says which project, and events wake the wrong orchestrator.
- A smaller context costs less per turn, and an idle orchestrator costs nothing.
- The sidebar and the shared board already give one screen. They do not need one conversation.

### Workers and Needs you

- One worker per ticket, in its own git worktree. At most 3 run at once, and two tickets that touch the same files run one after the other. These are rules of the prompt, not checks in the code.
- A worker runs in auto mode: the classifier approves safe calls, and the rest reaches the board.
- A worker asks a decision with `AskUserQuestion` instead of ending its turn on a question. Otherwise the board would class it as "Replied" and nobody would see it.
- The orchestrator answers execution questions (the answer is in the ticket or the spec). It never answers a decision for you. What it sends a worker starts with `[orchestrateur]`, and the worker prompt says a decision from the user's list comes only from the user.
- Workers and Needs you are one board for all projects. Each card shows its project.
- The board survives a restart (`workers.json`). A worker that was active less than an hour ago resumes with a message. A worker whose session Claude Code erased is dismissed.

### Tickets

- `start_ticket(ticket, branch, base?, brief?, model?)` runs `git worktree add <root>.worktrees/<KEY> -b <branch> <base>`. The base is the one given, else the branch the project folder is on.
- If the project has a `setupCommand`, it runs in the new worktree. If it fails or takes more than 10 minutes, no worker starts, and the worktree stays for you to look at.
- The ticket brief tells the worker to read the ticket, follow the "Development workflow" of your `~/.claude/CLAUDE.md`, commit when green, and not push or open a PR unless asked. The workflow stays yours, in `~/.claude`. It is not copied into the app.
- `split_task` starts a worker (model Opus) that reads the spec and the code, proposes tickets and discusses them through `AskUserQuestion`. In a Jira project it creates the Jira tickets after your go. In a local project it only ends with the list, and the orchestrator creates the tickets after you agree.
- `finish_ticket` refuses a working worker, removes the worktree and the worker, and sets the plan entry (and a local ticket) to `done`.

### Local tickets

- One markdown file per ticket: `<data>/tickets/<project>/<KEY>.md`, with a header (title, state `todo` / `doing` / `done`, date) and a free body.
- They live outside your repos, so the repos stay clean.
- Keys are `<PREFIX>-<n>`, numbered after the highest existing key. The prefix is the initials of the slug, or the whole slug in capitals, so a key always looks like a ticket key.

### Delivery: `pr` or `merge`

- `pr`: the worker commits and stops.
- `merge`: the worker rebases on the base branch and stops. `finish_ticket` then merges with `git merge --ff-only`, in code. It refuses if it cannot fast-forward or if the project folder has local changes.
- The model never merges: it is safer and checkable. AIDesk never pushes.

### Modules

- `jira`, `github`, `features` and `artifacts` can each be turned off in Settings. All are on by default.
- A module that is off loses its pages, its API routes, its orchestrator tools, its prompt lines and, for `features`, the workers' MCP server.
- This serves two uses with one app: pro (Jira, GitHub, features) and personal (local tickets, no Jira).
- The pages follow on Save. The orchestrator follows at its next "New conversation".
- `mcp-jira` is optional. Code that needs it loads it on first use, so everything else works without it.

### Jira, GitHub, features, artifacts

- **Jira**: the token stays in the macOS Keychain and is only sent to Atlassian. The site and email are in `config.json`. The site is empty by default, and Settings asks for it. Status names map to todo / doing / done by configurable patterns.
- **My PRs**: through the `gh` CLI, already logged in. One GraphQL call gets everything. CI state counts only the latest run of each workflow and the latest attempt of each job. "Restart failed checks" reruns only finished, current runs, after re-reading them from GitHub.
- **Features**: a feature is a Jira epic plus a local docs folder, linked artifacts and sessions. The registry is `features.json`. A `features` MCP server (stdio) gives the same view to workers and to your terminal sessions.
- **Artifacts**: headless agents have no Artifact tool. A `PostToolUse` hook captures the results of interactive sessions into `artifacts.json`, and a sync skill runs an Artifact `list`.
- **Sessions**: read through the Agent SDK, not by parsing JSONL.

### Models per role

| Role | Model | Effort | Why |
|---|---|---|---|
| Orchestrator | Sonnet | medium | Routing and reacting are cheap |
| Split | Opus | high | Designing tickets is where quality pays |
| Worker | Sonnet | medium | Implementation, with tests to keep it honest |
| Brief | Haiku | low | A short summary |

- The orchestrator can start a worker with a stronger model for a ticket the split marked complex, or after a repeated failure.
- The brief in a worker's panel is a separate one-shot call (no tools, not a session), written on open only if the worker did something since the last one. It is cached in `briefs.json`.

### Events and the plan

- When a worker finishes its turn, waits for you, fails or stops unexpectedly, the orchestrator gets a short event, shown as a `◆` line on the Desk.
- Events are grouped over 20 seconds, so a burst costs one turn. They queue while the orchestrator is in a turn. A stop you asked for gives no event.
- Events go to the orchestrator of the project that holds the worker's folder, or to `General`. "Proactive orchestrator" in Settings turns this off.
- The plan (`plan.json`, `plans/<slug>.json`) lists the tickets with a state (`queued`, `running`, `done`, `blocked`) and `after`, the tickets to finish first. The orchestrator starts a ticket when its dependencies are done. The plan survives a restart.

### Brain

- `brain/` holds the shared Claude Code setup that workers rely on: general rules, the `test-writer` agent, the `walkthrough` skill, the `tdd` command, a status line, a theme and a settings template.
- INSTALL.md links these files into `~/.claude`. They are linked, not copied, so a rule changed in the repo changes everywhere.
- The orchestrator reads the "Decisions that need the user" section of `~/.claude/CLAUDE.md` and puts it in its prompt. It runs without settings files, so it could not read the list otherwise. Without that section, a doubtful question is a decision.

## Security

- The server binds `127.0.0.1` only.
- Each request needs a `Host` of `127.0.0.1:<port>` or `localhost:<port>` (against DNS rebinding). A sent `Origin` must be the same origin.
- `/api` and `/ws` need an HttpOnly `SameSite=Strict` cookie, set once through `/auth?token=…`. The link is printed at start.
- Feature doc reads stay inside the feature folder (realpath check).
- Markdown is rendered without raw HTML.
- Commands run with `execFile` and arguments, never through a shell, except a project's own setup command.

## Other decisions

| Decision | Why |
|---|---|
| Stack: React 18, TypeScript strict, Vite 6, React Query; Node, Hono, `ws`, run with `tsx` | No server build step. Vite 6 because Vite 7 needs Node 22.12 |
| `npm`, not `pnpm` | The pnpm shipped with corepack crashes on Node 22.11 |
| Tests with `node:test` through tsx, no React component tooling | Logic goes in pure modules that are tested apart |
| Storage: JSON files in the data folder, written atomically (temp file, then rename). No database | Simple, readable, nothing to run |
| Data folder: `~/.hive-desk` if it exists, else `~/.aidesk` | An existing install keeps its data and nothing moves. `AIDESK_HOME` overrides both |
| Usage meter from the Agent SDK's `/usage` data. It is an experimental API, so the SDK version is pinned | It is the official source. If it fails, the meter says "Usage unavailable" |
| Terminal look: monospace font, ANSI palette, ASCII rules, state glyphs | The app should feel like the terminal where you already work |
| A guide for an AI (INSTALL.md) | A fresh machine can be installed by Claude Code, for pro or personal use, with or without Jira |
