#!/usr/bin/env bash
# End-to-end Marcade QR-grant simulation on a virtual device.
#
#   scripts/emu/run.sh
#
# Pipeline (stages 1-6 are fully automatic; the in-Element-X taps in stage 7 are
# best-effort UI automation — if a screen differs, the script prints the manual
# action from docs/mobile-emulator-runbook.md and continues).
#
# Prereq: Marcade dev server running (npm run dev) and the local ESS cluster up.
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"
HERE="$(cd "$(dirname "$0")" && pwd)"

# tap a node by its visible text via uiautomator; returns non-zero if not found
ui_tap_text() {
  local text="$1" dump coords
  dump=$(adbe exec-out uiautomator dump /dev/tty 2>/dev/null | tr '>' '>\n')
  coords=$(echo "$dump" | grep -o "text=\"$text\"[^/]*bounds=\"\[[0-9,]*\]\[[0-9,]*\]\"" | grep -o 'bounds="\[[0-9,]*\]\[[0-9,]*\]"' | head -1)
  [ -z "$coords" ] && return 1
  local x1 y1 x2 y2
  read -r x1 y1 x2 y2 < <(echo "$coords" | grep -o '[0-9]*' | paste -sd' ')
  adbe shell input tap $(((x1+x2)/2)) $(((y1+y2)/2))
}

shot() { adbe exec-out screencap -p > "$SCRATCH/$1.png" 2>/dev/null && log "screenshot: $SCRATCH/$1.png"; }

log "STAGE 1 — start virtual camera feed (placeholder)"
"$HERE/feed-cam.sh"

log "STAGE 2 — boot emulator"
"$HERE/boot.sh"

log "STAGE 3 — provision (root, hosts, CA, Element X)"
"$HERE/provision.sh"

log "STAGE 4 — sanity: resolve + reach the cluster from the guest"
adbe shell ping -c1 -W2 synapse.ess.test | head -1 || warn "ping failed"

log "STAGE 5 — capture Marcade's login QR (headless browser)"
pkill -f capture-qr.mjs 2>/dev/null || true
( cd "$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || echo "$HERE/../..")" \
  && node "$HERE/capture-qr.mjs" "$SCRATCH/qr.png" >"$SCRATCH/capture-qr.log" 2>&1 & )
# wait for the QR png to appear
for _ in $(seq 1 40); do [ -f "$SCRATCH/qr.png" ] && break; sleep 2; done
[ -f "$SCRATCH/qr.png" ] || die "QR was not produced — see $SCRATCH/capture-qr.log"
[ -f "$SCRATCH/qr.png.checkcode.txt" ] && log "Marcade check code: $(cat "$SCRATCH/qr.png.checkcode.txt")"

log "STAGE 6 — feed the QR into the virtual camera"
"$HERE/feed-cam.sh" "$SCRATCH/qr.png"

log "STAGE 7 — Element X: sign in, then scan Marcade's QR (best-effort UI automation)"
adbe shell monkey -p "$ELEMENTX_PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 6; shot 10-elementx-launch
cat <<EOF

  ┌─ Element X is now running on $SERIAL ──────────────────────────────────┐
  │ The remaining in-app steps depend on the exact build's screens. Drive   │
  │ them from docs/mobile-emulator-runbook.md (§ "In Element X"), or watch   │
  │ via screenshots:  adbe exec-out screencap -p > s.png                     │
  │                                                                          │
  │ 1. Sign in to  $HOMESERVER  (e.g. marcade2 / marcade2)          │
  │ 2. Settings ▸ Sessions ▸ "Link new device" ▸ scan (camera shows the QR) │
  │ 3. Confirm the check code matches Marcade's:                            │
  │       $( [ -f "$SCRATCH/qr.png.checkcode.txt" ] && cat "$SCRATCH/qr.png.checkcode.txt" )                                                            │
  └──────────────────────────────────────────────────────────────────────┘

EOF
log "camera is live with the QR; Marcade session is held open by capture-qr.mjs."
log "when the grant completes, Marcade's phase goes qr-scanned ▸ waiting-for-token ▸ done."
