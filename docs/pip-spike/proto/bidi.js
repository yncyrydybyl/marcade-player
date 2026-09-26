// Minimal WebDriver BiDi client for headed Firefox: navigate host.html, click a button (real input => user activation), read window.__log
// usage: node bidi.js <port> <buttonId> [holdSeconds]
const port = process.argv[2] || '9444', btn = process.argv[3] || 'btnA', hold = parseInt(process.argv[4] || '0');
const fs = require('fs'); const out = `${__dirname}/out-firefox-${btn}`; fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else logs.push(m); };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  try {
  const r = await send('session.new', { capabilities: {} }); logs.push(r); if (r.error) throw new Error('session.new failed: '+JSON.stringify(r));
  await send('session.subscribe', { events: ['log.entryAdded', 'browsingContext.contextCreated', 'browsingContext.contextDestroyed', 'browsingContext.load'] });
  const tree = await send('browsingContext.getTree', {}); const bc = tree.result.contexts[0].context;
  await send('browsingContext.navigate', { context: bc, url: 'http://127.0.0.1:8781/host.html', wait: 'complete' });
  await sleep(1500);
  const evalLog = async (label) => { const e = await send('script.evaluate', { expression: 'JSON.stringify({log: window.__log, events: window.__events})', target: { context: bc }, awaitPromise: false }); fs.writeFileSync(`${out}/${label}.json`, e.result && e.result.result ? e.result.result.value : JSON.stringify(e)); const s = await send('browsingContext.captureScreenshot', { context: bc }); if (s.result) fs.writeFileSync(`${out}/${label}.png`, Buffer.from(s.result.data, 'base64')); };
  await evalLog('0-initial');
  const clickBtn = async (bid) => { const loc = await send('script.evaluate', { expression: `(()=>{const r=document.getElementById('${bid}').getBoundingClientRect();return JSON.stringify([r.x+r.width/2, r.y+r.height/2])})()`, target: { context: bc }, awaitPromise: false }); if (!loc.result) throw new Error('eval failed '+JSON.stringify(loc)); const [x, y] = JSON.parse(loc.result.result.value); await send('input.performActions', { context: bc, actions: [{ type: 'pointer', id: 'mouse', actions: [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }); };
  await clickBtn(btn); await sleep(2500);
  await evalLog('1-after-popout');
  const tree2 = await send('browsingContext.getTree', {}); logs.push({ treeAfterPopout: tree2.result });
  await clickBtn('btnPing'); await sleep(500); await clickBtn('btnProbe'); await sleep(2500);
  await evalLog('2-after-probe');
  if (hold) { console.log('HOLDING ' + hold + 's'); fs.writeFileSync(`${out}/holding`, '1'); await sleep(hold * 1000); fs.unlinkSync(`${out}/holding`); }
  if (process.argv[5] === 'nav') { await send('browsingContext.navigate', { context: bc, url: 'http://127.0.0.1:8781/widget.html', wait: 'complete' }); await sleep(2000); const t3 = await send('browsingContext.getTree', {}); logs.push({ treeAfterOpenerNav: t3.result }); console.log('TREE AFTER OPENER NAV: ' + JSON.stringify(t3.result.contexts.map(c => c.url))); return; }
  if (btn === 'btnA' || btn === 'btnC') { await clickBtn('btnBack'); await sleep(2000); await clickBtn('btnPing'); await sleep(800); await evalLog('3-after-move-back'); }
  await clickBtn('btnClose'); await sleep(1500); await evalLog('4-after-close');
  fs.writeFileSync(`${out}/bidi-events.json`, JSON.stringify(logs, null, 1));
  } finally { fs.writeFileSync(`${out}/bidi-events.json`, JSON.stringify(logs, null, 1)); await send('session.end', {}).catch(()=>{}); ws.close(); }
})().catch(e => { console.error(e); process.exit(1); });
