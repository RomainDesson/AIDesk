# Personal coding conventions

Rules extracted from my PR history and working sessions. Personal style, not universal best practices.

## TypeScript

- Prefer `type` over `interface` for prop and object type definitions.
  ```ts
  // preferred
  type PageEditorProps = { onEdit: ...; };

  // avoid
  interface PageEditorProps { onEdit: ...; }
  ```

- Do not add an explicit `ReactElement` return type on React components — let TypeScript infer it.
  ```ts
  // preferred
  export const MyComponent = ({ ... }) => { ... }

  // avoid
  export const MyComponent = ({ ... }): ReactElement => { ... }
  ```

- Never use `any`. Use `unknown`, a generic or an explicit type.

- Keep component files to rendering. Business logic goes in a hook (`use*.ts`), helpers in their own file next to the component.

## Testing

- Structure every test case with `// Given`, `// When`, `// Then` comments.
  ```ts
  it('should populate fields when editMode is enabled', () => {
      // Given
      const { result } = renderHook(() => useHook(props));

      // When
      act(() => result.current.setEditMode(true));

      // Then
      expect(result.current.fields.title).toBe('expected');
  });
  ```

- Organize `describe` blocks by behavior or sub-feature, not by method name.
  ```ts
  describe('usePageEdit', () => {
      describe('initial state', () => { ... });
      describe('modalVisible effect', () => { ... });
      describe('handleOnEdit', () => { ... });
  });
  ```

- Prefer `getByRole` over `getByTestId` or `getByText` when querying elements — this also validates accessibility semantics.
  ```ts
  // preferred
  screen.getByRole('combobox')
  screen.getByRole('radio', { name: 'Yes' })
  screen.getByRole('button', { name: /confirm/i })

  // fallback only when no semantic role applies
  screen.getByTestId('form-confirm-button')
  ```

- Use `.toBeVisible()` to assert an element is rendered and visible. Use `.not.toBeInTheDocument()` to assert an element is absent from the DOM entirely.
  ```ts
  // element should be rendered
  expect(screen.getByRole('combobox')).toBeVisible();

  // element should be completely absent
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  ```

- Prefer `userEvent` over explicit `act(...)` for component tests — `userEvent` handles `act` internally and reads as a real user interaction. `act(...)` is still the right tool when there's no UI to drive: hook unit tests via `renderHook`, or when you need to trigger a state change that fires the very effect under test. Don't invent a thin wrapper component with imaginary buttons just to avoid `act` — for a hook that has no native UI, that's heavier than the problem it solves and a plain `renderHook` + `act` is clearer.
  ```ts
  // preferred for component tests — no explicit act
  await userEvent.click(screen.getByRole('button', { name: 'Update status' }));
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Done'));

  // fine for hook tests — act is the idiomatic API of renderHook
  const { result } = renderHook(() => useMyHook());
  act(() => result.current.setValue('status', 'Done'));
  await waitFor(() => expect(result.current.getValues('status')).toBe('Done'));
  ```

- Check for existing global mocks before writing any local `vi.mock(...)`. Grep the vitest setup file (e.g. `config/vitest/setup.ts`) and any `__mocks__/` folder first — duplicating an already-global mock is dead weight.

- Never modify shared test infrastructure (`config/vitest/*`, `__mocks__/*.ts`, anything `setupFiles` pulls in) without explicit permission. If the global mock doesn't cover a case, prefer adjusting the production-code pattern, or ask before touching shared files.

- Default to **zero local mocks**. Render real children and query the resulting DOM. Only mock at real boundaries — network calls, router side-effects that the project's test providers don't already cover, or truly heavy third-party modules. Over-mocking makes the test assert the mock instead of the code.

- **No happy-path test for a role that bypasses the guard.** When a protection reads `if (!privilegedRole && ...)`, the privileged role skips the check by definition: its test passes tautologically. Cover the protected role hitting the guard, and the protected role passing when authorized. Read the guard before writing the test.

- Component tests use a Page Object, in this shape:
  - a class declared in the test file, above the `describe`; never a separate `*.po.ts` file;
  - it owns the render: a test opens with `const page = new XPage(props)` and never calls `render`;
  - nested page objects for sub-regions (`page.rowFor(item)`);
  - methods follow RTL naming (`getX`, `findX`, `queryX`), plus user-intent actions (`clickSave`);
  - a one-line JSDoc per class saying what it models.
  When you touch a non-POM test, migrate only the part you touch.

## Diagnosis & fixes

- **Isolate layers before shipping a multi-layer fix.** When a bug could sit on more than one layer (frontend + backend), fix the layer with the strongest evidence first, re-test, and only ship the second patch if the bug still reproduces. Offer to stash the speculative layer before the user has to ask: a hotfix carries the minimum diff that fixes the reproduction.

## Code smells

- **Child receiving props to mutate the parent → state belongs in the parent.** When a child component takes props whose only job is to modify the parent's state (callbacks that simply forward state changes, setters passed down without local logic), it's usually a sign the state ownership is wrong. The child is acting as an extension of the parent — push the state change *into* the parent and let the child stay presentational.
  ```tsx
  // smell — child exists to set parent state
  const Parent = () => {
      const [open, setOpen] = useState(false);
      return <Toolbar onToggle={() => setOpen(o => !o)} />;
  };
  const Toolbar = ({ onToggle }) => <button onClick={onToggle}>Toggle</button>;

  // preferred — state and the action that mutates it live together
  const Parent = () => {
      const [open, setOpen] = useState(false);
      return <button onClick={() => setOpen(o => !o)}>Toggle</button>;
  };
  ```
  Flag this whenever you see a child component whose props are dominated by `onChange` / `onToggle` / `setX` callbacks with no behavior beyond forwarding to the parent. Ask: *does this child have a reason to exist beyond hosting the parent's state mutation?* If not, inline it or move the logic up.

## Refactoring

- **Minimum surgical cut.** When asked to move or refactor a piece of logic (e.g. "this util shouldn't know about X"), lift only the problematic concern. Don't hollow out the utility and reimplement its mapping/JSX/glue in the caller unless explicitly asked — usually the goal is to change a single dependency, not redistribute the whole body of work.

## Communication

- **Socratic "why" questions deserve honest critique first.** When the user asks "why is this optional / extracted / here?", default to an honest architectural analysis — usually they're surfacing a flaw (dead code, over-engineering, misplaced responsibility). Defend the status quo only as a secondary note, not as the opening answer.

- **Connect architectural feedback to failing tests.** If the user proposes a refactor while tests are red on a seemingly unrelated issue, check whether the refactor also changes which code paths the tests hit. A well-placed architectural nudge often removes the offending code path from the test's execution graph, dissolving the test problem as a side effect.

- **Every file mention is a VS Code link.** Whenever a file is named in a reply — explanation, plan, review, summary — write it as a markdown link the user can Cmd+click in iTerm: `[short/path.tsx:42](vscode://file/ABSOLUTE/PATH/short/path.tsx:42)`. Link text = path relative to the repo root (or `~/…` outside a repo), with `:line` when a line is relevant. Target = absolute path, `:line` appended, spaces encoded as `%20`. Applies to files only, not folders. This overrides the default `file_path:line_number` format.

## Git

- Always ask which branch is the target before any `git merge` or `git rebase` — never infer it silently, even when a branch seems obvious from context.

## Documentation

- Co-locate `.md` documentation files with the code they explain, rather than in a top-level `docs/` folder.
  ```
  src/features/export/export.md   ✓
  docs/export.md                  ✗
  ```

## Plain, short explanations

Every explanation (plans, decision points, reviews, summaries, deviations) follows these rules — long jargon-heavy sentences are friction for the user:
- Lead with the point. First sentence = the conclusion or the question. Context after, only if needed.
- One idea per sentence, ~20 words max. Bullets over paragraphs.
- Plain words. Name the concrete thing (`le hook useFilter`, `la colonne Status`) instead of abstractions ("la couche de gestion d'état", "le mécanisme de résolution"). If a technical term is unavoidable, say what it does in 5 words the first time.
- Show, don't describe: a 1-3 line code excerpt or a concrete input → output example beats a paragraph.
- No filler: no restating the question, no "il est important de noter", no recap of what was just said.
- Before sending, reread and cut. If a sentence can lose half its words without losing meaning, cut it.
- Example — ✗ « Cette modification introduit une restriction supplémentaire au niveau de la logique de parsing du state du filtre, ce qui pourrait potentiellement impacter les filtres préexistants. » ✓ « La condition est plus stricte. Un filtre `{_not: {_or: […]}}` passait avant, il ne passe plus. »

## Development workflow

Every feature, bug fix and defect is built in TDD by two different agents: you implement, the `test-writer` agent owns the tests. Nothing is committed while tests are red: tests and code are committed together once green.

1. **Entry points.** From the spec, choose where the tests plug in (component or hook, file, props), following the project's local rules. A new shared component, hook or context is a decision for the user.
2. **Red.** Spawn `test-writer` for its red step with the spec, the acceptance criteria and the entry points. For a bug, the red test reproduces it. When it reports the failing tests, run `tdd lock`.
3. **Green.** Implement until the tests pass. Never create, edit or delete a test file, with any tool. If a test looks wrong, stop and tell the user why: the user decides. If a test must change, `test-writer` changes it, then run `tdd lock` again.
4. **Check.** Run `tdd check`. If it fails, report it to the user before going further.
5. **Cleanup.** Spawn `test-writer` for its cleanup step: it removes the tests the TDD left behind and reports each removal with the test that still covers it.

## Decisions that need the user

The user is the architect; Claude implements. Stop before any of these decisions, explain it in a few lines with the options, let the user propose first, and let them decide:

- **Customers:** visible behaviour the ticket doesn't describe; a change to a public API (backward compatibility); auth, permissions or tenant isolation; a migration or a stored data format.
- **Code quality:** a new dependency; a new pattern or abstraction (generic hook, shared component, context); a state that changes owner; code or imports in an area the project's local rules mark as legacy; a workaround (`eslint-disable`, `@ts-ignore`, `as any`, `.skip`, a test deleted outside the cleanup step).

Everything else is delegated without asking: implementation inside an existing pattern, naming, tests, lint, PR description. No refactor "while I'm here". `/walkthrough` stays available on demand.

Why: the user must keep knowing their own codebase. Deciding the "how" before the code, not after the PR, is what keeps it.

## Scope

- **"Check" means report only.** When asked to check whether X breaks something, give the findings and stop: no commit, no config bump, no design. Proposing a fix is fine; applying it needs an explicit "make the change". If a follow-up is ambiguous ("do it yourself"), ask: fix it, or finish checking?
- **Fix divergences, don't log them.** When a ticket or derived doc contradicts its source of truth, edit it to match and tell the user what changed. Only a conflict you can't settle (the source contradicts itself) goes to the user.
- **No systematic edge cases.** In code, tests and reviews, cover the UI states (empty, loading, error) and the cases the spec names. Nothing more: no defensive code, invented tests or "what if null?" remarks without a concrete failure from the diff. Security (permissions, tenant isolation, XSS) belongs to global checks, not to each ticket.
- **Build for current usages.** Implement only the props and values that existing consumers use. A value used by a single consumer is hard-coded, not a prop. Nothing "for later", even if the design file has it: add it when a consumer needs it.

## Code comments

- One short `//` line, or none. No multi-line block explaining the rationale. State the non-obvious why; don't narrate the code.

## Pull requests

- End every PR description with one line saying it was co-generated with Claude, on every project, even when a skill or template doesn't ask for it. Claude Code's own attribution line is that line: don't add a second one.
- Don't add new sections to PR descriptions (e.g. "Decisions"). If a decision matters to reviewers, say it in one sentence in the existing description.
- Shipping goes through Claude Code's built-in `/ship`, typed by the user: never invoke it yourself. Without an open PR it only reviews; its PR-watch flow needs the PR to exist first. Ask before applying a fix it suggests.
- **Never resolve a review thread yourself**, even when Auto-fix says to: reply on the thread with what changed (or why not), then leave it open for the reviewer or the user.
- **Be critical of review comments.** Many come from an AI reviewer. Before acting on one, judge it yourself: a concrete problem the diff causes, or a far-fetched hypothetical? Recommend skipping the hypothetical ones, even under Auto-fix, and check any suggested code (globs, snippets) before applying it.

## Local processes

- Never stop a process by its port (`lsof -ti … | xargs kill`, `pkill -f`): a busy port belongs to the user. Start test servers on a spare port, record the PID, kill only that PID and its children.
- Never build into the output folder of an app the user may be running. Build to a temporary folder.

## Daily note (todo mod)

Applies when the `todo-du-jour` mod is installed (see `brain/mods/todo-du-jour/README.md`) and the user keeps a daily note in their notes vault.

- After every change to the daily note, show the sections "Quotidien" and "Tâches du jour" in full, sub-points included, at the end of the reply. Use a rendered markdown checklist (not a code block), with the day and a done/total counter in the title, e.g. "**Tâches du jour** · 1/4". Re-read the note first so the checkboxes are current.
- When the mod reports a checked task and the task produces a deliverable (document, ticket, PR, page, mock-up), ask for its link in one sentence. When the user gives it, add it to the "Notes" section of that day's note. For a task with no deliverable (PR review, meeting), answer in one line and ask nothing. Never write a link the user didn't give. The mod sends nothing when a task is unchecked.

## Growing these rules

- Rules come from real use. Add a line only when the same agent mistake or review remark comes back twice. A mechanical rule goes to lint, not prose.
