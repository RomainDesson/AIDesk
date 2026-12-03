# AIDesk

AIDesk is a local web app for your Claude Code work. You talk to an orchestrator. It splits a task into tickets, starts one worker per ticket (a real Claude Code session in its own git worktree), and tells you when a worker needs you.

It also lists your Jira tickets and features, your GitHub PRs, your Claude Code sessions and your claude.ai artifacts. Each of these is optional (see [Modules](#modules)).

Everything runs on your Mac, at `http://127.0.0.1:4317`.

Guided install: clone the repo, run `claude` in it and say "install the project". Claude follows [INSTALL.md](INSTALL.md).

## How you work with it

1. **Pick an orchestrator.** The Projects list at the bottom of the sidebar shows `General`, then one line per project. Each line opens the Desk on that orchestrator. Each one has its own conversation, its own plan and its own workers. It starts at your first message, and starts a new conversation each day. The ticket tools (split, start, finish, create) exist only in a project's orchestrator. `General` handles requests outside any project.
2. **Split.** Write "Split ABC-123 into tickets" (or give a feature name or a text). A split worker reads the spec and the code, proposes the tickets, and discusses them with you. In a Jira project, it creates the Jira tickets once you agree. In a local project, the orchestrator creates the local tickets once you agree. The tickets, their order and what must be done first go in the **Plan** panel of the Desk.
3. **Start a ticket.** Write "Start ABC-123", or "Start ABC-123 from `develop`". AIDesk creates the ticket's git worktree in `<project folder>.worktrees/ABC-123`, then starts a worker there. The base branch is optional: without it, AIDesk uses the branch the project folder is on. If the project has a setup command (for example `npm ci`), AIDesk runs it in the new worktree first. If it fails, no worker starts and the worktree stays for you to look at. The worker follows the "Development workflow" of your `~/.claude/CLAUDE.md`: tests first, then code, commit when green. At most 3 workers run at once, and two tickets that touch the same files run one after the other. When a worker finishes, the orchestrator starts the next ticket of the plan that can start.
4. **Answer in Needs you.** When a worker needs a permission or a decision, it shows in the **Needs you** section of the board. A dot also shows on its project in the sidebar. Open the worker, read the question, answer in its panel. The orchestrator answers execution questions (the answer is in the ticket or the spec). It never answers a decision for you.
5. **Close.** When the ticket is merged or done, tell the orchestrator. It offers to close it. Closing removes the worktree and the worker, sets a local ticket to `done` and the plan entry to `done`. Then the orchestrator starts what was waiting.

The orchestrator has no file or shell access. It acts only through its own tools: start, message and stop workers, manage the plan, read your tickets and PRs. The workers do the work.

### Delivery: `pr` or `merge`

Each project has a delivery mode, set on the Projects page, next to its optional setup command.

- `pr`: the worker commits on its branch and stops. It does not push or open a PR unless you ask.
- `merge`: when the tests are green and `tdd check` passes, the worker commits, rebases on the base branch and stops. When you close the ticket, AIDesk moves the base branch forward with `git merge --ff-only`. If that is not a fast-forward, or the project folder has local changes, nothing is removed and the orchestrator tells you why.

The base branch is the one given to `start_ticket`, else the one the project folder is on when the ticket starts. AIDesk never pushes, in either mode.

### Models per role

Settings has a model and an effort for each role. The defaults are chosen for cost.

| Role | Model | Effort | Used for |
|---|---|---|---|
| Orchestrator | Sonnet | medium | reacting to events, routing |
| Split | Opus | high | reading the spec and the code, designing the tickets |
| Worker | Sonnet | medium | implementing a ticket |
| Brief | Haiku | low | the summary in a worker's panel |

For a hard ticket, the orchestrator can start the worker with a stronger model such as Opus. It does so when the split marked the ticket complex, or after a repeated failure.

### Workers wake the orchestrator

When a worker finishes its turn, waits for you, fails, or stops unexpectedly, the orchestrator gets a short event, shown as a `◆` line on the Desk. Events are grouped over about 20 seconds, so a burst costs one turn. Turn this off with "Proactive orchestrator" in Settings.

## Modules

The Settings page turns four parts on or off. All are on by default. A module that is off loses its pages, its API routes, its orchestrator tools and the matching lines of the prompts.

| Module | Gives you | Needs |
|---|---|---|
| `jira` | My tickets page, Jira tools of the orchestrator | `mcp-jira`, a Jira token |
| `github` | My PRs page, restart of failed checks | `gh`, logged in |
| `features` | Features page, feature docs, the `features` MCP server | nothing |
| `artifacts` | Artifacts page, the capture hook | nothing |

The Desk, Tickets, Projects, Sessions and Settings pages are always there.

**Pro use** (Jira, GitHub, features): keep everything on. Projects use `jira` tickets, with their Jira key prefixes. Install `mcp-jira` (see below).

**Personal use**: turn off `jira` and `features`, and `github` if you do not need My PRs. Projects use `local` tickets: one markdown file per ticket, in `tickets/<project>/<KEY>.md` of the data folder, outside your repos. Keys are `<PREFIX>-<n>`. The prefix is the initials of the project slug (`acme-app` gives `AA`), or the whole slug in capitals (`acme` gives `ACME`). The Tickets page lists them, creates them and changes their state (`todo`, `doing`, `done`). Delivery `merge` fits a solo project.

A change to the modules reaches the pages when you save. The orchestrator picks it up at its next "New conversation".

## Before you start

- macOS. AIDesk reads the Jira token from the Keychain.
- Node.js 22.11 or newer: `node --version`.
- Claude Code installed and logged in (`claude` works in your terminal). Workers use your Claude login.
- Optional, for Jira: the `mcp-jira` folder (a separate project, not published yet), placed next to this repo's folder. Without it, everything installs and runs. Only Jira says "mcp-jira n'est pas installé".
- Optional, for "My PRs": the GitHub CLI, logged in (`gh auth status`). Without it, only that page shows a message.

## Install

```sh
cd ~/code                      # any folder works, the commands below assume ~/code
git clone https://github.com/RomainDesson/AIDesk.git aidesk
cd aidesk
npm install --include=dev
npm start
```

For Jira, put the `mcp-jira` folder at `~/code/mcp-jira` and run `(cd ../mcp-jira && npm install --include=dev)` before `npm install`. If you add it later, run both commands, then restart.

`npm start` builds the UI, starts the server and opens your browser, already logged in. The terminal also prints a login link like `http://127.0.0.1:4317/auth?token=…`. You need it once per browser. After that, `http://127.0.0.1:4317` is enough.

## Connect Jira (optional)

You need Jira for the `jira` module: My tickets, Jira projects and Jira features. Your API token stays in the macOS Keychain, and AIDesk never writes it to disk.

1. Create a token at <https://id.atlassian.com/manage-profile/security/api-tokens>. Pick "Create API token with scopes", app Jira, scopes `read:jira-work` and `write:jira-work`.
2. Copy it, then store it from your terminal:

    ```sh
    security add-generic-password -s mcp-jira -a <your-atlassian-email> -T /usr/bin/security -U -w "$(pbpaste)" && pbcopy < /dev/null
    ```

3. In AIDesk, open Settings and enter the same Atlassian email and your Jira site.

The Jira site is empty by default. In Settings, enter yours.

## How it uses `~/.claude`

- Workers are real Claude Code sessions, so they load your `~/.claude` setup: CLAUDE.md, skills, MCP servers and hooks.
- The workflow relies on the `test-writer` agent, the `tdd` command and the "Development workflow" section of your `~/.claude/CLAUDE.md`. `brain/` holds them, and step 5 of [INSTALL.md](INSTALL.md) links them into `~/.claude`.
- The orchestrator reads the "Decisions that need the user" section of your `~/.claude/CLAUDE.md` to know which questions are yours. Without that section, it treats a doubtful question as a decision.
- The Sessions page lists the Claude Code sessions you already have.
- Feature docs go in `~/.claude/features/<slug>/` by default (change `featuresRoot` in Settings).

Settings also lists optional add-ons, with the exact command to copy for each: the `features` MCP server for your terminal sessions, the artifact capture hook, and the `/hive-sync-artifacts` skill.

## Where the data lives

AIDesk keeps its own data in one folder: `~/.hive-desk` if it exists, otherwise `~/.aidesk`. A new machine gets `~/.aidesk`. An existing install keeps `~/.hive-desk`. Nothing is moved.

| File | Content |
|---|---|
| `config.json` | Settings: Jira site, modules, models per role |
| `projects.json` | Your projects |
| `tickets/<project>/<KEY>.md` | Local tickets |
| `workers.json` | The workers board |
| `dispatcher.json`, `orchestrators/<slug>.json` | Conversation of the General orchestrator, and of each project's |
| `plan.json`, `plans/<slug>.json` | Plan of the General orchestrator, and of each project's |
| `features.json`, `artifacts.json`, `briefs.json` | Features registry, captured artifacts, worker summaries |
| `token.json` | Secret of the browser login. Never share it |

## Configuration

Most options are in the Settings page, saved to `config.json`. For a single run:

- `AIDESK_PORT=4400 npm start` uses another port.
- `AIDESK_OPEN=0 npm start` doesn't open the browser.
- `AIDESK_HOME=/some/folder npm start` uses another data folder.

The old `HIVE_DESK_PORT`, `HIVE_DESK_OPEN` and `HIVE_DESK_HOME` are still read when the new one is not set.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Jira says "mcp-jira n'est pas installé" | Jira needs the `mcp-jira` folder. Put it next to this repo's folder, run `npm install --include=dev` in it and here, then restart. For personal use, turn off the `jira` module instead. |
| `Error: listen EADDRINUSE` | Something already uses port 4317, often AIDesk itself. Find it with `lsof -nP -iTCP:4317 -sTCP:LISTEN`, or use `AIDESK_PORT=4400 npm start`. |
| "Not authenticated" in the browser | Open the `/auth?token=…` link printed in the terminal again. |
| `Cannot find package '@vitejs/plugin-react'` | Your shell has `NODE_ENV=production`, so npm skipped the dev dependencies. Run `npm install --include=dev`. |
| "No Jira API token found in the macOS Keychain" | Do step 2 of "Connect Jira" with the email you entered in Settings. |
| Jira calls fail with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` | A corporate proxy intercepts TLS. Export `NODE_EXTRA_CA_CERTS=/path/to/your-ca.pem` before `npm start`. |

## Development

```sh
npm run dev          # server with reload (open the printed link yourself)
npm run check:type   # type check, server and web
npm test             # unit tests, no network
```

[DESIGN.md](DESIGN.md) lists the design decisions and the reasons behind them.

## License

No license yet.
