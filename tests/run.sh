#!/usr/bin/env zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="${BUILD_DIR:-$ROOT/.build/tests}"
MODULE_CACHE="${CLANG_MODULE_CACHE_PATH:-/tmp/clang-module-cache-tests}"
mkdir -p "$BUILD_DIR" "$MODULE_CACHE"

xcrun swiftc \
  -module-cache-path "$MODULE_CACHE" \
  -swift-version 5 \
  -framework Cocoa \
  -framework CoreGraphics \
  -framework Foundation \
  -o "$BUILD_DIR/notch-tests" \
  "$ROOT/tests/NotchTests.swift" \
  "$ROOT/Localization.swift" \
  "$ROOT"/Localization/*.swift \
  "$ROOT/ThemeEnums.swift" \
  "$ROOT/TouchBarTheme.swift" \
  "$ROOT/DisplayMode.swift" \
  "$ROOT/NotchGeometry.swift"

"$BUILD_DIR/notch-tests"

xcrun swiftc \
  -module-cache-path "$MODULE_CACHE" \
  -swift-version 5 \
  -framework Cocoa \
  -framework QuartzCore \
  -framework CoreAudio \
  -framework Accelerate \
  -framework AudioToolbox \
  -o "$BUILD_DIR/core-tests" \
  "$ROOT/tests/CoreEngineTests.swift" \
  "$ROOT/Localization.swift" \
  "$ROOT"/Localization/*.swift \
  "$ROOT/ThemeEnums.swift" \
  "$ROOT/TouchBarTheme.swift" \
  "$ROOT/TextRomanizer.swift" \
  "$ROOT/ArtworkPaletteExtractor.swift" \
  "$ROOT/LyricsModelsAndCache.swift" \
  "$ROOT/LyricsParserAndFetcher.swift" \
  "$ROOT/LyricsParserAndFetcher+Parsing.swift" \
  "$ROOT/LyricsParserAndFetcher+Scoring.swift" \
  "$ROOT/LyricsParserAndFetcher+Sources.swift" \
  "$ROOT/LyricsParserAndFetcher+AsianSources.swift" \
  "$ROOT/LyricsParserAndFetcher+Fallback.swift" \
  "$ROOT/RustBridge.swift" \
  "$ROOT/VocalAutoSyncEngine.swift" \
  "$ROOT/VocalAutoSyncEngine+Alignment.swift" \
  "$ROOT/VocalAutoSyncEngine+DSP.swift" \
  "$ROOT/TouchBarLyricsView.swift" \
  "$ROOT/TouchBarLyricsView+Transitions.swift" \
  "$ROOT/TouchBarLyricsView+Rendering.swift" \
  "$ROOT/NotchGeometry.swift" \
  "$ROOT/NotchLyricsWindowController.swift"

NOTCHLYRICS_REPO_ROOT="$ROOT" "$BUILD_DIR/core-tests"
