// usage: node run.js <scenario A|B|C|E> [chrome]   -> uses bundled chromium unless 'chrome'
const { chromium } = require('/var/home/t/projects/marcade/marcade-player/node_modules/playwright');
const fs = require('fs');
const scenario = process.argv[2] || 'A';
const useChrome = process.argv[3] === 'chrome';
const out = `/tmp/claude-1000/-var-home-t-projects-marcade-marcade-player/0defe688-1b95-4e68-8263-98225bc0abc7/scratchpad/pip-research/proto/out-${scenario}${useChrome?'-chrome':''}`;
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const opts = { headless: false, args: ['--enable-features=DocumentPictureInPictureAPI', '--autoplay-policy=no-user-gesture-required'] };
  if (useChrome) opts.channel = 'chrome';
  const browser = await chromium.launch(opts);
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const consoleLines = [];
  ctx.on('page', p => { consoleLines.push(`[ctx] NEW PAGE url=${p.url()}`); p.on('console', m => consoleLines.push(`[${p.url()}] ${m.type()}: ${m.text()}`)); p.on('close', () => consoleLines.push(`[ctx] PAGE CLOSED url=${p.url()}`)); });
  const page = await ctx.newPage();
  page.on('console', m => consoleLines.push(`[main] ${m.type()}: ${m.text()}`));
  page.on('pageerror', e => consoleLines.push(`[main] pageerror: ${e.message}`));
  await page.goto('http://127.0.0.1:8781/host.html');
  await sleep(1500);
  consoleLines.push('--- versions: ' + browser.version() + ' pages=' + ctx.pages().length);
  const dump = async (label) => {
    const l = await page.evaluate(() => ({ log: window.__log, events: window.__events }));
    fs.writeFileSync(`${out}/${label}.json`, JSON.stringify(l, null, 1));
    await page.screenshot({ path: `${out}/${label}.png` }).catch(e => consoleLines.push('screenshot err ' + e.message));
    consoleLines.push(`--- dumped ${label}; ctx.pages=${ctx.pages().map(p => p.url()).join(' , ')}`);
  };
  await dump('0-initial');
  const btn = { A: '#btnA', B: '#btnB', C: '#btnC', E: '#btnE' }[scenario];
  await page.click(btn);
  await sleep(2500);
  await dump('1-after-popout');
  // try to find PiP page through playwright
  for (const p of ctx.pages()) { if (p !== page) { consoleLines.push('extra page: ' + p.url()); try { await p.screenshot({ path: `${out}/pip-page.png` }); } catch (e) { consoleLines.push('pip screenshot err ' + e.message); } } }
  await page.click('#btnPing'); await sleep(500);
  await page.click('#btnProbe'); await sleep(2500);
  await dump('2-after-probe');
  if (scenario === 'A' || scenario === 'C') {
    await page.click('#btnBack'); await sleep(2000);
    await page.click('#btnPing'); await sleep(800);
    await dump('3-after-move-back');
  }
  if (scenario === 'E') {
    // navigate the opener: does pipWin get pagehide / close?
    await page.goto('http://127.0.0.1:8781/widget.html');  // same-origin other page
    await sleep(1500);
    consoleLines.push('after opener navigation ctx.pages=' + ctx.pages().map(p => p.url()).join(' , '));
  } else {
    await page.click('#btnClose'); await sleep(1500);
    await dump('4-after-close');
  }
  fs.writeFileSync(`${out}/console.txt`, consoleLines.join('\n'));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
