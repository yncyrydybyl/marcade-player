// Done-when check for ADR 0035 amendment 2, against the live next.marcade.app server.
// Usage: npm run build && LOCAL=$PWD/dist node scripts/e2e/play-without-account.mjs
//   LOCAL serves the local build under the next.marcade.app origin; leave it out to test the live deploy.
// Makes 3 new accounts: the provisioner allows 5 per hour per IP.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { readFileSync, existsSync } from "node:fs";
const LOCAL = process.env.LOCAL; const ORIGIN = "https://next.marcade.app";
const SHOT = (process.env.SHOTS ?? "test-results/play-without-account") + "/";
mkdirSync(SHOT, { recursive: true });
const b = await chromium.launch();
const t0 = Date.now(); const T = () => ((Date.now() - t0) / 1000).toFixed(1) + "s";
const types = { js: "text/javascript", css: "text/css", wasm: "application/wasm", html: "text/html", json: "application/json", svg: "image/svg+xml", png: "image/png" };
async function phone() {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const p = await ctx.newPage();
  if (LOCAL) await p.route(ORIGIN + "/**", (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/config.js") return r.continue();
    let f = LOCAL + u.pathname;
    if (!existsSync(f) || !/\.[a-z0-9]+$/.test(u.pathname)) f = LOCAL + "/index.html";
    r.fulfill({ body: readFileSync(f), contentType: types[f.split(".").pop()] ?? "application/octet-stream" });
  });
  p.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 200)));
  return p;
}
const seen = [];
const grab = async (p, tag) => { const txt = await p.locator("body").innerText(); seen.push([tag, txt]); await p.screenshot({ path: SHOT + tag + ".png" }); return txt; };

// ---- B1/B2: host
const host = await phone();
await host.goto(ORIGIN + "/a/de.minagawa.fingertips");
await host.getByTestId("play-join").waitFor({ timeout: 60000 });
await host.getByRole("button", { name: "Play" }).waitFor();
await grab(host, "host-A1");
await host.getByTestId("guest-go").click({ timeout: 60000 });
await host.getByTestId("v2-invite").waitFor({ timeout: 60000 });
console.log(T(), "host: app page with Invite people;", "add button:", await host.getByTestId("v2-add-to-room").innerText());
await grab(host, "host-B1");
await host.getByTestId("v2-invite").click();
await host.locator('[data-testid="v2-share"][data-invite="anyone"]').waitFor({ timeout: 60000 });
const link = await host.getByTestId("v2-share-url").inputValue();
console.log(T(), "host: invite sheet, link =", link.replace(/![^/]+/, "!…"));
await grab(host, "host-B2");

// ---- A1..A4: visitor
const v = await phone();
await v.goto(link);
await v.getByTestId("play-join").waitFor({ timeout: 60000 });
await v.getByText(/invited you to play/).waitFor({ timeout: 15000 }).catch(async () => { console.log("VISITOR SAW:", (await v.locator("body").innerText()).slice(0, 600), "URL", v.url()); await v.screenshot({ path: SHOT + "visitor-fail.png" }); process.exit(1); });
const a1 = await grab(v, "visitor-A1");
console.log(T(), "visitor A1:", a1.split("\n").filter(Boolean).slice(0, 8).join(" | "));
await v.getByRole("button", { name: "Play" }).waitFor({ timeout: 60000 });
const ts = Date.now();
await v.getByTestId("guest-go").click();
await v.getByTestId("play-progress").waitFor({ timeout: 5000 }).then(() => grab(v, "visitor-A2")).catch(() => {});
await v.getByText(/Allow .Fingertips. to/).waitFor({ timeout: 60000 });
const playSecs = (Date.now() - ts) / 1000;
console.log(T(), `visitor: Play → app running in ${playSecs.toFixed(1)} s`);
if (playSecs > 10) { console.log("FAIL: Play took over 10 s"); process.exitCode = 1; }
await grab(v, "visitor-A3");
await v.getByRole("button", { name: /Allow|Approve|Continue/ }).first().click().catch(() => {});
await v.waitForTimeout(1500);
console.log(T(), "name chip:", await v.getByTestId("v2-name-chip").innerText());
await v.locator(".mc-wtab-x").first().evaluate((el) => el.click());
await v.getByTestId("v2-save-dialog").waitFor({ timeout: 10000 }).catch(async (e) => { await v.screenshot({ path: SHOT + "visitor-A4-fail.png" }); console.log("NO SAVE SHEET:", (await v.locator("body").innerText()).slice(-500)); throw e; });
const a4 = await grab(v, "visitor-A4");
console.log(T(), "save sheet:", a4.split("\n").filter(Boolean).slice(-8).join(" | "));
const bad = seen.filter(([tag, txt]) => tag.startsWith("visitor-A1") || tag.startsWith("visitor-A2") || tag.startsWith("visitor-A3")).filter(([, t]) => /guest/i.test(t));
console.log("guest word on visitor path A1-A3:", bad.length ? bad.map(([t, x]) => t + ": " + x.match(/.{0,40}guest.{0,40}/i)[0]) : "none");
if (bad.length) process.exitCode = 1;

// ---- B4
const o = await phone();
await o.goto(ORIGIN + "/r/" + encodeURIComponent("!notours:matrix.org") + "/marcade-de.minagawa.fingertips-abc");
await o.getByTestId("guest-go").click({ timeout: 60000 });
await o.getByTestId("v2-matrix-only").waitFor({ timeout: 60000 });
console.log(T(), "B4:", (await grab(o, "other-B4")).split("\n").filter(Boolean).slice(-6).join(" | "));
await b.close();
