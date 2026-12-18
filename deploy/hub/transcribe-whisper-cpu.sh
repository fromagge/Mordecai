#!/bin/sh
set -eu
model="${WHISPER_MODEL:-/var/lib/switchboard/models/ggml-base.en.bin}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
ffmpeg -nostdin -loglevel error -i "$1" -ar 16000 -ac 1 -c:a pcm_s16le "$tmp/audio.wav"
exec whisper-cli -m "$model" -nt -np -f "$tmp/audio.wav"
