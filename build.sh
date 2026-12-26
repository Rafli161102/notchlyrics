#!/usr/bin/env zsh
set -euo pipefail

# TouchBarLyrics — reproducible local build (direct swiftc; no Xcode project).
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="${APP_NAME:-TouchBarLyrics}"
BUNDLE_ID="${BUNDLE_ID:-com.user.TouchBarLyrics}"
BUILD_DIR="${BUILD_DIR:-$ROOT/.build}"
APP_PATH="$BUILD_DIR/$APP_NAME.app"
CONTENTS="$APP_PATH/Contents"
MACOS_DIR="$CONTENTS/MacOS"

VERSION="${VERSION:-$(<"$ROOT/VERSION")}"
BUILD_NUMBER="${BUILD_NUMBER:-$(<"$ROOT/BUILD_NUMBER" 2>/dev/null || echo 1)}"
CODESIGN_IDENTITY="${CODESIGN_IDENTITY:--}"   # '-' = ad-hoc; use Developer ID Application for release
INSTALL_APP="${INSTALL_APP:-$HOME/Applications/$APP_NAME.app}"
SWIFTC="${SWIFTC:-xcrun swiftc}"

print() { printf '%s\n' "$*"; }

print "==> Building $APP_NAME $VERSION ($BUILD_NUMBER)"
print "    identity: ${CODESIGN_IDENTITY}"
print "    output:   $APP_PATH"

# Parse flags: --install, --universal, --package
DO_INSTALL=0
DO_UNIVERSAL=0
DO_PACKAGE=0
for arg in "$@"; do
  case "$arg" in
    --install) DO_INSTALL=1 ;;
    --universal) DO_UNIVERSAL=1 ;;
    --package) DO_PACKAGE=1 ;;
  esac
done

mkdir -p "$BUILD_DIR"
rm -rf "$APP_PATH"
mkdir -p "$MACOS_DIR" "$CONTENTS/Resources"

# Plist source kept in repo; versions are injected below.
cp "$ROOT/Info.plist" "$CONTENTS/Info.plist"
if [[ -f "$ROOT/assets/AppIcon.icns" ]]; then
  cp "$ROOT/assets/AppIcon.icns" "$CONTENTS/Resources/AppIcon.icns"
fi

FRAMEWORKS=(
  -framework Cocoa
  -framework QuartzCore
  -framework CoreAudio
  -framework Accelerate
  -framework AudioToolbox
  -framework ImageIO
)

# Compile all app sources; universal Mach-O (arm64 + x86_64) when --universal is set.
if [[ "$DO_UNIVERSAL" -eq 1 ]]; then
  print "    arch:     universal (arm64 + x86_64)"
  ${=SWIFTC} -O -swift-version 5 -target arm64-apple-macosx14.2 "${FRAMEWORKS[@]}" -o "$BUILD_DIR/$APP_NAME-arm64" "$ROOT"/*.swift "$ROOT"/Localization/*.swift
  ${=SWIFTC} -O -swift-version 5 -target x86_64-apple-macosx14.2 "${FRAMEWORKS[@]}" -o "$BUILD_DIR/$APP_NAME-x86_64" "$ROOT"/*.swift "$ROOT"/Localization/*.swift
  lipo -create "$BUILD_DIR/$APP_NAME-arm64" "$BUILD_DIR/$APP_NAME-x86_64" -output "$MACOS_DIR/$APP_NAME"
  rm -f "$BUILD_DIR/$APP_NAME-arm64" "$BUILD_DIR/$APP_NAME-x86_64"
else
  ${=SWIFTC} -O -swift-version 5 "${FRAMEWORKS[@]}" -o "$MACOS_DIR/$APP_NAME" "$ROOT"/*.swift "$ROOT"/Localization/*.swift
fi

# Bundle MediaRemoteAdapter automatically when present on the build machine (makes .app portable without Atoll)
BUNDLE_ADAPTER="${BUNDLE_ADAPTER:-1}"
if [[ "$BUNDLE_ADAPTER" -eq 1 ]]; then
  ADAPTER_SRC_DIR=""
  if [[ -x "/Applications/Atoll.app/Contents/Resources/mediaremote-adapter.pl" && -d "/Applications/Atoll.app/Contents/Resources/MediaRemoteAdapter.framework" ]]; then
    ADAPTER_SRC_DIR="/Applications/Atoll.app/Contents/Resources"
  elif [[ -x "$HOME/Library/Application Support/TouchBarLyrics/MediaRemoteAdapter/mediaremote-adapter.pl" ]]; then
    ADAPTER_SRC_DIR="$HOME/Library/Application Support/TouchBarLyrics/MediaRemoteAdapter"
  fi
  if [[ -n "$ADAPTER_SRC_DIR" ]]; then
    cp "$ADAPTER_SRC_DIR/mediaremote-adapter.pl" "$CONTENTS/Resources/mediaremote-adapter.pl"
    chmod +x "$CONTENTS/Resources/mediaremote-adapter.pl"
    cp -R "$ADAPTER_SRC_DIR/MediaRemoteAdapter.framework" "$CONTENTS/Resources/MediaRemoteAdapter.framework"
    print "    bundled:  MediaRemoteAdapter from $ADAPTER_SRC_DIR"
  fi
fi

/usr/libexec/PlistBuddy \
  -c "Set :CFBundleExecutable $APP_NAME" \
  -c "Set :CFBundleIdentifier $BUNDLE_ID" \
  -c "Set :CFBundleShortVersionString $VERSION" \
  -c "Set :CFBundleVersion $BUILD_NUMBER" \
  "$CONTENTS/Info.plist"

plutil -lint "$CONTENTS/Info.plist"

# === RUST CORE INTEGRATION (optional; never fails the app build) ===
if command -v cargo >/dev/null 2>&1; then
  print "==> Building Rust core library"
  HOST_OS=$(uname -s)
  RUST_ARTIFACT=""
  RUST_TARGETS=()
  case "$HOST_OS" in
    Darwin*)
      RUST_ARTIFACT="libnotchlyrics_core.dylib"
      RUST_TARGETS=("aarch64-apple-darwin" "x86_64-apple-darwin")
      for t in "${RUST_TARGETS[@]}"; do
        rustup target add "$t" >/dev/null 2>&1 || true
      done
      ;;
    Linux*)
      RUST_ARTIFACT="libnotchlyrics_core.so"
      RUST_TARGETS=("x86_64-unknown-linux-gnu")
      ;;
    MINGW*|MSYS*|CYGWIN*|Windows_NT)
      RUST_ARTIFACT="notchlyrics_core.dll"
      RUST_TARGETS=("x86_64-pc-windows-msvc")
      ;;
  esac

  if [[ ${#RUST_TARGETS[@]} -eq 0 ]]; then
    print "    warning: unsupported OS ($HOST_OS) for Rust build, skipping"
  else
    ALL_OK=1
    for t in "${RUST_TARGETS[@]}"; do
      if (cd "$ROOT/core" && cargo build --release --target "$t"); then
        :
      else
        ALL_OK=0
        print "    warning: Rust target $t build failed, continuing"
      fi
    done

    if [[ "$ALL_OK" -eq 1 ]]; then
      if [[ "$HOST_OS" == Darwin* ]]; then
        RUST_OUT="$CONTENTS/Resources/$RUST_ARTIFACT"
        mkdir -p "$CONTENTS/Resources"
        lipo -create -output "$RUST_OUT" \
          "$ROOT/core/target/aarch64-apple-darwin/release/$RUST_ARTIFACT" \
          "$ROOT/core/target/x86_64-apple-darwin/release/$RUST_ARTIFACT"
        lipo -verify_arch arm64 x86_64 "$RUST_OUT"
        print "    bundled:  $RUST_ARTIFACT (universal)"
      else
        RUST_SRC="$ROOT/core/target/${RUST_TARGETS[0]}/release/$RUST_ARTIFACT"
        if [[ -f "$RUST_SRC" ]]; then
          cp "$RUST_SRC" "$ROOT/"
          print "    bundled:  $RUST_ARTIFACT"
        else
          print "    warning: Rust artifact not found at $RUST_SRC, continuing without it"
        fi
      fi
    else
      print "    warning: one or more Rust targets failed; skipping Rust core bundle"
    fi
  fi
else
  print "==> Rust core skipped: cargo not found in PATH"
fi


# Sign the bundled Rust core dylib (if present) so the app signature covers it.
if [[ -f "$CONTENTS/Resources/libnotchlyrics_core.dylib" ]]; then
  if [[ "$CODESIGN_IDENTITY" == "-" ]]; then
    codesign --force --deep --sign - "$CONTENTS/Resources/libnotchlyrics_core.dylib"
  else
    codesign --force --deep --sign "$CODESIGN_IDENTITY" \
      --options runtime \
      --timestamp \
      "$CONTENTS/Resources/libnotchlyrics_core.dylib"
  fi
fi
if [[ "$CODESIGN_IDENTITY" == "-" ]]; then
  codesign --force --deep --sign - "$APP_PATH"
else
  codesign --force --deep --sign "$CODESIGN_IDENTITY" \
    --options runtime \
    --timestamp \
    "$APP_PATH"
fi

codesign --verify --deep --strict "$APP_PATH"
print "==> Built and verified: $APP_PATH"

# Optional: ./build.sh --install
if [[ "$DO_INSTALL" -eq 1 ]]; then
  print "==> Installing to $INSTALL_APP"
  mkdir -p "$(dirname "$INSTALL_APP")"
  rm -rf "$INSTALL_APP"
  cp -R "$APP_PATH" "$INSTALL_APP"

  # Re-sign after copying; ad-hoc identity unless explicitly overridden.
  if [[ "$CODESIGN_IDENTITY" == "-" ]]; then
    codesign --force --deep --sign - "$INSTALL_APP"
  else
    codesign --force --deep --sign "$CODESIGN_IDENTITY" \
      --options runtime \
      --timestamp \
      "$INSTALL_APP"
  fi
  codesign --verify --deep --strict "$INSTALL_APP"
  touch "$INSTALL_APP"
  print "==> Installed: $INSTALL_APP"
  print "    restart: launchctl kickstart -k gui/\$(id -u)/com.user.touchbarlyrics"
fi

# Optional: ./build.sh --package (distributable macOS zip archive)
if [[ "$DO_PACKAGE" -eq 1 ]]; then
  ZIP_OUT="$BUILD_DIR/$APP_NAME-$VERSION-macOS.zip"
  rm -f "$ZIP_OUT"
  /usr/bin/ditto -c -k --keepParent "$APP_PATH" "$ZIP_OUT"
  print "==> Packaged archive: $ZIP_OUT"
fi
