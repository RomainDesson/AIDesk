# brain/

The shared Claude Code setup. `INSTALL.md` (step 5) links these files into `~/.claude`.

| Path | Goes to | What |
|---|---|---|
| `CLAUDE.md` | imported by `~/.claude/CLAUDE.md` with `@<repo>/brain/CLAUDE.md` | General rules: conventions, TDD workflow, decisions, short explanations |
| `agents/test-writer.md` | `~/.claude/agents/test-writer.md` | The agent that owns the tests |
| `skills/walkthrough/` | `~/.claude/skills/walkthrough` | Explains the branch diff by decision, before a PR |
| `skills/orchestrate/` | `~/.claude/skills/orchestrate` | Runs a session as an orchestrator of sub-sessions. Reads an `Orchestration` profile from the local rules (tracker, autonomy, kind of work, Git flow), so each machine keeps its own habits |
| `bin/tdd` | a folder on the PATH (`<bin dir>/tdd`) | Freezes the tests after the red step |
| `bin/merge-settings` | run from the repo, not linked | Merges `settings.json` into `~/.claude/settings.json` without overwriting (`node brain/bin/merge-settings <repo>`) |
| `statusline.sh` | `~/.claude/statusline.sh` | Status line (needs `jq`) |
| `themes/soft-diff.json` | `~/.claude/themes/soft-diff.json` | Terminal theme |
| `settings.json` | merged into `~/.claude/settings.json` | Template: status line, preferences, hooks. Never copied over the file |
| `mods/todo-du-jour/` | a Claude Code mod folder | "Ma todo" panel for a daily note. See its README |

Notes on `settings.json`:
- `<repo>` is replaced by the absolute path of this repo when merged.
- The `capture-artifact` hook is not in the template. INSTALL step 9 sets it, only with the artifact add-ons.
- The `cc-status` hooks are optional: they only run if `~/.config/iterm2/cc-status` exists (iTerm2 status in the tab).
- No secret, plugin, marketplace, permission or auto-mode setting is in the template.

Project-specific or employer-specific rules do not belong here. They go in the "Local rules" section of `~/.claude/CLAUDE.md`.
