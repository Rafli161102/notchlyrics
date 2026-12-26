# NotchLyrics Design Direction

This document records product-specific constraints and existing design intent. It is not permission to redesign the product or invent a new brand system. Preserve the current implementation's established tokens, type choices, iconography and platform-native interaction patterns unless a concrete usability defect justifies a scoped change.

## Product identity

NotchLyrics is a lyrics playback and synchronization utility with a community data layer. The interface should feel like a music instrument that gets out of the listener's way, not a generic SaaS dashboard.

## Hierarchy
1. Current track and active lyric timing are the primary visual information during playback.
2. Current lyric source, language, sync mode and provenance are secondary but inspectable.
3. Transport-adjacent controls, settings and diagnostics remain quiet until needed.
4. Community browsing and editing prioritize the lyric document, track identity, language and revision history over decoration.
5. Local lyrics must visibly distinguish local overrides from network/provider results.

## Preserve, do not homogenize
- macOS should follow established macOS conventions and respect the menu bar/notch geometry.
- Windows/Linux should preserve the current Electron desktop layout and each OS's window, focus and media-session behavior.
- Android must respect system bars, cutouts, safe areas, notification permission and overlay permission; an overlay is not the only interaction path.
- Browser surfaces should remain narrow, permission-aware and resilient to unavailable tabs/media.
- Community web uses the existing design choices in source code as its baseline; do not clone Spotify, Apple Music, Genius, Linear or another competitor.

## Visual decisions
- Inherit palette and type tokens from the current source. Do not introduce a new palette or font family merely to refresh the product.
- Prefer platform system typography where native text behavior matters; preserve multilingual fallback for Latin, Kana, Hangul, Hanzi and other scripts actually supported.
- Use album artwork colors only where the existing product already uses them and retain contrast checks.
- Motion should communicate lyric timing, active-line progression, focus or state transitions. Avoid ornamental motion that competes with playback; respect reduced-motion.
- Glass, blur, gradients, shadows, badges, card layouts and decorative backgrounds are allowed only with an articulated product purpose.
- UI hierarchy must differ where the task differs: playback overlay, lyric editor, moderation queue and settings should not be forced into one generic composition.

## Working dials
| Surface | ENERGY | RHYTHM | MOTION | Reason |
|---|---:|---:|---:|---|
| Desktop playback overlay | 2 | 2 | 2 | A restrained but perceptible cue for active lyric timing; no competing motion |
| Community reading/editing | 1 | 2 | 1 | Reading and precise editing need calm hierarchy and predictable controls |
| Android playback | 1 | 2 | 2 | OS permissions and safe-area constraints require stable controls with meaningful playback feedback |
| Browser extension/widget | 1 | 1 | 1 | Small surface, low distraction, limited space |

## Content and evidence
- Do not fabricate user counts, contributor counts, catalog size, ratings, testimonials, uptime, performance numbers or legal/security certifications.
- Distinguish a provider result, a local lyric, a community revision and an unverified draft.
- Explain synthesized timing as synthesized; never present it as native timing.
- Use literal, product-specific labels. Avoid generic AI marketing phrases or claims that cannot be demonstrated.

## Review check
- What user task does this change improve?
- Why does this composition suit this exact surface?
- Does it preserve the existing design language?
- What happens when lyrics, artwork, network, permissions or playback are absent?
- Can it be completed with keyboard, touch and assistive technology where relevant?
- Does it respect reduced motion and text scaling?

If these answers cannot be supported by the implementation, do not ship the change.