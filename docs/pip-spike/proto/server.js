// Two-origin static server: host on http://127.0.0.1:8781, widget on http://localhost:8782
const http = require('http');
const fs = require('fs');
const path = require('path');
const dir = __dirname;
function handler(req, res) {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/report' && req.method === 'POST') { let b=''; req.on('data', c=>b+=c); req.on('end', ()=>{ fs.appendFileSync(path.join(dir,'report.log'), new Date().toISOString()+' '+b+'\n'); res.writeHead(204, {'access-control-allow-origin':'*'}); res.end(); }); return; }
  let f = u.pathname === '/' ? '/host.html' : u.pathname;
  const p = path.join(dir, f);
  if (!p.startsWith(dir) || !fs.existsSync(p)) { res.writeHead(404); return res.end('nf'); }
  const ext = path.extname(p);
  const ct = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json' }[ext] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': ct, 'cache-control': 'no-store' });
  res.end(fs.readFileSync(p));
}
http.createServer(handler).listen(8781, '127.0.0.1', () => console.log('host  http://127.0.0.1:8781/host.html'));
http.createServer(handler).listen(8782, '127.0.0.1', () => console.log('widget http://localhost:8782/widget.html'));
