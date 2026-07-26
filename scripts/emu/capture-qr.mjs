// Drive Marcade in a headless browser, trigger the QR-code login, and save the
// rendered QR as a PNG (plus the check code) so it can be fed to the emulator's
// virtual camera. This is the "existing device scans the new device" input.
//
//   node scripts/emu/capture-qr.mjs [outfile.png]
//
// Env: MARCADE_URL (default http://localhost:5173).
import { writeFileSync } from "node:fs";

let chromium;
try { ({ chromium } = await import("playwright")); }
catch { ({ chromium } = await import("@playwright/test")); }

const URL = process.env.MARCADE_URL || "http://localhost:5173";
const OUT = process.argv[2] || "/tmp/marcade-emu/qr.png";

const browser = await chromium.launch({ args: ["--ignore-certificate-errors"] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();
page.on("console", (m) => console.error("  [marcade]", m.text()));

console.error(`==> opening ${URL}`);
await page.goto(URL, { waitUntil: "domcontentloaded" });

// bindings must be ready before the QR button appears
await page.waitForSelector('[data-testid="bindings-status"]', { timeout: 60_000 });
await page.waitForFunction(
  () => document.querySelector('[data-testid="bindings-status"]')?.textContent?.includes("ready"),
  { timeout: 120_000 },
);

console.error("==> clicking QR login");
await page.click('[data-testid="qr-login"]');

console.error("==> waiting for QR image (rendezvous handshake with MAS)…");
const img = await page.waitForSelector('[data-testid="qr-image"]', { timeout: 60_000 });
const src = await img.getAttribute("src");
if (!src?.startsWith("data:image/png;base64,")) throw new Error("QR src is not a PNG data URL: " + src);
writeFileSync(OUT, Buffer.from(src.split(",")[1], "base64"));
console.error(`==> saved QR -> ${OUT}`);

// The check code (user confirms it matches on both devices)
const code = await page.$eval('[data-testid="check-code"]', (e) => e.textContent).catch(() => null);
if (code) { writeFileSync(OUT + ".checkcode.txt", code); console.error(`==> check code: ${code}`); }

// Keep the page alive so the rendezvous session doesn't tear down before the
// phone scans. The caller kills this process once the grant completes.
console.error("==> QR is live; keeping session open (Ctrl-C / kill to end).");
await new Promise((r) => setTimeout(r, 10 * 60_000));
await browser.close();
