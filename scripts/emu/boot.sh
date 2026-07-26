#!/usr/bin/env bash
# Boot the QR-test AVD headless with the loopback camera as back camera.
#
#   scripts/emu/boot.sh
#
# Env knobs: AVD, EMU_PORT, EMU_GPU (default swiftshader_indirect),
#            EMU_WINDOW=1 to show a window, EMU_ACCEL (auto|off).
#
# NOTE (2026-07): on the dev host `frazzy` (kernel 7.1.x-ogc / Fedora 44) the
# bundled qemu-system-x86_64 (emulator 36.5.x) SIGSEGVs ~80-120s into every
# boot, for every combination of gpu / -no-window / accel / camera. Confirmed
# via 7 coredumps (coredumpctl). This is an emulator↔kernel incompatibility,
# NOT a Marcade issue. Run these scripts on a host with a compatible emulator,
# or replace the local emulator build. Everything downstream is verified-ready.
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

GPU="${EMU_GPU:-swiftshader_indirect}"
ACCEL="${EMU_ACCEL:-auto}"
WINDOW_ARG="-no-window"; [ "${EMU_WINDOW:-0}" = "1" ] && WINDOW_ARG=""

# The emulator only enumerates webcam0 once something streams to the loopback,
# so make sure the feed is up first.
if ! pgrep -f "v4l2 $CAM_DEV" >/dev/null; then
  warn "camera feed not running — starting placeholder feed"
  "$(dirname "$0")/feed-cam.sh"
fi

log "webcams the emulator can see:"
"$EMULATOR" -webcam-list 2>/dev/null | sed 's/^/    /' || true

log "booting $AVD on port $PORT (gpu=$GPU accel=$ACCEL ${WINDOW_ARG:-windowed})"
"$EMULATOR" -avd "$AVD" \
  -camera-back webcam0 -camera-front none \
  -gpu "$GPU" -accel "$ACCEL" \
  -no-audio -no-boot-anim -no-snapshot -wipe-data -no-metrics \
  -writable-system -port "$PORT" \
  $WINDOW_ARG >"$SCRATCH/emu.log" 2>&1 &
echo $! > "$SCRATCH/emu.pid"

wait_boot
log "emulator ready: $SERIAL"
