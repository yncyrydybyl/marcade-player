#!/usr/bin/env bash
# Feed a still image into the v4l2loopback device the emulator uses as its back
# camera (webcam0). Run once with a placeholder before booting the emulator so
# `-camera-back webcam0` enumerates it; re-run with the QR PNG at scan time.
#
#   scripts/emu/feed-cam.sh [image.png]     # default: a "waiting" placeholder
#
# Requires: ffmpeg, a v4l2loopback device (CAM_DEV, default /dev/video0).
# Verify the emulator sees it:  $ANDROID_SDK_ROOT/emulator/emulator -webcam-list
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

IMG="${1:-$SCRATCH/placeholder.png}"

if [ ! -f "$IMG" ]; then
  log "no image given / found — generating placeholder"
  if command -v magick >/dev/null; then
    magick -size 640x480 xc:navy -gravity center -pointsize 28 -fill white \
      -annotate 0 "MARCADE CAM\n(waiting for QR)" "$SCRATCH/placeholder.png"
  else
    ffmpeg -y -f lavfi -i color=c=navy:s=640x480 -frames:v 1 "$SCRATCH/placeholder.png" >/dev/null 2>&1
  fi
  IMG="$SCRATCH/placeholder.png"
fi

[ -e "$CAM_DEV" ] || die "no loopback device at $CAM_DEV (is v4l2loopback loaded?)"

log "stopping any previous feed"
pkill -f "v4l2 $CAM_DEV" 2>/dev/null || true
sleep 1

log "feeding $IMG -> $CAM_DEV (640x480 yuyv422, looping)"
# -re paces to realtime; -stream_loop -1 loops the single frame forever.
setsid ffmpeg -loglevel warning -stream_loop -1 -re -i "$IMG" \
  -pix_fmt yuyv422 -s 640x480 -r 15 -f v4l2 "$CAM_DEV" \
  >"$SCRATCH/cam-feed.log" 2>&1 < /dev/null &
echo $! > "$SCRATCH/cam-feed.pid"
sleep 2
kill -0 "$(cat "$SCRATCH/cam-feed.pid")" 2>/dev/null \
  && log "feed running (pid $(cat "$SCRATCH/cam-feed.pid"))" \
  || die "feed died — see $SCRATCH/cam-feed.log"
