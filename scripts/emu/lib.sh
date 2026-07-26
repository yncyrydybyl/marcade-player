#!/usr/bin/env bash
# Shared config + helpers for the Marcade emulator QR-grant simulation.
# Source this from the other scripts:  . "$(dirname "$0")/lib.sh"
set -euo pipefail

# --- paths / SDK -------------------------------------------------------------
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}"
export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
EMULATOR="$ANDROID_SDK_ROOT/emulator/emulator"
ADB="${ADB:-adb}"                          # any adb sharing server :5037
AVD="${AVD:-qr_test_device}"               # google_apis x86_64, API 34
PORT="${EMU_PORT:-5554}"
SERIAL="emulator-$PORT"

# --- cluster / network -------------------------------------------------------
# The ESS ingress listens on the host at 0.0.0.0:443. From inside the emulator
# the host is reachable at 10.0.2.2, so we map the cluster names there via
# /etc/hosts (this also sidesteps the .localhost RFC-6761 special-casing).
HOST_ALIAS="${HOST_ALIAS:-10.0.2.2}"
ESS_HOSTS=(ess.test synapse.ess.test mas.ess.test element.ess.test account.ess.test)
HOMESERVER="https://synapse.ess.test"

# --- artifacts ---------------------------------------------------------------
SCRATCH="${SCRATCH:-/tmp/marcade-emu}"
mkdir -p "$SCRATCH"
CA_CRT="${CA_CRT:-$SCRATCH/ess-ca.crt}"    # populated by provision.sh
# Debug build: x86_64, trusts USER CAs (so we install into the user store).
ELEMENTX_APK="${ELEMENTX_APK:-$HOME/projects/element/element-x-android/app/build/outputs/apk/fdroid/debug/app-fdroid-x86_64-debug.apk}"
ELEMENTX_PKG="${ELEMENTX_PKG:-io.element.android.x.debug}"

# Marcade dev server (Vite). Started separately (npm run dev) or by run.sh.
MARCADE_URL="${MARCADE_URL:-http://localhost:5173}"

# v4l2 loopback device the emulator sees as webcam0 (verify: emulator -webcam-list)
CAM_DEV="${CAM_DEV:-/dev/video0}"

log()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*" >&2; exit 1; }

adbe() { "$ADB" -s "$SERIAL" "$@"; }

wait_boot() {
  log "waiting for $SERIAL to finish booting"
  "$ADB" -s "$SERIAL" wait-for-device
  local n=0
  until [ "$(adbe shell getprop sys.boot_completed 2>/dev/null | tr -dc 0-9)" = "1" ]; do
    n=$((n+1)); [ $n -gt 120 ] && die "boot timed out"
    pgrep -f qemu-system >/dev/null || die "emulator process died during boot (see emu log)"
    sleep 3
  done
  adbe shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  log "booted."
}
