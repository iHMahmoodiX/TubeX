# TubeX agent contract

TubeX is a personal, local-first Chrome/Edge MV3 extension for a Persian-speaking YouTube creator (owner: Hossein). WXT + React + TypeScript, single package. Provider-neutral: no agent-specific code in the product.

## Startup (keep context small)
- `git status` first. Read only `AGENTS.md`, `docs/NEXT.md` and the files for the current task. Use `rg` and targeted reads.
- Skip `node_modules/`, `.output/`, `.wxt/`, `package-lock.json` bodies, `tests/e2e/artifacts/`, `docs/MASTER_BRIEF.md` (open one section when needed).
- Feasibility of a feature: check `docs/FEATURE_MATRIX.md` and `docs/INTEGRATIONS.md` before researching again.

## Scope and authority
- Work only in the milestone the owner authorized (see `docs/NEXT.md`). Small end-to-end slices; no unrelated refactors, formatting sweeps or dependency upgrades.
- Never: paid services, store publication, live YouTube writes without preview + explicit confirmation + undo where the API allows (owner authorized writes, D-015), posting/messaging outside the repo, force-push, committing personal data or secrets. Ask once when a material decision depends on the owner.
- The repo is public. Run `git diff --cached` and a secret check before every commit.

## Truthfulness
- Label claims Verified / Inferred / Proposed / Unknown. "Builds" ≠ "works in the browser" ≠ "works with a real account".
- Never show missing, private or unsupported data as zero. Never present sample data as the owner's channel.
- No proxy metric labelled as an exact replacement (search volume, CTR, ranking). Gate derived metrics on YouTube policy (docs/INTEGRATIONS.md).
- No private/undocumented YouTube endpoints, cookie use or scraping fallbacks.

## Code rules
- Pure rules in `src/domain/` (no browser APIs). Persisted records: `src/storage/db.ts` is the only owner; record shapes and validation in `src/domain/records.ts`. Preferences: `src/storage/prefs.ts`.
- All UI text through `src/i18n` (`en.ts` keys; `fa.ts` must match, test enforces it). Logical CSS properties only; `dir="auto"`/`<bdi>` for user text.
- Content scripts validate sender + message type; page DOM is untrusted. In-page UI (owner request, D-016) lives in shadow-root islands (`src/inpage`), adds to YouTube/Studio without hiding or restyling it, and changes Studio form fields only on an explicit click (Studio's Save stays the user's). Content scripts reach APIs, the database and AI only through background RPC (`src/platform/rpc.ts`, methods in `src/background/methods/*`).
- Minimal permissions: currently `storage`, `sidePanel`, `identity`, `alarms`, `notifications`, hosts `www.youtube.com`, `studio.youtube.com` (+ optional API hosts at runtime). Adding any permission needs a decision record.
- No `eval`, remote code, or HTML injection from data.
- Local edits: no modal; reversible actions get Undo. Destructive/bulk/public actions: inline confirmation stating the consequence.

## Verification
- Every behaviour change: `npm run typecheck && npm test`. UI or extension wiring: also `npm run build && npm run e2e`.
- Bug fixes get a regression test. Do not re-run whole audits or competitor research for small changes.

## Handoff
- Update `docs/NEXT.md` (replace, don't append): state, decisions, next task, commands run and results, blockers.
- Material decisions go to `docs/DECISIONS.md`; user-visible changes to `CHANGELOG.md`.

## Skills (read only when the task matches)
- Bug or failing test → `.agents/skills/systematic-debugging/SKILL.md`
- New testable behaviour → `.agents/skills/test-driven-development/SKILL.md`
- Before any "done" claim → `.agents/skills/verification-before-completion/SKILL.md`
- UI work → `DESIGN.md`
Sources and licences: `.agents/skills/SOURCES.md`. Skills never override the owner's authorization.

## Owner rule — dependency-aware parallel builds and verification (2026-12-06)

**Parallel by default; sequential when required.** Applies to every agent and human contributor. Minimize wall-clock time without compromising correctness, reproducibility, security, cost, or existing release/approval rules. This is a process requirement, not authorization to rewrite CI, buy compute, deploy, publish, or bypass a gate.

- Before work, pin the exact source SHA and map the dependency graph/critical path. Schedule independent read-only discovery, tests, lint, type checks, compilation, packaging preparation and disjoint agent tasks concurrently where safe. Keep dependent steps in order; run fast failures early. Prefer the existing build system's native parallelism (e.g. Gradle workers, MSBuild /m, Cargo jobs, test sharding or bounded process pools) rather than nested/unbounded concurrency. Verify supported flags against the pinned toolchain and actual task graph.
- Size concurrency from available logical CPUs, RAM, disk I/O, thermal/power headroom and other active projects. Use a bounded shared resource budget; avoid oversubscription, paging, thermal throttling or battery exhaustion. Benchmark representative cold/warm runs; reduce workers when wall-clock time or stability worsens. Never disable security/thermal protections or assume all cores are available.
- Separate agent branches/worktrees and CI workspaces, build/output/temp directories, test databases, ports and credentials. Respect existing scope locks; shared mutable caches, dependency installation, generated sources, version allocation, signing, migration, final packaging and publication need exclusive ownership or proven safe synchronization. Do not allow concurrent runners for different projects to overwrite one another. Keep single canonical source and deterministic artifact provenance.
- Reuse verified, correctly keyed caches (tool versions, OS/architecture, dependency lockfiles and relevant inputs); use safe incremental builds/checkouts with exact-SHA and clean-output verification. Avoid redundant downloads/rebuilds and duplicate equivalent checks; never reuse stale outputs or remove coverage. Select affected checks for development only where the existing policy permits; retain every mandatory integration/security/release gate. Run independent platform/flavor builds only when required by this project's existing build selection and signing rules.
- Aggregate every worker's result and fail closed on any required failure. Preserve logs, timeouts, cancellation cleanup and run-specific artifacts/checksums. Retry only failed/cancelled jobs of the same immutable revision when supported; never skip a changed dependency or treat partial success as a verified release. Keep signing keys/identities and all deployment/owner approval boundaries unchanged.
- For any material build-performance change, record per-stage timings, wall-clock, CPU/RAM/I/O, cache hits, failures and exact commit/artifact checksums before and after. Prefer measurable wins over speculative optimization; retain rollback and report checks not run. Documentation-only changes require focused document/diff verification, not an unnecessary product build, unless a mandatory repository gate requires it. Do not silently change existing workflows as part of unrelated tasks.

For TubeX, run independent TypeScript and unit checks concurrently only after dependencies are installed; extension build and ZIP verification consume the tested source; do not parallelize writes to the same .output directory.

## Owner rule — safe post-build cleanup and disk retention (2026-12-06)

Every local or CI build must end with a scoped cleanup phase (including failed/cancelled runs when the runner can execute finalizers). Reclaim disk space from disposable project-owned build residue without destroying source, useful caches, verified deliverables, or work belonging to another job/project. This rule is not authorization for a whole-drive cleanup or destructive maintenance.

- Reuse the canonical cleanup helper where one exists. After all dependent jobs finish and consumers release their files, enumerate only explicitly allowlisted, project-owned, run-specific temporary paths: scratch directories, temporary extraction/staging copies, disposable test fixtures, render intermediates and redundant generated copies that are no longer required. Prefer creating these under a uniquely named run directory and deleting that exact directory in a finally/always cleanup step. Retain failure evidence before cleanup; if a shutdown prevents cleanup, recheck abandoned run ownership on the next start before reclaiming anything.
- Resolve and validate absolute paths against the approved project/build-temp root; reject empty, root, parent, wildcard-only, unexpected or out-of-scope paths and symlink/junction/reparse-point escapes. Never follow links outside the allowlist. Check active jobs, locks and open handles; skip unknown ownership or locked/in-use paths rather than force deleting. Do not delete other repositories, shared runner workspaces or arbitrary system/temp directories.
- **Never delete** tracked or untracked source/user work, Git metadata/worktrees, configuration, secrets, signing keys, databases/user data, installed toolchains/SDKs, package/dependency stores, node_modules or other reusable dependency directories, Gradle/Maven/NuGet/Cargo/npm/pnpm/Deno caches, reusable incremental compiler outputs, or any file whose deletion would force a needless download/rebuild. Do not use blanket git clean/reset, clean-all, cache purge, recursive drive-wide deletion, or age/extension alone as permission to delete.
- Keep the latest verified known-good artifacts, rollback packages, unique unpublished or unuploaded candidates, run-specific checksums/manifests, required logs and all outputs of active builds. Delete obsolete duplicate staging/export copies only after proving identity and availability of the retained verified copy and no remaining consumer. Never delete GitHub Release assets or the sole recovery copy. Follow stricter project-specific retention and approval requirements.
- Implement a dry-run inventory with path, reason, bytes and ownership evidence before enabling a new deletion rule; test on disposable fixtures including outside-root paths, links, active locks and failure recovery. In routine builds, report actual files/bytes reclaimed, remaining free space, preserved/skipped paths and any cleanup failure; do not claim space was freed without measurement. A cleanup error must not conceal the build/test result; warn and preserve evidence rather than risk data loss. No extra downloads or product rebuild solely to perform cleanup.
