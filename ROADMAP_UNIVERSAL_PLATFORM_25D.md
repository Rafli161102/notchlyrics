# NotchLyrics Universal Lyrics Platform — 25-Day Execution Roadmap

**Owner:** Rafli161102
**Repository:** Rafli161102/notchlyrics
**Baseline:** main at kickoff; release baseline v2.4.2
**Kickoff:** 26 December 2026, 04:08 WIB
**Hard deadline:** 20 January 2027, 11:08 WIB (owner-adjusted)
**Closeout buffer:** 7 hours after the 25th execution day for final evidence reconciliation and RC readiness reporting; no additional feature scope.
**Target:** v3.0.0 Release Candidate, not an automatic production launch

> PRD.md remains the product source of truth. This document is the time-boxed execution order. If this roadmap and PRD acceptance criteria conflict, PRD wins until the owner approves a separate PRD revision.

## 1. Product thesis

NotchLyrics is not merely a lyric overlay, a lyric database, or a karaoke editor. It is a **Universal Lyrics Platform**: one canonical lyric model and a consistent source-resolution, provenance, editing, and playback experience across supported music players and client surfaces.

The advantage is not more providers or more animation. It is that a lyric can move from a public/community source to a local library and then to a player while retaining its timing structure, variant identity, language metadata, attribution, revision identity, and evidence.

### Product pillars

| Pillar | Product promise | Proof required |
|---|---|---|
| Canonical lyric contract | One LyricsDocument model for all clients | Shared fixture and adapter contract tests |
| Source Resolver | Select the most suitable eligible lyric candidate | Deterministic score/reason trace; non-blocking provider race |
| Local-first Vault | Personal lyrics work without account or network | Offline import/edit/override/export test |
| Trusted Community | Public lyrics have revision and moderation history | RBAC/RLS, immutable published revisions, moderation audit |
| Provenance Passport | Evidence travels with the lyric | Source, variant, language, revision/hash, attribution/license, timing coverage |
| Explainable Quality Index | Quality signals are visible and honest | Score breakdown with evidence references; no unverified accuracy claims |
| Cross-surface adapters | Client integrations share the same semantics | Platform-specific build/test/runtime matrix |

## 2. Scope and boundaries

### In scope for this 25-day RC
- P0/P1 reliability, engine contract and test corpus; salvage still-useful work from stale PR #15 into a clean branch.
- Community read/search/API, data contract, contributor workflows, revision history and moderation/security on a local or staging environment.
- Deterministic Source Resolver with exact track/variant matching, timing/provenance-aware ranking, 1500 ms client deadline, and fail-soft fallback.
- Local-first Lyrics Vault: import, paste, edit, override, export, offline access.
- Client adapters for macOS, Windows/Linux Electron, browser extension/web widget, and Android preview only to the extent that the real target device is tested.
- Provenance Passport and explainable Quality Index.
- CI, release artifacts, accessibility, security, performance and operator readiness evidence.

### Explicitly not an RC blocker
- Native iOS application.
- Electron-to-Tauri migration. Tauri remains experimental until a measured parity decision.
- WASAPI auto-align or audio-to-lyrics transcription.
- Unverified new lyric providers or scraping of closed endpoints.
- Marketplace, theme store, plugin economy, generic social network, monetization.
- Large engagement features that do not unlock core lyric trust or playback.
- Claims of full platform parity when only builds or unit tests have passed.

## 3. Twenty-five-day schedule

| Day | Date | Lane | Deliverable | Gate |
|---|---|---|---|---|
| D1 | Dec 26 | Baseline & craft | Repo inventory, requirement status, anti-slop install, design direction | Exact main SHA + inventory |
| D2 | Dec 27 | P0 recovery | Selective PR #15 salvage, docs and release-gate corrections | New PR from current main |
| D3 | Dec 28 | Contract | Canonical LyricsDocument + shared cross-language fixtures | JS/Rust/Swift/TS adapters |
| D4 | Dec 29 | Resolver | Candidate model, exact matching, deterministic ranking and fallback contract | Mock resolver tests |
| D5 | Dec 30 | Data | Validator, format conversion, payload bounds | Roundtrip and invalid-input tests |
| D6 | Dec 31 | Community foundation | Idempotent DB migrations, RLS/RBAC, auth in local/mock | Policy tests |
| D7 | Jan 1 | API | Public lookup/search, pagination, cache/ETag, OpenAPI | API contract tests |
| D8 | Jan 2 | Web | Search, track/lyrics pages, contributor profile, SEO and accessible states | Playwright + axe |
| D9 | Jan 3 | Editor | Draft, paste/import, edit/save/submit/withdraw | Contributor E2E |
| D10 | Jan 4 | Lyric depth | Word/line timing, romanization, translation, backing vocals | Multilingual fixture |
| D11 | Jan 5 | Revision | Diff, fork, conflict detection, immutable published revision | Concurrency tests |
| D12 | Jan 6 | Moderation | Review queue, RBAC, reports, moderator audit | Full role E2E |
| D13 | Jan 7 | Trust & security | XSS/authz/rate-limit/copyright workflow | Security checks |
| D14 | Jan 8 | Engine | JS/Rust Source Resolver; timeout and scoring | 1500 ms fail-soft tests |
| D15 | Jan 9 | Local-first | Lyrics Vault, cache, override priority and offline use | No-network local test |
| D16 | Jan 10 | macOS | Swift/RustBridge adapter, attribution, local override | macOS CI + runtime status |
| D17 | Jan 11 | Desktop | Windows/Linux Electron adapter and cache compatibility | OS build + runtime evidence |
| D18 | Jan 12 | Browser | Extension/web widget adapter and fallback | Extension tests |
| D19 | Jan 13 | Android | Real device Now Playing, permission, overlay/notification and safe area | Device evidence or BLOCKED |
| D20 | Jan 14 | E2E | Community → Resolver → client → offline fallback | Per-surface E2E matrix |
| D21 | Jan 15 | Provenance | Lyric Provenance Passport | Metadata integrity tests |
| D22 | Jan 16 | Quality | Explainable Quality Index | Score explanation tests |
| D23 | Jan 17 | Hardening | Security, performance, accessibility, backup/restore, dependency review | No unresolved critical/high |
| D24 | Jan 18 | Beta | Rights-cleared corpus, real contributor onboarding, moderation rehearsal | Evidence, no fabricated users |
| D25 | Jan 19 | RC | Freeze, CI/release artifact audit, rollback drill, RC readiness report | Evidence collected by end of D25; final owner-facing RC report due Jan 20, 11:08 WIB |

The schedule is a target. An unfinished dependency must not be hidden by relabeling it as complete. If schedule slips, defer lower-value SHOULD/COULD work before weakening correctness, privacy, security, copyright, or offline guarantees.

## 4. Critical path and concurrency model

```text
P0 baseline
   |
   v
Canonical contract + fixture
   |
   +----> Community schema/API ----> Editor ----> Revision/Moderation
   |                                        |
   v                                        v
Source resolver <----------------------- Provenance
   |
   +----> Local Vault
   |
   +----> macOS / Windows / Linux / Browser adapters
   |                               |
   +-------------------------------+
                   |
                   v
          Cross-surface E2E
                   |
                   v
      Quality Index + hardening
                   |
                   v
           v3.0.0 RC gate
```

### One-writer policy
- **Roadmap Executor:** sole writer. Exactly one atomic implementation task per run; one branch/PR per active task. Does not merge.
- **PR Gate & Merge:** read-only reviewer and only merger. Reviews exact HEAD SHA; merges at most one PR per run when every gate passes.
- Executor must not open another implementation PR while any implementation PR, gate review, CI, or preview is active.
- PR Gate never edits source, creates branches, commits, or opens PRs.
- After merge, wait for the main workflow on the exact merge SHA. Main must be green before next feature PR.
- GitHub main/branch/PR state is the shared coordination record; old automation reports are not evidence of current code.
- If PR #15 is stale or conflicted, do not merge it directly. Salvage required hunks into a clean branch from latest main.
- Keep file scope narrow; no two active PRs may edit the same file or migration domain.

## 5. Provenance Passport design

A lyric may expose these fields only when available:

| Field | Meaning |
|---|---|
| sourceKind / sourceId | Community, local, or named provider |
| trackFingerprint | Normalized artist/title/duration identity |
| variant | Studio, live, cover, remix, acoustic or unknown |
| languageTag | BCP-47 language tag or unknown |
| documentVersion | Canonical format version |
| revisionId / contentHash | Revision and integrity reference |
| attribution / license | Contributor/provider attribution and applicable terms |
| timingCoverage | Line-only, word-level, partial, or missing |
| verificationEvents | Format validation, moderator review, accepted correction, or report disposition |

Do not imply that a provider owns the lyrics, that a submitter owns a composition, or that a passing parser validates lyrical correctness.

## 6. Explainable Quality Index

The index is a **completeness and evidence indicator**, not a claim that the lyric is objectively correct. Initial components should be independently testable:
- Track identity completeness and variant confidence.
- Format validity and monotonic timing.
- Timing coverage (line / word) and source-native vs synthesized marker.
- Language and translation/romanization metadata completeness.
- Provenance, revision, attribution and license evidence.
- Human verification/moderation events when present.

Display reasons and missing evidence, not only a number. Do not use popularity, number of plays, or contributor status as proof of lyric correctness. Do not publish an accuracy percentage without a documented, representative human-labeled benchmark.

## 7. Day-25 release candidate gate

A day-25 RC can be marked READY only when:
1. All selected MUST requirements on the P0–P3 critical path are merged, with exact merge SHA and green main CI.
2. Community API, LyricsDocument validation, revisions, moderation/RBAC, rate limits and rights-report workflow pass tests in local/staging.
3. Resolver is deterministic, explainable, non-blocking, and respects the 1500 ms deadline; cache and fallback tests pass.
4. Local Vault works without login and offline; no upload occurs without explicit user action.
5. Each client/platform has a separate build/test/runtime/device status. A successful compile is not a runtime verification.
6. No unresolved Critical/High security findings; non-production restore and rollback/feature-flag drills are evidenced.
7. UI changes pass the anti-slop Delivery Gate, keyboard/focus/contrast/reduced-motion and empty/loading/error/offline checks.
8. Seed content has documented rights/permission. Beta contributors are real participants, never synthetic accounts.
9. Owner actions are explicit: production credentials, legal review, OAuth/email, DNS, production backup/monitoring, content rights and beta recruitment.
10. RC readiness report provides PASS/BLOCKED per gate, links, SHAs, test evidence, platform limitations, and owner actions.

**READY means Release Candidate**, not public launch. If legal approval, production credentials, a rights-cleared corpus, real Android test device, moderator capacity, or real beta participants are missing, the result is **BLOCKED — Owner Action**. After the release gate passes, the designated PR Gate/release workflow may automatically create the tag, publish the GitHub Release, and deploy the application to production without per-operation owner approval. This does not authorize sensitive infrastructure/configuration changes or the separately listed owner-action items.

## 8. Anti-AI-slop and design governance

- Apply anti-slop **during** planning and implementation, not as a cosmetic audit after completion.
- Read root antislop.md, the relevant skills/antislop-*/SKILL.md, and this repository's DESIGN.md before UI/copy changes.
- Preserve established product visuals and native platform behavior; do not invent a new visual identity or copy another app.
- Avoid template sections, unmotivated gradients/glows/glass, repeated identical cards, generic icons, fake metrics/testimonials, hype copy, dead controls, and comments that merely restate code.
- Any new interaction must work. Any claim must have source. Include empty/loading/error/offline/focus states, keyboard support, contrast and reduced-motion behavior.
- Run the core anti-slop Delivery Gate and relevant subskill checklist; report evidence. A failed gate blocks merge.

## 9. Definition of done for each task

- Requirement IDs and acceptance criteria are named in the PR.
- Source changes are minimal and covered by regression tests.
- Relevant tests/builds actually ran; pass/fail/skipped states are stated honestly.
- Exact head SHA is in the PR body; no stale CI is treated as current.
- CHANGELOG.md and relevant docs are updated.
- UI has real runtime evidence or is explicitly marked unverified.
- No secrets, generated installers, logs, user data, or temporary artifacts are committed.
- PR is merged by PR Gate; main workflow on merge SHA passes before next task.

## 10. Post-RC backlog

After the 25-day RC sprint: iOS native exploration, Tauri migration decision, WASAPI auto-align, verified additional native timing providers, full extension SDK/plugin ecosystem, advanced community engagement, larger corpus partnerships, and sustained post-launch moderation. These must earn priority from measured user benefit and maintainability, not novelty.