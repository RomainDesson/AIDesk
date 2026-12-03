# todo-du-jour

A Claude Code mod: a "Ma todo" panel that shows the sections "Quotidien" and "Tâches du jour" of today's daily note, refreshes when the note changes, and lets you tick a task. Ticking sends Claude a message (see "Daily note" in `brain/CLAUDE.md`). `/todo` reopens the panel.

## Setting

The notes vault is read at runtime from the environment of the `claude` process. Nothing is hard-coded.

| Variable | Meaning | Default |
|---|---|---|
| `TODO_DU_JOUR_VAULT` | Absolute path of the notes vault (required) | none: the panel shows a toast and stays off |
| `TODO_DU_JOUR_JOURNAL` | Journal folder inside the vault | `Journal` |

The daily note is `<vault>/<journal>/YYYY/MM/YYYY-MM-DD.md`. Set both in your shell profile (`export TODO_DU_JOUR_VAULT="$HOME/Notes"`), then start a new `claude`.

## Notes

- The mod holds code only. It never contains journal content.
- Section titles are read from the note's headings. They are constants at the top of `hooks/register.tsx`.
- The mod's test file and generated type stubs are not in the repo. Claude Code regenerates the stubs when it creates a mod.
