#!/bin/sh
# Builds the LGPL ffmpeg and ffprobe that ship inside Cerno for macOS (Apple
# Silicon): no GPL parts, no network, VideoToolbox for H.264, every decoder and
# demuxer so any source opens, and only the encoders and muxers Cerno uses.
# Cached per version, so the Mac Studio runner builds it once.
#   scripts/build-ffmpeg-mac.sh <out-dir>
set -eu
VERSION="n7.1.1"
# Bump BUILD when the configure line changes, so a cached build isn't reused.
# r2 (0.2.0): the s16le muxer, for the waveform's raw samples.
BUILD="r2"
OUT="$1"
CACHE="${HOME}/Library/Caches/cerno-ffmpeg/${VERSION}-${BUILD}-$(uname -m)"
if [ -x "$CACHE/ffmpeg" ] && [ -x "$CACHE/ffprobe" ]; then
  cp "$CACHE/ffmpeg" "$CACHE/ffprobe" "$OUT/"
  exit 0
fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
curl -fsSL "https://github.com/FFmpeg/FFmpeg/archive/refs/tags/${VERSION}.tar.gz" | tar -xz -C "$WORK"
cd "$WORK/FFmpeg-${VERSION}"
./configure \
  --cc=clang --arch=arm64 \
  --extra-cflags="-mmacosx-version-min=11.0" --extra-ldflags="-mmacosx-version-min=11.0" \
  --disable-gpl --disable-nonfree --disable-autodetect --disable-doc --disable-debug \
  --disable-ffplay --disable-network --disable-indevs --disable-outdevs \
  --enable-zlib --enable-videotoolbox --enable-audiotoolbox \
  --disable-encoders --enable-encoder=h264_videotoolbox,aac,mjpeg,png,pcm_s16le,wrapped_avframe \
  --disable-muxers --enable-muxer=mp4,mov,ipod,image2,null,s16le \
  --disable-protocols --enable-protocol=file,pipe
make -j"$(sysctl -n hw.ncpu)" ffmpeg ffprobe
mkdir -p "$CACHE"
cp ffmpeg ffprobe "$CACHE/"
cp ffmpeg ffprobe "$OUT/"
