#!/usr/bin/env bash
# Builds bin/audio-capture for Apple Silicon (macOS 13+).
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "audio-capture can only be built on macOS" >&2
  exit 1
fi

mkdir -p bin
xcrun swiftc native/audio-capture.swift \
  -O \
  -target arm64-apple-macos13.0 \
  -framework AppKit \
  -framework AVFoundation \
  -framework ScreenCaptureKit \
  -framework CoreMedia \
  -framework CoreGraphics \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info.plist \
  -o bin/audio-capture
codesign --force --sign - bin/audio-capture
echo "Built bin/audio-capture ($(lipo -archs bin/audio-capture))"
