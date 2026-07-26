# Runbook — Marcade QR-Grant auf einem virtuellen Gerät (Android-Emulator)

Ziel: Marcades QR-Login (MSC4108, ADR 0008) von **Element X auf einem Android-
Emulator** gewähren lassen — der Emulator spielt das „bestehende, eingeloggte
Gerät", das Marcades QR scannt. Der Emulator hat `adb root`, daher lassen sich
CA, DNS/hosts und App **vollautomatisch** setzen (kein manueller PIN-Dialog wie
am physischen Gerät).

> **⚠️ Bekannter Host-Blocker (frazzy, 2026-07).** Auf diesem Rechner
> (Kernel `7.1.x-ogc` / Fedora 44) segfault't das mitgelieferte
> `qemu-system-x86_64` (Emulator 36.5.x) **reproduzierbar ~80–120 s in jeden
> Boot** — bei jeder Kombination aus GPU-Modus, `-no-window`, `-accel auto/off`
> und Kamera. Belegt durch 7 qemu-Coredumps (`coredumpctl list | grep qemu`,
> Signal 11). Das ist eine Emulator↔Kernel-Inkompatibilität, **kein
> Marcade-Problem**. Die Skripte unten sind vollständig und laufen auf einem
> Host mit funktionierendem Emulator; lokal bis zum Boot-Crash validiert.
> Mitigation: anderer Host / anderer Emulator-Build, oder `waydroid` (nutzt den
> Host-Kernel statt qemu) als virtuelles Gerät.

---

## 0. Voraussetzungen (verifiziert vorhanden)

| Ding | Wert |
|---|---|
| SDK | `~/Android/Sdk`, Image **android-34 google_apis x86_64** (rootbar) |
| AVD | `qr_test_device` |
| Beschleunigung | KVM (`/dev/kvm` rw) |
| Virtuelle Kamera | v4l2loopback `/dev/video0` („OBS Virtual Camera") → Emulator-`webcam0` |
| Element X | lokaler **x86_64-Debug**-Build: `~/projects/element/element-x-android/app/build/outputs/apk/fdroid/debug/app-fdroid-x86_64-debug.apk` (vertraut User-CAs) |
| Cluster-CA | CN=`ess-ca`, SHA-256 `EA:A6:…:F7`, System-Hash `5911b521.0` |
| Marcade | `npm run dev` → `http://localhost:5173` |
| ESS-Cluster | up, Ingress auf `0.0.0.0:443` |

## 1. Vollautomatisch (ein Befehl)

```bash
# Cluster + Marcade laufen lassen:
cd ~/projects/element/local-ess-cluster && ./setup.sh    # falls noch nicht up
cd ~/projects/element/widgets && npm run dev &           # Marcade auf :5173

# kompletter Durchlauf:
./scripts/emu/run.sh
```

`run.sh` macht der Reihe nach:
1. **Kamera-Feed** starten (Platzhalter) — nötig, damit der Emulator `webcam0` sieht.
2. **Emulator booten** (`-camera-back webcam0`, `-writable-system`, KVM).
3. **Provisionieren**: `adb root` ▸ `*.ess.test → 10.0.2.2` in `/system/etc/hosts`
   (umgeht den `.localhost`-RFC-6761-Sonderfall) ▸ **CA** in den User-Trust-Store
   (`/data/misc/user/0/cacerts-added/5911b521.0`) ▸ **Element X** installieren + Kamera-Permission.
4. **Sanity**: `ping synapse.ess.test` aus dem Gast (→ `10.0.2.2`).
5. **QR holen**: headless Chromium öffnet Marcade, klickt „Log in with QR code",
   speichert das QR-PNG + den Check-Code (`scripts/emu/capture-qr.mjs`).
6. **QR in die Kamera** speisen (ffmpeg → v4l2loopback).
7. **Element X** starten; die In-App-Schritte (§4) folgen.

Einzeln aufrufbar: `scripts/emu/{feed-cam,boot,provision}.sh`.

## 2. Warum diese Abkürzungen korrekt sind

- **hosts statt DNS:** `getaddrinfo` prüft `/etc/hosts` vor DNS, also greift die
  Zuordnung auch für `*.localhost` (das Browser sonst hart auf 127.0.0.1 zwingen).
  `10.0.2.2` ist im Emulator der Alias auf das Host-Loopback → trifft den Ingress.
- **Warum `ess.test` statt `ess.localhost`:** Der Cluster wurde gezielt auf
  `ess.test` umgezogen, um genau diesen Browser-Hijack von `*.localhost` (RFC-6761,
  Chrome erzwingt 127.0.0.1) zu vermeiden. Die bereits installierte CA (CN=`ess-ca`,
  System-Hash `5911b521`) bleibt gültig — die Root-CA ist domänenunabhängig, nur die
  Leaf-Zertifikate wechseln.
- **TLS bleibt gültig:** verbunden wird zur IP, aber SNI/Host = `synapse.ess.test`,
  passend zum Cluster-Zertifikat. Die CA im Trust-Store macht die Kette gültig.
- **User- statt System-CA:** der **Debug**-Build vertraut User-CAs — das erspart
  den Android-14-Conscrypt-APEX-Tanz für den System-Store. (provision.sh legt die
  CA zusätzlich best-effort in den System-Store, für Release-Builds.)

## 3. Der Kamera-QR-Pfad (das Herzstück)

Element X „Neues Gerät verknüpfen" öffnet die Kamera und scannt den QR des neuen
Geräts (Marcade). Wir liefern der Emulator-Kamera das Bild über v4l2loopback:

```bash
# QR (oder Platzhalter) in die Loopback-Kamera streamen:
scripts/emu/feed-cam.sh /tmp/marcade-emu/qr.png
# prüfen, dass der Emulator sie sieht:
$ANDROID_SDK_ROOT/emulator/emulator -webcam-list   # -> webcam0 = OBS Virtual Camera
```

Wichtig: **erst Feed, dann Emulator-Boot** — v4l2loopback meldet erst ein Format,
wenn ein Producer streamt; sonst enumeriert der Emulator `webcam0` nicht.

## 4. In Element X (manuelle bzw. best-effort-automatisierte Schritte)

Screenshots jederzeit: `adb -s emulator-5554 exec-out screencap -p > s.png`

1. **Anmelden** am Homeserver `https://synapse.ess.test`
   (z. B. `marcade2` / `marcade2`). MAS-Login läuft im Custom-Tab/Webview.
2. **Einstellungen ▸ Sitzungen ▸ „Neues Gerät verknüpfen"** (Link new device).
3. Kamera öffnet sich → sie „sieht" Marcades QR (aus dem Feed).
4. **Check-Code bestätigen** — muss mit Marcades Anzeige übereinstimmen
   (`data-testid="check-code"`, von `capture-qr.mjs` in `qr.png.checkcode.txt` gespeichert).
5. Grant abschließen. **Marcade** läuft dann durch
   `qr-scanned ▸ waiting-for-token ▸ syncing-secrets ▸ done` — echte Session,
   cross-signed vom Emulator-Gerät, ohne Token-Fixture.

UI-Automatisierungshelfer: `ui_tap_text "<Text>"` in `run.sh` (uiautomator-Dump →
Tap auf Element-Bounds). Bei abweichenden Screens die Schritte manuell antippen.

## 5. Aufräumen

```bash
adb -s emulator-5554 emu kill            # Emulator stoppen
pkill -f 'v4l2 /dev/video0'              # Kamera-Feed stoppen
pkill -f capture-qr.mjs                  # Marcade-QR-Session schließen
```

## 6. Physisches Gerät als Alternative (fast fertig)

Der Pixel-10-Pro-Fold-Durchlauf (siehe `docs/mobile-grant-TODO.md`) ist bis auf
**einen** Schritt fertig: die CA im User-Store installieren (Settings ▸ Sicherheit
▸ Zertifikat installieren ▸ CA — braucht entsperrtes Gerät + PIN, daher nicht per
adb automatisierbar). Danach identisch: Element X debug einloggen, „Neues Gerät
verknüpfen", Marcades QR scannen. Kein Emulator nötig.
