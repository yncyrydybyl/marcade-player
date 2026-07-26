# Research — Android-Emulator (qemu) SIGSEGV auf Bazzite (Kernel 7.1-ogc)

> Kontext: Für den Marcade-QR-Grant sollte Element X auf einem Android-Emulator
> als „bestehendes Gerät" laufen. Der Emulator crasht auf diesem Host
> reproduzierbar. Diese Datei hält die Diagnose + Web-Recherche fest.

## Symptom
`qemu-system-x86_64(-headless)` bekommt **SIGSEGV (11)** reproduzierbar
~60–150 s in **jeden** Boot, unmittelbar nach der Logzeile
„Emulator is performing a full startup" und **bevor** der Gast-`adbd` hochkommt
(Gast-`logcat`/`dmesg` bleiben leer). 11 Coredumps in
`/var/lib/systemd/coredump/`. Emulator-Konsole (5554) öffnet nie.

## Host
- **Bazzite** (bazzite-gnome, immutable Fedora-44-Silverblue, ostree)
- Kernel **7.1.3-ogc3.4.fc44** (Gaming-Kernel, GCC 16, binutils 2.46)
- **glibc 2.43**, Mesa **26.1.4**
- Android-Emulator **36.5.10 und 36.6.11** (beide betroffen), AVD android-34 google_apis x86_64
- KVM vorhanden & nutzbar; CPU avx/avx2/avx512/f16c

## Getestete Varianten — alle crashen identisch
`-accel auto` (KVM) · `-accel off` (TCG) · `-gpu swiftshader_indirect` · `-gpu guest`
· `-gpu swiftshader` (korrekter, nicht-deprecateter Modus) · `-no-window` · mit Fenster
· mit/ohne `-camera-back webcam0` · mit/ohne `-wipe-data`
· `VK_LOADER_LAYERS_DISABLE=~implicit~` · `Vulkan = off` in advancedFeatures.ini
· `ANDROID_EMULATOR_USE_SYSTEM_LIBS=1`.

## Entscheidender Test: die drei Standard-Hypothesen sind widerlegt
Die Web-Recherche (Quellen unten) nannte drei bekannte Ursachen. Lokal getestet:

| Hypothese | Test | Ergebnis |
|---|---|---|
| **1. Implizite Vulkan-Layer** (Steam-Overlay, gamescope-WSI, MangoHud, MESA device_select) crashen die Vulkan-Instanz | `Vulkan = off` ⇒ Log: „Feature 'Vulkan' (21) is overridden to 'disabled'", keine „Selecting Vulkan device"-Zeile, **keine** Host-Layer/Mesa geladen | **widerlegt** — crasht trotzdem |
| **2. glibc 2.43 / Kernel 7.1 vs. gebündeltes qemu** | Crash unabhängig von KVM/TCG, GPU, Fenster, Kamera; früh im Gast-Boot; „cannot unmap ptr … protected range"-Warnung | **bleibt die wahrscheinliche Ursache** |
| **3. Gebündeltes libc++/tcmalloc vs. Host-Mesa 26.1** | bei `Vulkan = off` wird gar kein Mesa in den Prozess geladen | **widerlegt** — crasht trotzdem |

Fazit: **echte qemu ↔ Kernel-7.1/glibc-2.43-Inkompatibilität** im frühen Gast-Boot.
Kein Grafik-/Bibliotheks-Workaround greift.

## Warum die üblichen Auswege hier NICHT helfen
- **distrobox/toolbox** (Standard-Ausweg auf immutable Distros) teilt den **Host-Kernel 7.1** → eine Kernel-Interaktions-Regression bleibt. (Hülfe nur, wäre es rein userspace-/glibc-seitig — durch Test 3-Logik unwahrscheinlich.)
- **KVM aus (TCG)** ändert nichts → nicht der KVM-Pfad.
- Kein `gdb`/`elfutils` auf dem immutable Host → kein symbolisierter Backtrace lokal (Core-Top-Frame stripped, Sprung nach `n/a+0x0`).

## Verbleibende, nicht ausgeschöpfte Optionen (nach Erfolgsaussicht)
1. **Anderes System-Image** testen (android-33 / android-35 / „default" statt google_apis) — anderer Gast-Kernel; billiger Test, könnte den Boot-Pfad ändern. *(untried)*
2. **Älteren Host-Kernel** pinnen/rebasen (ostree) — disruptiv, aber würde Hypothese 2 direkt adressieren.
3. **Neuere Emulator-Canary** (Kanal 3) — evtl. qemu-Build mit Kernel-7.1-Fix. *(untried)*
4. **Anderer Host** mit gängigem Kernel (≤ 6.x) — dort laufen die `scripts/emu/*` unverändert.
5. **waydroid** (qemu-frei, Host-Kernel hat binder eingebaut) — bootet, **aber** keine Standard-Kamera ⇒ QR-Scan offen.
6. **Physischer Pixel** — echter Kamera-Scan, ein CA-Tap vom Ziel entfernt (siehe `mobile-grant-TODO.md`).

## Für einen Upstream-Bugreport (issuetracker.google.com)
- `export VK_LOADER_DEBUG=all` bringt hier nichts (Vulkan aus, crasht trotzdem).
- Nützlich: Kernel/OS/Emulator-Versionen oben, „reproduzierbar mit `Vulkan=off` und `-accel off`", die Coredumps, die „protected range unmap"-Warnung.
- Verwandte (nicht öffentlich lesbare) Issues: 393384256, 382180488, 410485041.

## Quellen (Web-Recherche)
- Vulkan-Loader Debugging (Disable-Env, `~all~`/`~implicit~`): https://github.com/KhronosGroup/Vulkan-Loader/blob/main/docs/LoaderDebugging.md
- Bad Vulkan Layers: https://www.mattstevens.co.uk/posts/bad-vulkan-layers/
- Android-Emulator Troubleshooting (`-feature -Vulkan`, advancedFeatures.ini): https://developer.android.com/studio/run/emulator-troubleshooting
- Emulator-Acceleration / `-gpu`-Modi + Deprecations (swiftshader_indirect/guest ab 36.4.9 deprecated): https://developer.android.com/studio/run/emulator-acceleration
- ANDROID_EMULATOR_USE_SYSTEM_LIBS / gebündeltes libstdc++ (Arch): https://bbs.archlinux.org/viewtopic.php?id=225953
- flathub Android Studio Emulator SIGSEGV/Vulkan: https://github.com/flathub/com.google.AndroidStudio/issues/45
- Manjaro qemu-Update-Segfault + advancedFeatures-Fix: https://forum.manjaro.org/t/segmentation-fault-on-android-emulator-because-of-latest-qemu-update/157548/10
- MESA device-select Layer-Konflikte (Debian #983390): https://lists.debian.org/debian-x/2021/02/msg00120.html
- Bazzite distrobox: https://docs.bazzite.gg/Installing_and_Managing_Software/Distrobox/

**Korrektur zu Merkwissen:** `VK_INSTANCE_LAYERS=` (leer) deaktiviert implizite Layer *nicht*; korrekt ist `VK_LOADER_LAYERS_DISABLE=~implicit~` bzw. `~all~` (schließende Tilde!).
