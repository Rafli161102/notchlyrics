# Site asset credits

All interface symbols on `notchlyrics.mrr.my.id` are open-source vector icons. No emoji are used anywhere in the markup, styles, or script.

## Icons

| Source | License | Used for |
| --- | --- | --- |
| [Lucide](https://github.com/lucide-icons/lucide) (`lucide-icons/lucide`) | ISC | Every UI icon: download, arrow-up-right, laptop, monitor, terminal, app-window, audio-lines, palette, languages, sliders, waves, play, pause, skip-back, skip-forward, copy, panel-top |
| [Simple Icons](https://github.com/simple-icons/simple-icons) (`simple-icons/simple-icons`) | CC0 1.0 | GitHub brand mark in the header, closing band, and footer |

Lucide icons are inlined as `<symbol>` sprites inside `index.html`. Path data is taken from the upstream repository (`main` branch, ISC licensed) and keeps Lucide's 24x24 viewBox with `stroke="currentColor"`, `stroke-width="1.75"`. The GitHub glyph is a single filled path from Simple Icons.

## Fonts (self-hosted)

| Family | Source | License | Used for |
| --- | --- | --- | --- |
| Inter Tight (variable 400–800, incl. italic) | [google/fonts](https://github.com/google/fonts) `ofl/intertight` | SIL Open Font License 1.1 | UI sans, headlines |
| Instrument Serif (regular + italic) | [google/fonts](https://github.com/google/fonts) `ofl/instrumentserif` | SIL Open Font License 1.1 | Italic serif accent words |
| JetBrains Mono (variable 400–700) | [google/fonts](https://github.com/google/fonts) `ofl/jetbrainsmono` | SIL Open Font License 1.1 | Mono annotations, labels, timers |
| Noto Serif JP / KR / SC, Noto Naskh Arabic, Noto Serif Devanagari | [google/fonts](https://github.com/google/fonts) `ofl/notoserifjp`, `ofl/notoserifkr`, `ofl/notoserifsc`, `ofl/notonaskharabic`, `ofl/notoserifdevanagari` | SIL Open Font License 1.1 | Lyric-field words in Japanese, Korean, Chinese, Arabic, Devanagari |

Latin `woff2` subsets of the three primary families are self-hosted under
`site/fonts/` and declared in `site/fonts.css` with `font-display: swap`.
The Noto script families for the lyric-field background load from Google
Fonts with `unicode-range` subsetting, so browsers only download the glyph
subsets actually used on the page; they are under the same OFL license.

## Upstream licenses

**ISC License (Lucide)**

```
Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

**SIL Open Font License 1.1 (Inter Tight, Instrument Serif, JetBrains Mono)**

The fonts above are distributed under the SIL Open Font License, Version 1.1.
Self-hosting the latin subsets is permitted; the font software may not be sold
by itself. Full license texts ship with the upstream families in the
`google/fonts` repository.

**CC0 1.0 Universal (Simple Icons)**

Simple Icons releases the SVG path data in this repository to the public domain
under CC0 1.0. Brand names and logos remain trademarks of their respective
owners; the GitHub mark is used only to link to the project's own repository.

## First-party artwork

- `assets/notchlyrics-icon.svg` and `assets/notchlyrics-banner.svg` are original
  NotchLyrics artwork (MIT, same as the application).
- Background orbs, grid, film grain (inline SVG `feTurbulence`), vinyl-disc
  grooves (CSS repeating gradients), and the spectrum waveform (canvas drawn by
  `app.js`) are generated in code: no third-party imagery, no stock photos, no
  icon fonts. The notch bezel, karaoke sweep, equalizer, slider, and marquee
  are likewise pure CSS.
