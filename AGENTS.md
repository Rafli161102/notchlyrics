# Repository Agent Instructions

## Product and engineering
- PRD.md is the product source of truth. ROADMAP_UNIVERSAL_PLATFORM_25D.md is the time-boxed execution order, not permission to weaken acceptance criteria.
- Inspect the exact current main SHA, open PRs, CI jobs, previews and changed-file overlap before changing anything.
- One implementation PR may be active at a time. Never create a second implementation branch/PR while another PR, review gate, CI run or preview is active.
- Keep changes atomic, test-driven and scoped to requirement IDs. Update CHANGELOG.md and relevant docs.
- Never fabricate test, benchmark, runtime, platform, device, user, corpus, legal, privacy or security evidence.
- Do not force-push, delete data/branches, alter secrets, make destructive migrations, change sensitive production configuration, or change auth/RLS/copyright/legal/admin policy without explicit owner approval. After independent PR Gate approval and all required exact-SHA checks/evidence pass, PR Gate may merge; after release gates pass, the designated workflow may tag, publish a release, and deploy the application automatically.
- Do not merge implementation PRs yourself; PR Gate owns merge after exact-SHA checks and review.
- Preserve existing app behavior and architecture unless a measured defect or requirement calls for change.

## anti-ai-slop — mode DURING
Apply this filter while planning and implementing, not only after a feature is complete. Before UI, copy, layout, mobile, animation, dashboard, accessibility or visual-system work:
1. Read root antislop.md.
2. Read DESIGN.md for NotchLyrics-specific direction.
3. Read the relevant task skill below.
4. Record why any major visual or copy decision serves this exact product surface.
5. Run the anti-slop Delivery Gate and relevant skill checklist before asking for review. A failed hard gate blocks merge.

Installed upstream skill set:
- Core: antislop.md, skills/antislop/SKILL.md
- Taxonomy/audit: skills/antislop-master/SKILL.md
- UI: skills/antislop-ui/SKILL.md
- Layout: skills/antislop-layout/SKILL.md
- Copy: skills/antislop-copywriting/SKILL.md
- People/accessibility: skills/antislop-human/SKILL.md
- Responsive web: skills/antislop-layoutmobile/SKILL.md
- Native mobile: skills/antislop-mobile/SKILL.md
- Dashboard/data: skills/antislop-dashboard/SKILL.md
- Forms/states: skills/antislop-forms/SKILL.md
- Motion: skills/antislop-motion/SKILL.md
- Navigation: skills/antislop-nav/SKILL.md
- Authenticity/evidence: skills/antislop-authenticity/SKILL.md
- Design system: skills/antislop-designsystem/SKILL.md
- Imagery: skills/antislop-imagery/SKILL.md
- Code/comments: skills/antislop-code/SKILL.md
- Shared rule routing: skills/slop/SKILL.md

Use mode DURING for all future work in this repository. Do not ask the owner to choose between DURING/AFTER again.