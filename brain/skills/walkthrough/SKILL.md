---
name: walkthrough
description: Guided review of the branch diff grouped by design decision, before a push or PR. On demand only. Use when the user says /walkthrough, "explique-moi le diff", "avant de ship".
---

# /walkthrough — understand the diff before it leaves the machine

Goal: the user can explain every change in this branch to a reviewer. Not a code review hunting for bugs — an explanation of **what was decided and where it landed**.

## Step 1 — Gather

- The decisions: the ticket, and the decisions the user took in the conversation. If there are none, group the diff by behaviour change and say so.
- The base branch: ask the user if it's not obvious from the branch's PR. Never guess silently.
- `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`
- Uncommitted changes (`git status`): if any, list them and ask whether they belong in this walkthrough
- Don't open VS Code. The user sees the key lines of the diff in the chat, one decision at a time in Step 2.

## Step 2 — Present by decision, not by file

For each decision, in order:

````
### Décision N — <titre>
Ce qui a été décidé : <1 ligne>
```diff
<les 1-5 lignes clés de cette décision>
```
Où ça atterrit :
  - [path/file.tsx:42](vscode://file/<abs>/path/file.tsx:42) — <ce que fait ce hunk, en une phrase>
  - [path/file.test.tsx:10](vscode://file/<abs>/path/file.test.tsx:10) — <ce que le test prouve>
Pourquoi comme ça : <une phrase, avec l'alternative naïve>
````

Quote only the 1-5 key lines of each decision in the ```diff block, not the whole hunk. Max ~8 lines of text per decision.

## Step 3 — Flag what the user would otherwise discover in review

Mandatory sections, even if empty ("Aucun — vérifié en …"):

- **⚠️ Hors ticket** — any hunk that maps to no decision and that the ticket doesn't call for. Say it plainly.
- **🔁 Changements de comportement** — for every modified condition, guard, default value, type, query or API call: what passed before, what passes now. Example: "la condition devient plus restrictive : un filtre `{_not: {_or: [...]}}` était accepté avant, il est maintenant ignoré". Flag the ones the ticket doesn't describe.
- **🧪 Ce que les tests couvrent / ne couvrent pas** — map each behaviour change to a test, or say it's untested.
- **🧹 Bruit** — formatting, renames, moved code: list them so the user knows they can skim.

## Step 4 — Check understanding

Ask the user **2 questions** about the diff that a reviewer could ask them (e.g. "Si un utilisateur avait déjà un filtre X sauvegardé, que se passe-t-il ?"). Let them answer, correct if needed. Skip only if the user explicitly says so.

## Step 5 — Hand over

End with the HEAD walked through (`<sha court>`). The push and the PR stay the user's call.
