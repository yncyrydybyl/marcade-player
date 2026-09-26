// usage: node run-cdp.js <A|B|C|E|HOLD> [holdSeconds]  -> connects to system Chrome 154 on :9333
const { chromium } = require('/var/home/t/projects/marcade/marcade-player/node_modules/playwright');
const fs = require('fs');
const scenario = process.argv[2] || 'A'; const hold = parseInt(process.argv[3] || '0');
const out = `${__dirname}/out-chrome154-${scenario}`; fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const ctx = browser.contexts()[0];
  const consoleLines = [];
  ctx.on('page', p => { consoleLines.push(`[ctx] NEW PAGE url=${p.url()}`); p.on('console', m => consoleLines.push(`[${p.url()}] ${m.type()}: ${m.text()}`)); p.on('close', () => consoleLines.push(`[ctx] PAGE CLOSED url=${p.url()}`)); });
  const page = await ctx.newPage();
  page.on('console', m => consoleLines.push(`[main] ${m.type()}: ${m.text()}`));
  if (scenario === 'INFO') {
    await page.goto('chrome://version'); await sleep(800);
    const v = await page.evaluate(() => document.body.innerText); fs.writeFileSync(`${out}/version.txt`, v);
    await page.goto('chrome://gpu'); await sleep(2500);
    const g = await page.evaluate(() => document.body.innerText); fs.writeFileSync(`${out}/gpu.txt`, g);
    console.log(v.split('\n').filter(l => /Command Line|Google Chrome|OS/.test(l)).join('\n')); console.log(g.split('\n').filter(l => /Ozone|Wayland|X11/i.test(l)).join('\n'));
    await page.close(); return;
  }
  await page.goto('http://127.0.0.1:8781/host.html'); await sleep(1500);
  consoleLines.push('--- browser ' + browser.version());
  const dump = async (label) => { const l = await page.evaluate(() => ({ log: window.__log, events: window.__events })); fs.writeFileSync(`${out}/${label}.json`, JSON.stringify(l, null, 1)); await page.screenshot({ path: `${out}/${label}.png` }).catch(e => consoleLines.push('screenshot err ' + e.message)); consoleLines.push(`--- dumped ${label}; ctx.pages=${ctx.pages().map(p => p.url()).join(' , ')}`); };
  await dump('0-initial');
  const btn = { A: '#btnA', B: '#btnB', C: '#btnC', E: '#btnE', HOLD: '#btnA' }[scenario];
  await page.click(btn); await sleep(2500);
  await dump('1-after-popout');
  for (const p of ctx.pages()) { if (p !== page) { consoleLines.push('extra page: ' + p.url()); try { await p.screenshot({ path: `${out}/pip-page.png` }); consoleLines.push('pip page viewport ' + JSON.stringify(p.viewportSize())); } catch (e) { consoleLines.push('pip screenshot err ' + e.message); } } }
  await page.click('#btnPing'); await sleep(500);
  await page.click('#btnProbe'); await sleep(2500);
  await dump('2-after-probe');
  if (scenario === 'HOLD') { console.log('HOLDING pip open for ' + hold + 's'); fs.writeFileSync(`${out}/holding`, '1'); await sleep(hold * 1000); fs.unlinkSync(`${out}/holding`); }
  if (scenario === 'A' || scenario === 'C') { await page.click('#btnBack'); await sleep(2000); await page.click('#btnPing'); await sleep(800); await dump('3-after-move-back'); }
  if (scenario === 'E') { await page.goto('http://127.0.0.1:8781/widget.html'); await sleep(1500); consoleLines.push('after opener navigation ctx.pages=' + ctx.pages().map(p => p.url()).join(' , ')); }
  else { await page.click('#btnClose'); await sleep(1500); await dump('4-after-close'); }
  fs.writeFileSync(`${out}/console.txt`, consoleLines.join('\n'));
  await page.close();
  await browser.close();  // disconnects only (connectOverCDP)
})().catch(e => { console.error(e); process.exit(1); });
