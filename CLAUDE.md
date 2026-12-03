# AIDesk

To install AIDesk, follow [INSTALL.md](INSTALL.md).

## Development rules

- Tests use `node:test` through tsx. All: `npm test`. One file: `node --import tsx --test <file>`.
- No React component test tooling. Put the logic in a pure module and test it apart, like `src/web/desk/liveStatus.ts`.
- Type check: `npm run check:type`.
- Never kill a process by its port.
- Never build into `dist/` while AIDesk runs. Use `npx vite build --outDir "$(mktemp -d)"`.
- The app's data lives in `~/.hive-desk` if it exists, otherwise `~/.aidesk`. `AIDESK_HOME` points it elsewhere (tests use it). `HIVE_DESK_HOME` is still read.
- Never read `token.json` in the data folder, or the Keychain.
- `mcp-jira` is optional. Code that needs it loads it on first use only (`src/core/jira.ts`).
- [DESIGN.md](DESIGN.md) describes the design today. When a decision changes, edit the matching section.
