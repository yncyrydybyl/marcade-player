#!/usr/bin/env bash
# Provision a booted emulator so Element X can reach + trust the local ESS
# cluster and log into Marcade's QR flow. Fully automatic (needs `adb root`,
# which the google_apis image allows).
#
#   scripts/emu/provision.sh
#
# Steps: root ▸ /etc/hosts for *.ess.test ▸ install CA ▸ install Element X.
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

# --- 0. obtain the cluster CA -------------------------------------------------
if [ ! -f "$CA_CRT" ]; then
  log "fetching cluster CA into $CA_CRT"
  # Prefer a known local source; fall back to extracting from the live chain.
  if   [ -f "$HOME/projects/element/local-ess-cluster/ess-ca.crt" ]; then
    cp "$HOME/projects/element/local-ess-cluster/ess-ca.crt" "$CA_CRT"
  else
    die "CA not found — point CA_CRT at the ESS root CA (CN=ess-ca)"
  fi
fi
FP=$(openssl x509 -in "$CA_CRT" -noout -sha256 -fingerprint | cut -d= -f2)
HASH=$(openssl x509 -in "$CA_CRT" -subject_hash_old -noout)
log "CA CN=$(openssl x509 -in "$CA_CRT" -noout -subject) hash=$HASH"
log "CA SHA-256 $FP"

# --- 1. root + writable system -----------------------------------------------
log "adb root + remount"
adbe root >/dev/null; "$ADB" -s "$SERIAL" wait-for-device
adbe remount >/dev/null 2>&1 || adbe remount >/dev/null 2>&1 || warn "remount noisy (ok if already rw)"

# --- 2. /etc/hosts: cluster names -> host loopback alias ----------------------
log "mapping ESS hostnames -> $HOST_ALIAS in /system/etc/hosts"
adbe shell 'cp /system/etc/hosts /system/etc/hosts.bak 2>/dev/null || true'
for h in "${ESS_HOSTS[@]}"; do
  adbe shell "grep -q ' $h\$' /system/etc/hosts || echo '$HOST_ALIAS $h' >> /system/etc/hosts"
done
adbe shell "grep ess.test /system/etc/hosts" | sed 's/^/    /'

# --- 3. install CA -----------------------------------------------------------
# The debug Element X build trusts USER CAs, so the user store is enough and is
# far simpler than the Android-14 conscrypt-APEX system-store dance.
log "installing CA into the user trust store (/data/misc/user/0/cacerts-added/$HASH.0)"
adbe push "$CA_CRT" /data/local/tmp/ess-ca.crt >/dev/null
adbe shell "mkdir -p /data/misc/user/0/cacerts-added && \
  cp /data/local/tmp/ess-ca.crt /data/misc/user/0/cacerts-added/$HASH.0 && \
  chown system:system /data/misc/user/0/cacerts-added/$HASH.0 && \
  chmod 644 /data/misc/user/0/cacerts-added/$HASH.0 && \
  chcon u:object_r:system_security_cacerts_file:s0 /data/misc/user/0/cacerts-added/$HASH.0 2>/dev/null; \
  restorecon /data/misc/user/0/cacerts-added/$HASH.0 2>/dev/null; true"
log "user CA installed."

# Optional: also drop into the system store (helps release builds). Best-effort.
adbe shell "cp /data/local/tmp/ess-ca.crt /system/etc/security/cacerts/$HASH.0 && \
  chmod 644 /system/etc/security/cacerts/$HASH.0 && \
  chcon u:object_r:system_security_cacerts_file:s0 /system/etc/security/cacerts/$HASH.0 2>/dev/null; true" \
  && log "system CA also installed" || warn "system-store CA skipped (read-only /system on API 34) — user store is enough for the debug build"

# --- 4. install Element X (x86_64 debug) -------------------------------------
[ -f "$ELEMENTX_APK" ] || die "Element X apk not found: $ELEMENTX_APK"
log "installing $(basename "$ELEMENTX_APK")"
adbe install -r -g "$ELEMENTX_APK" >/dev/null && log "installed $ELEMENTX_PKG" || die "install failed"
# Pre-grant camera so the QR scanner opens without a runtime prompt.
adbe shell pm grant "$ELEMENTX_PKG" android.permission.CAMERA 2>/dev/null || true

log "provision complete. Next: scripts/emu/run.sh"
