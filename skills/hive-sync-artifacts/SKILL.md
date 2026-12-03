---
name: hive-sync-artifacts
description: Refresh the AIDesk artifact catalog by listing the user's claude.ai artifacts (owned and shared) with the Artifact tool, so the AIDesk capture hook stores them. Use when the user says "/hive-sync-artifacts", "sync my artifacts", "refresh artifacts in AIDesk" or "synchronise mes artefacts".
---

# Sync artifacts into AIDesk

AIDesk cannot list claude.ai artifacts by itself: only an interactive Claude Code session has the Artifact tool.
A `PostToolUse` hook on `Artifact` (`~/code/hive-desk/bin/capture-artifact`) stores whatever this session lists or publishes.

1. Call the Artifact tool once with `action: "list"`, `scope: "all"`, `limit: 50`.
2. Do not write any file yourself: the hook stores the result in `~/.hive-desk/artifacts.json`.
3. Reply with one line: how many artifacts the list returned, and that AIDesk will show them on its next refresh.

If `~/.claude/settings.json` has no `PostToolUse` entry whose matcher contains `Artifact`, say the capture hook is not installed and point to AIDesk → Settings. Do not install it yourself.
