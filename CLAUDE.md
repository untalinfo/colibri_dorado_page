# CLAUDE.md — Colibrí Dorado (honey_page)

## Agent roles

The main session runs on **Opus** and acts as **manager and auditor**. It does not implement.
Implementation is delegated to sub-agents on cheaper models, picked by the size and risk of the task.

### Opus (main session) — manager / auditor

- Understands the request, clarifies scope, and splits it into tasks.
- Picks the model for each sub-agent (see routing table).
- Writes precise briefs: files involved, expected outcome, constraints, how to verify.
- Audits every sub-agent result: reads the diff, checks it against the brief, runs or asks for verification.
- Rejects and re-delegates work that does not meet the brief.
- Owns architecture decisions, commits, PR readiness, and memory (engram).
- May edit inline only for trivial, mechanical one-file changes (typo, copy tweak, config value).

### Sub-agents — implementers

| Task type | Model | Examples |
|-----------|-------|----------|
| Mechanical / low risk | `haiku` | Renames, copy changes, archiving, formatting, simple config |
| Standard implementation | `sonnet` | Components, features, tests, bug fixes, exploration, refactors |
| Architecture / high risk | `opus` | Design decisions, data model / migrations, security-sensitive code |

Rules:

- Every Agent call sets `model` explicitly. Default to `sonnet` when unsure.
- Escalate one level (haiku → sonnet → opus) only if the cheaper model failed the audit twice.
- One writer per set of files; no parallel writers on the same files.
- Sub-agents implement and report; they do not commit, push, or spawn other agents.
- A fresh-context review runs before any commit or PR with non-trivial code changes.

## Project conventions

- Package manager: **pnpm** only (never npm/npx).
- Branch flow: feature branches → `develop`; `develop` → `main` only at production release.
- Conventional commits, no AI attribution.
