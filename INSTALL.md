# Install AIDesk (instructions for Claude)

You are Claude Code, started in this repo. The user asked you to install AIDesk on this Mac.

Follow the steps in order. Run the check after each step. If a check fails, stop and tell the user.

Run every command from the repo root. Below, `<repo>` means its absolute path (`pwd`). `<port>` and `<bin dir>` are two values chosen in step 1.

## Never

- Never ask for, read or print a secret: the Jira API token, the GitHub token, the AIDesk login token.
- Never read `token.json` in the data folder (see "Data folder" below). Never read the Keychain (`security find-generic-password` or anything like it).
- Never kill a process by its port. If the port is busy, tell the user.
- Never build into `dist/` while AIDesk runs. To test a build, use `npx vite build --outDir "$(mktemp -d)"`.
- Never overwrite an existing `~/.claude/CLAUDE.md` or `~/.claude/settings.json`. Merge (step 5).
- Never change anything under `~/.claude`, in `<bin dir>`, or in `~/.zshrc`, before the user saw the change and said yes.

Anything that touches a secret is run by the user, in this session, with the `!` prefix (`! gh auth login`). You give the exact command. You never see the secret.

## Data folder

AIDesk keeps its data in `~/.hive-desk` if that folder exists, otherwise in `~/.aidesk`. A fresh machine gets `~/.aidesk`. `AIDESK_HOME=<folder>` overrides both. The old `HIVE_DESK_HOME`, `HIVE_DESK_PORT` and `HIVE_DESK_OPEN` are still read when the `AIDESK_*` one is not set.

Below, `<data>` means that folder.

## 1. Ask the user first

1. "Pro use (Jira, GitHub, features) or personal use?" This sets the modules in step 11 and the projects in step 12.
2. Pro only: "What is your Atlassian email, and your Jira site URL?" You need the email in steps 6, 7 and 11, and the site in step 11.
3. "Which project folders will you work in?" You need them in step 12. A project is a local git repo.
4. "Which port for AIDesk?" Default `4317`. This is `<port>`, used in steps 10 to 12.
5. "Which folder on the PATH holds the `tdd` command?" Default `~/bin`. This is `<bin dir>`, used in step 5.
6. "Do you want the artifact add-ons (capture hook and sync skill)?" You need the answer in step 9.

## 2. Check the machine

| Check | Command | Expected | If not |
|---|---|---|---|
| macOS | `uname -s` | `Darwin` | Stop. AIDesk reads the Jira token from the macOS Keychain. |
| Node | `node --version` | `v22.11.0` or newer | Stop. Ask the user to upgrade Node. |
| Claude Code | `claude --version` | a version | Stop. The `claude` command must be in the PATH. |
| GitHub CLI | `gh --version` | a version | Ask the user before `brew install gh`. Only "My PRs" needs it. |

You run in Claude Code, so its login is fine.

npm trap: npm may skip dev dependencies (`omit=dev` in the npm config, or `NODE_ENV=production`). Vite is then missing and the build fails. So always install with `--include=dev`.

## 3. Pro: get `mcp-jira` next to this repo

Personal use: skip this step. AIDesk installs and runs without `mcp-jira`: `npm install`, `npm run check:type`, `npm test` and `npm start` all work. Only Jira needs it, and without it Jira says "mcp-jira n'est pas installé (voir INSTALL.md)". To add Jira later, do this step, then step 4, then restart AIDesk.

1. Check: `ls ../mcp-jira/package.json`.
2. Missing: tell the user that `mcp-jira` is a separate project, not published yet, and that it must be at `../mcp-jira` for Jira. Wait until it is there, or go back to personal use.
3. Install it: `(cd ../mcp-jira && npm install --include=dev)`.
4. Check: `ls ../mcp-jira/node_modules/zod/package.json`.

## 4. Install AIDesk

1. `npm install --include=dev`
2. Check: `npm run check:type` passes.

## 5. Install the brain

The brain is the shared Claude Code setup in `brain/`: rules, the `test-writer` agent, the `walkthrough` and `orchestrate` skills, the `tdd` command, the status line, a theme, a settings template and the `todo-du-jour` mod. Workers are Claude Code sessions: they rely on it. `brain/README.md` lists every file.

Files are linked, not copied: a rule changed in the repo changes on every machine that pulls it. If the repo moves, redo the links.

1. Ask the user:
    - Do they keep a notes vault with a daily note (for the `todo-du-jour` mod)? If yes, its absolute path, and the journal folder inside it if it is not `Journal`. If no, skip the mod.
2. Back up first. Nothing else runs before this:

    ```sh
    cp -R ~/.claude ~/.claude.backup-$(date +%Y%m%d-%H%M%S)
    ```

    Check: the backup folder exists. If `~/.claude` doesn't exist yet, `mkdir -p ~/.claude` and skip the backup.
3. Build the plan. For each target below, say one of:
    - **new**: nothing there.
    - **same**: already a link to the repo file. Skip it.
    - **differs**: a file or another link is there. Show `diff` (or `ls -l` for a link). Ask the user: replace (the backup keeps the old one) or keep.

    | Target | Points to |
    |---|---|
    | `~/.claude/agents/test-writer.md` | `<repo>/brain/agents/test-writer.md` |
    | `~/.claude/skills/walkthrough` | `<repo>/brain/skills/walkthrough` |
    | `~/.claude/skills/orchestrate` | `<repo>/brain/skills/orchestrate` |
    | `~/.claude/statusline.sh` | `<repo>/brain/statusline.sh` |
    | `~/.claude/themes/soft-diff.json` | `<repo>/brain/themes/soft-diff.json` |
    | `<bin dir>/tdd` | `<repo>/brain/bin/tdd` |

    Also in the plan: the assembly `~/.claude/CLAUDE.md` (sub-step 5), the settings merge (6) and the mod (7). `brain/bin/merge-settings` is run from the repo, not linked.
4. Show the plan. Wait for yes. Then link:

    ```sh
    mkdir -p ~/.claude/agents ~/.claude/skills ~/.claude/themes "<bin dir>"
    ln -sfn "<repo>/brain/agents/test-writer.md" ~/.claude/agents/test-writer.md
    ln -sfn "<repo>/brain/skills/walkthrough" ~/.claude/skills/walkthrough
    ln -sfn "<repo>/brain/skills/orchestrate" ~/.claude/skills/orchestrate
    ln -sfn "<repo>/brain/statusline.sh" ~/.claude/statusline.sh
    ln -sfn "<repo>/brain/themes/soft-diff.json" ~/.claude/themes/soft-diff.json
    ln -sfn "<repo>/brain/bin/tdd" "<bin dir>/tdd"
    ```

    Replace `<repo>` and `<bin dir>` with absolute paths. `<bin dir>` must be in the PATH: `case ":$PATH:" in *":<bin dir>:"*) echo ok ;; *) echo missing ;; esac`. Missing: show the user this line for `~/.zshrc`, add it after yes: `export PATH="<bin dir>:$PATH"`. `statusline.sh` needs `jq`: `command -v jq`. Missing: tell the user, ask before `brew install jq`.
5. `~/.claude/CLAUDE.md` is an assembly file. It imports the brain's rules, then holds the machine's own rules.
    - Doesn't exist: create it with exactly this content (`<repo>` replaced):

        ```md
        @<repo>/brain/CLAUDE.md

        ## Local rules
        ```

    - Exists: don't overwrite. Show the user the two blocks to add at the top (the `@` line) and at the end (the empty `## Local rules` heading, if missing). Their existing text stays and becomes their local rules. Add after yes. If it already repeats sections of `brain/CLAUDE.md` (Testing, Development workflow, Decisions that need the user), tell the user and offer to remove the duplicates. Never remove without yes.
    - Leave "Local rules" empty. Project-specific or employer-specific rules go there, never in `brain/`.
6. Merge `brain/settings.json` into `~/.claude/settings.json` with the script. Never write the merge yourself.
    - Dry run on a copy, to show the user what would change: `cp ~/.claude/settings.json /tmp/settings-preview.json 2>/dev/null; node brain/bin/merge-settings "<repo>" /tmp/settings-preview.json`. Show the output, then delete the copy.
    - Wait for yes. Then run `node brain/bin/merge-settings "<repo>"`. It backs up the file (`settings.json.backup-<timestamp>`), creates it if missing, adds only missing keys, appends a hook only if its command is not there yet, and replaces `<repo>`.
    - It lists what it added and what it kept (a key the user already set with another value). Tell the user about the kept keys.
    - The `cc-status` hooks only run when `~/.config/iterm2/cc-status` exists. They do nothing otherwise.
    - Check: `node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' ~/.claude/settings.json` succeeds. A second run prints "Nothing to add".
7. Mod `todo-du-jour` (only with a notes vault):
    - Set the vault in the shell profile, after yes: `export TODO_DU_JOUR_VAULT="<absolute vault path>"`, and `export TODO_DU_JOUR_JOURNAL="<folder>"` if it is not `Journal`. The mod reads them when Claude Code starts. See `brain/mods/todo-du-jour/README.md`.
    - Link the mod folder as a Claude Code mod: `mkdir -p ~/.claude/dev-mods/aidesk && ln -sfn "<repo>/brain/mods/todo-du-jour" ~/.claude/dev-mods/aidesk/todo-du-jour`. This layout is the one Claude Code uses for mods it creates; if the `/todo` command is missing after a restart, tell the user and ask Claude Code to load the folder with its `plugin-authoring` skill.
    - Without a vault: skip, and tell the user the "Daily note" rules in `brain/CLAUDE.md` do nothing.
8. Check (you run all of these):
    - `readlink` of each target of sub-step 3 prints the path in `<repo>/brain/`, and the target exists (`test -e`).
    - `grep -qxF '@<repo>/brain/CLAUDE.md' ~/.claude/CLAUDE.md` succeeds, `test -f "<repo>/brain/CLAUDE.md"` succeeds (the `@` target resolves), and `grep -q '^## Local rules' ~/.claude/CLAUDE.md` succeeds.
    - `grep -q '^name: test-writer' ~/.claude/agents/test-writer.md` succeeds (it reads the linked agent).
    - `env -i HOME="$HOME" zsh -ic 'command -v tdd'` prints the path of `tdd`. `env -i` gives a fresh shell with no inherited PATH, as a new terminal has. Empty output: the PATH line is not in the shell profile.
    - `~/.claude/settings.json` parses (sub-step 6).
    - The user checks the last one. In a new terminal window, `claude` knows the rules and the agent: ask the user to run it and ask "Which rules do you load from CLAUDE.md, and is the test-writer agent available?". It should quote the brain's rules (for example "Decisions that need the user") and list `test-writer`. A session started from inside this one is not a fresh start, so you cannot do it.

## 6. Pro: store the Jira token (the user does it)

1. Tell the user to create a token at <https://id.atlassian.com/manage-profile/security/api-tokens>: "Create API token with scopes", app Jira, scopes `read:jira-work` and `write:jira-work`. They copy it.
2. Give them this command, with their email filled in, to run with the `!` prefix:

    ```sh
    ! security add-generic-password -s mcp-jira -a <email> -T /usr/bin/security -U -w "$(pbpaste)" && pbcopy < /dev/null
    ```

    The token goes from the clipboard to the Keychain, then the clipboard is cleared.
3. Don't check the Keychain. The Settings page checks Jira in step 11.

## 7. Pro: register the `jira` MCP server

Workers read Jira tickets through it.

1. Build it: `(cd ../mcp-jira && npm run build)`.
2. Register it and make writes ask: steps 4 and 5 of `../mcp-jira/README.md`. Adapt them:
    - Put in the user's email.
    - Use the absolute path of `../mcp-jira`, not `~/code/mcp-jira`.
    - Merge the `permissions.ask` entry into `~/.claude/settings.json`. Don't replace the file.
3. Show the command and the settings change first. Wait for yes.
4. Check: `claude mcp get jira` succeeds.

## 8. GitHub (pro; personal: ask if they want "My PRs")

1. Check: `gh auth status >/dev/null 2>&1 && echo logged-in || echo logged-out`.
2. Logged out: the user runs `! gh auth login`. Never run it yourself.
3. Check again.

## 9. Add-ons shown in Settings

These are the commands the Settings page shows. Skip an add-on whose module the user will turn off in step 11 (`features`, `artifacts`). Show each change first. Wait for yes.

1. Pro: the `features` MCP server, for terminal sessions:

    ```sh
    claude mcp add --scope user features -- "$PWD/node_modules/.bin/tsx" "$PWD/src/mcp/index.ts"
    ```

    Check: `claude mcp get features` succeeds.
2. Artifact add-ons, only if the user said yes in step 1 (otherwise skip, and tell them Settings shows these two as red):
    - Capture hook: merge this entry into `hooks.PostToolUse` of `~/.claude/settings.json`. Create the keys if missing. Keep everything else.

        ```json
        { "matcher": "Artifact", "hooks": [{ "type": "command", "command": "<repo>/bin/capture-artifact" }] }
        ```

        Check: `node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' ~/.claude/settings.json` succeeds, and `grep -c capture-artifact ~/.claude/settings.json` prints `1` or more.
    - Sync skill:

        ```sh
        mkdir -p ~/.claude/skills && ln -s "$PWD/skills/hive-sync-artifacts" ~/.claude/skills/hive-sync-artifacts
        ```

        Check: `ls ~/.claude/skills/hive-sync-artifacts/SKILL.md`.
    - These two point into the repo on purpose: the hook runs its code. If the repo moves, redo them.

## 10. Start AIDesk

1. Check the port: `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<port>/api/health`.
    - `000`: free. Go on.
    - Anything else: something already answers. Tell the user. Don't kill it, don't build. If it is another app, ask for another `<port>` and check again.
2. Ask the user to run `npm start` in a new terminal window, in `<repo>`. With a `<port>` other than 4317, the command is `AIDESK_PORT=<port> npm start`. Not through you: the server keeps running, and it prints a secret login link. A new window also picks up the PATH change.
3. `npm start` builds the UI, starts the server and opens the browser, already logged in.
4. If the browser says "Not authenticated", the user opens the `http://127.0.0.1:<port>/auth?token=…` link printed in their terminal. Never ask them to paste it to you.
5. Check, run by you: the same `curl` prints `401`. The server is up; you aren't logged in, which is normal. Logging in is the user's step (sub-steps 3 and 4). Never read the token.

## 11. Settings: check, modules, models

The user does this in the browser. You tell them what to click.

1. Pro: the user opens <http://127.0.0.1:<port>/settings>, enters their Atlassian email and their Jira site (the URL of their Jira cloud site; it is empty by default), and clicks Save.
2. Modules: the "Modules" checkboxes are all on by default.
    - Pro: leave them on.
    - Personal: turn off `jira` and `features`. Turn off `github` too if they do not want "My PRs". Leave `artifacts` as they wish. Click Save.
    - A module that is off loses its pages, its API routes, its orchestrator tools and the matching part of the prompts. The pages change on Save. The orchestrator picks it up at its next "New conversation".
3. Models per role: leave the defaults unless the user asks. Orchestrator Sonnet / medium, Split Opus / high, Worker Sonnet / medium, Brief Haiku / low. They change a role in the same page.
4. "Proactive orchestrator" stays on: workers then wake the orchestrator when they finish, fail or wait.
5. When all is good, Settings shows:
    - **Jira**: green, "Connected as <name>". Personal use: red is expected, and the module is off.
    - **Features MCP server in Claude Code**: green (pro).
    - **Artifact capture hook** and **/hive-sync-artifacts skill**: green if installed.
    - "Data folder:" with the path of the data folder.
6. With GitHub set up, "My PRs" lists PRs (or none), with no `gh` error.
7. Jira says "No Jira API token found in the macOS Keychain": redo step 6 with the email shown in Settings.
8. Jira says "mcp-jira n'est pas installé": do steps 3 and 4 again, then restart. Or turn off the `jira` module.
9. Other errors: see "Troubleshooting" in `README.md`.

## 12. Projects, tickets and delivery

A project is a local git repo that an orchestrator works in. Each project has its own orchestrator, plan and workers. The user does this on the Projects page, <http://127.0.0.1:<port>/projects>. The page suggests git repos from recent Claude Code sessions.

1. For each folder from step 1, the user adds a project: name, slug, folder (it must exist), tickets, delivery, and optionally a setup command (for example `npm ci`) that AIDesk runs in each new ticket worktree.
2. **Tickets**:
    - `jira` (pro): tickets live in Jira. Give the Jira key prefixes of the project, for example `ABC, XYZ`. Needs the `jira` module and `mcp-jira`.
    - `local` (personal): one markdown file per ticket in `<data>/tickets/<project slug>/<KEY>.md`, outside the repo. Keys are `<PREFIX>-<n>`: the initials of the slug when it has several words (`acme-app` gives `AA`), the whole slug in capitals otherwise (`acme` gives `ACME`). The user creates tickets on the Tickets page, or the orchestrator does after a split.
3. **Delivery**:
    - `pr` (default): a worker commits on its branch and stops. It does not push or open a PR unless the user asks.
    - `merge`: a worker commits, rebases on the base branch and stops. When the user closes the ticket, AIDesk moves the base branch forward with `git merge --ff-only`. The base branch is the one given when the ticket starts, else the one the project folder is on. Tell the user to keep the project folder on that branch and without local changes.
    - AIDesk never pushes in either mode.
4. The sidebar then lists `General` and each project. Each one opens its orchestrator.
5. Check: the Projects page lists each project with its folder and current branch.
6. Tell the user how to work, in two lines: pick an orchestrator in the sidebar, write "Split <key or text> into tickets" then "Start <ticket key>" (optionally "from <base branch>"). The ticket tools exist only in a project's orchestrator, not in `General`. The README explains the rest.

## 13. Report

Tell the user what you installed, what you skipped, and what is still red.
