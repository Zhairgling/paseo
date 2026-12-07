#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IRISV2_DIR="${IRISV2_DIR:-$(dirname "$ROOT_DIR")/irisv2}"
IRISV2_BRANCH="${IRISV2_BRANCH:-texte-partage}"
IRISV2_REMOTE="${IRISV2_REMOTE:-git@github.com:Zhairgling/irisv2.git}"

RUST_CRATE_DIR="$ROOT_DIR/packages/app/modules/aju-ondevice-speech/rust"
JNI_OUT_DIR="$ROOT_DIR/packages/app/modules/aju-ondevice-speech/android/src/main/jniLibs"

if [ ! -d "$IRISV2_DIR/.git" ]; then
  git clone --branch "$IRISV2_BRANCH" "$IRISV2_REMOTE" "$IRISV2_DIR"
elif [ "${SKIP_IRISV2_PULL:-0}" != "1" ]; then
  git -C "$IRISV2_DIR" fetch -q origin "$IRISV2_BRANCH"
  git -C "$IRISV2_DIR" checkout -q "$IRISV2_BRANCH"
  git -C "$IRISV2_DIR" pull -q --ff-only origin "$IRISV2_BRANCH"
fi

mkdir -p "$JNI_OUT_DIR"

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ -z "${ANDROID_NDK_HOME:-}" ] && [ -d "$HOME/Library/Android/sdk/ndk" ]; then
  ANDROID_NDK_HOME="$(ls -d "$HOME/Library/Android/sdk/ndk"/* | sort -V | tail -n 1)"
  export ANDROID_NDK_HOME
fi

cargo ndk \
  --manifest-path "$RUST_CRATE_DIR/Cargo.toml" \
  -t arm64-v8a \
  -o "$JNI_OUT_DIR" \
  build --release

ls -lh "$JNI_OUT_DIR/arm64-v8a/libiris_texte_jni.so"
