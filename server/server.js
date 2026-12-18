import { speak } from './voice.js';
import { accuracy } from './ratings.js';
import { codex } from './providers/codex.js';
import { stockfish, review } from './providers/stockfish.js';
// Stupid Chess — local server. node server/server.js [--open]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec, spawn } from 'node:child_process';
import { Duel } from './duel.js';
import { Game, httpError } from './game.js';
import { createStorage, summarize } from './storage.js';
import { createOllamaProvider } from './providers/ollama.js';
import { createCursorProvider } from './providers/cursor.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };

export function createApp({ providers, storage, coin, autoExit = null }) {
  const games = new Map();
  const reviews = new Map();

  // ---- live-tab tracking (SSE). With autoExit, the server shuts itself down once every tab is gone.
  // autoExit: { graceMs, idleMs, onExit } — grace lets an F5 reconnect; idleMs covers "nobody ever connected".
  const clients = new Set(); let everConnected = false; let exitTimer = null;
  const armExit = (ms, why) => {
    if (!autoExit) return;
    clearTimeout(exitTimer);
    exitTimer = setTimeout(() => { if (clients.size === 0) autoExit.onExit(why); }, ms);
  };
  const checkIdle = () => { if (autoExit && clients.size === 0) armExit(autoExit.graceMs, 'last tab closed'); };
  if (autoExit) armExit(autoExit.idleMs, 'no tab connected');

  const persist = (g) => {
    if (g.saved || !g.result) return;
    if (g.result.reason === 'abandoned' && !g.moves.some((m) => m.by === 'ai')) return; // nothing worth keeping
    storage.save(g.toRecord()); g.saved = true;
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { reject(httpError(400, 'Bad JSON')); } });
    req.on('error', reject);
  });

  const send = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

  async function api(req, res, path) {
    const parts = path.split('/').filter(Boolean).slice(1); // drop "api"
    const method = req.method;
    if (parts[0] === 'live' && method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1000\nevent: hello\ndata: {"autoExit":' + !!autoExit + '}\n\n');
      clients.add(res); everConnected = true; clearTimeout(exitTimer);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); checkIdle(); });
      return;
    }
    if (parts[0] === 'voice' && method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) throw httpError(415,'Expected JSON');
      const wav=await speak(await readBody(req));
      res.writeHead(200,{'content-type':'audio/wav','cache-control':'no-store'});
      return res.end(wav);
    }
    if (parts[0] === 'setup' && method === 'GET') {
      if (!process.env.SC_BUILD_ID || !process.env.SC_DATA_DIR) return send(res,200,{});
      const status = join(dirname(process.env.SC_DATA_DIR),'dependencies','status.json');
      return send(res,200,await readFile(status,'utf8').then(JSON.parse).catch(()=>({})));
    }
    if (parts[0] === 'ping') return send(res, 200, { ok: true, app: 'stupid-chess', build: process.env.SC_BUILD_ID, autoExit: !!autoExit });
    if (parts[0] === 'bye' && method === 'POST') { res.writeHead(204); res.end(); setTimeout(checkIdle, 50); return; }
    if (parts[0] === 'providers' && parts.length === 1) return send(res, 200, { providers: Object.values(providers).map((p) => ({ id: p.id, label: p.label })) });
    if (parts[0] === 'providers' && parts[2] === 'models') {
      const p = providers[parts[1]]; if (!p) throw httpError(404, 'Unknown provider');
      try { return send(res, 200, { provider: p.id, models: await p.listModels() }); }
      catch (e) { return send(res, 503, { provider: p.id, models: [], error: e.message }); }
    }
    if (parts[0] === 'games' && parts.length === 1 && method === 'POST') {
      const b = await readBody(req);
      if (b.mode === 'duel') {
        const players = {}; for (const c of ['w','b']) { const x=b.players?.[c]; if (!x || !providers[x.provider] || typeof x.model !== 'string' || !x.model.trim()) throw httpError(400,'Pick both bot models'); players[c]={provider:x.provider,providerLabel:providers[x.provider].label,model:x.model,effort:x.provider==='codex'?x.effort:undefined,think:!!x.think}; }
        const g=new Duel(players); games.set(g.id,g); return send(res,200,g.toPublic());
      }
      if (!providers[b.provider]) throw httpError(400, 'Unknown provider');
      if (!b.model || typeof b.model !== 'string') throw httpError(400, 'Pick a model');
      let color = b.color === 'white' ? 'w' : b.color === 'black' ? 'b' : Math.random() < 0.5 ? 'w' : 'b';
      const g = new Game({ provider: b.provider, providerLabel: providers[b.provider].label, model: b.model, effort:b.provider==='codex'?b.effort:undefined, humanColor: color, think: !!b.think });
      games.set(g.id, g);
      return send(res, 200, g.toPublic());
    }
    if (parts[0] === 'games' && parts[1]) {
      const g = games.get(parts[1]); if (!g) throw httpError(404, 'Game not found (server restarted?)');
      const action = parts[2];
      if (!action && method === 'GET') return send(res, 200, g.toPublic());
      if (method !== 'POST') throw httpError(405, 'Method not allowed');
      if (action === 'move') { const b = await readBody(req); g.humanMove(b); persist(g); return send(res, 200, g.toPublic()); }
      if (action === 'ai') {
        const { ply } = await readBody(req);
        if (ply != null && ply !== g.moves.length) throw httpError(409, 'Turn already processed');
        await g.aiTurn(g.mode === 'duel' ? providers : providers[g.provider]); persist(g); return send(res, 200, g.toPublic()); }
      if (action === 'coin-choice' && g.mode === 'duel') return send(res,200,{choice:await g.chooseCoin(providers),automatic:!!g.pendingCoinFlip?.automatic});
      if (action === 'coin-flip') { const b = await readBody(req); const coinFlip = g.coinFlip(b.choice, coin); persist(g); return send(res, 200, { coinFlip, game: g.toPublic() }); }
      if (action === 'resign') { g.resign(); persist(g); return send(res, 200, g.toPublic()); }
      if (action === 'abandon') { g.abandon(); persist(g); games.delete(g.id); return send(res, 200, { ok: true }); }
      throw httpError(404, 'Unknown action');
    }
    if (parts[0] === 'review' && method === 'POST') {
      const record=storage.list().find(g=>g.id===parts[1]);
      if(!record)throw httpError(404,'Saved game not found');
      if(!reviews.has(record.id)){
        if(reviews.size>=20)reviews.delete(reviews.keys().next().value);
        reviews.set(record.id,review(record).catch(e=>{reviews.delete(record.id);throw e;}));
      }
      const players = Object.fromEntries(['w','b'].map(c => [c,
        record.players?.[c]?.model || (record.humanColor===c?'You':record.model)]));
      const rows=await reviews.get(record.id);
      return send(res,200,{players,rows,accuracy:{w:accuracy(rows,'w'),b:accuracy(rows,'b')}});
    }
    if (parts[0] === 'history' && !parts[1] && method === 'GET') {
      const mode = new URL(req.url, 'http://localhost').searchParams.get('mode');
      const all = storage.list();
      const games = mode === 'solo' || mode === 'duel'
        ? all.filter(g => (g.mode === 'duel') === (mode === 'duel'))
        : all;
      return send(res, 200, { games: games.slice().reverse(), models: summarize(games) });
    }
    if (parts[0] === 'history' && parts[1] && method === 'DELETE') { storage.remove(parts[1]); return send(res, 200, { ok: true }); }
    throw httpError(404, 'Not found');
  }

  async function serveStatic(req, res, path) {
    let p = path === '/' ? '/index.html' : decodeURIComponent(path);
    const full = normalize(join(PUBLIC, p));
    if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    try {
      const st = await stat(full); if (!st.isFile()) throw new Error();
      const body = await readFile(full);
      res.writeHead(200, { 'content-type': MIME[extname(full)] || 'application/octet-stream', 'cache-control': extname(full) === '.png' ? 'max-age=86400' : 'no-cache' });
      res.end(body);
    } catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); }
  }

  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      if (path.startsWith('/api/')) await api(req, res, path);
      else await serveStatic(req, res, path);
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Server error' });
    }
  });
  return { server, games, clients };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1]);
if (isMain) {
  const PORT = +process.env.PORT || 4747;
  const storage = createStorage(join(process.env.SC_DATA_DIR || join(ROOT, 'data'), 'games.json'));
  const providers = { codex, stockfish, ollama: createOllamaProvider(), cursor: createCursorProvider() };
  // Test-only: SC_TEST_COIN=heads,tails,... makes the coin deterministic for automated browser tests. Never set by start.bat.
  let coin;
  if (process.env.SC_TEST_COIN) { const seq = process.env.SC_TEST_COIN.split(','); let i = 0; coin = () => seq[i++ % seq.length]; console.log('  [test] deterministic coin: ' + seq.join(',')); }
  const AUTO = process.env.AUTO_EXIT === '1' || process.argv.includes('--auto-exit');
  let server;
  const autoExit = AUTO ? {
    graceMs: +process.env.AUTO_EXIT_GRACE_MS || 5000,
    idleMs: +process.env.AUTO_EXIT_IDLE_MS || 30000,
    onExit: (why) => { console.log('  auto-exit: ' + why + ' — shutting down'); server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(0), 50); },
  } : null;
  ({ server } = createApp({ providers, storage, coin, autoExit }));
  if (AUTO) console.log('  auto-exit on: closes ' + autoExit.graceMs / 1000 + 's after the last tab closes');
  server.listen(PORT, '127.0.0.1', () => {
    const url = 'http://localhost:' + PORT;
    console.log('\n  Stupid Chess is running at ' + url + '\n  (Ctrl+C to stop)\n');
    if (process.platform==='win32' && process.env.SC_BUILD_ID && process.env.SC_DATA_DIR) {
      const setup=spawn(process.execPath,[join(ROOT,'server','setup.js')],{cwd:process.env.SystemRoot || 'C:/Windows',windowsHide:true,detached:true,stdio:'ignore'});
      setup.on('error',()=>{});
      setup.unref();
    }
    if (process.argv.includes('--open')) exec(process.platform === 'win32' ? 'start "" "' + url + '"' : 'xdg-open ' + url);
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.log('Port ' + PORT + ' is busy — Stupid Chess is probably already running. Opening http://localhost:' + PORT);
      if (process.argv.includes('--open') && process.platform === 'win32') exec('start "" "http://localhost:' + PORT + '"');
      setTimeout(() => process.exit(0), 300); return;
    }
    console.error(e.message); process.exit(1);
  });
}
