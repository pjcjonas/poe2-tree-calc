// Renders docs/banner.png from web/banner.html with headless Chrome.
// Needs the dev server running (python scripts/serve.py) and Node 22+ (built-in fetch and WebSocket).
// Usage: node scripts/render_banner.mjs [chrome-path] [url]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.argv[2] || process.env.CHROME
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const URL_ = process.argv[3] || 'http://127.0.0.1:8765/banner.html';
const OUT = new URL('../docs/banner.png', import.meta.url);
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'banner-'))}`,
  '--no-first-run', '--hide-scrollbars', '--window-size=1280,400', 'about:blank',
], { stdio: 'ignore' });

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    target = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  if (!target) throw new Error('Chrome did not start');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 400, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: URL_ });
  // banner.html sets document.title = 'ready' once the tree and ascendancy art are drawn
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    await sleep(200);
    ready = (await send('Runtime.evaluate', { expression: 'document.title' })).result.value === 'ready';
  }
  if (!ready) throw new Error('banner.html never became ready');
  await sleep(300);
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1280, height: 400, scale: 1 } });
  writeFileSync(OUT, Buffer.from(data, 'base64'));
  console.log('wrote', OUT.pathname);
  ws.close();
} finally {
  chrome.kill();
}
