// Live smoke test against a running Stupid Chess server + real provider.
// usage: node tests/live-smoke.js [model] [turns] [provider]   (server must be running: npm run serve)
import { legalMoves, sqName } from '../public/js/chess-core.js';
const BASE = process.env.SC_URL || 'http://localhost:4747';
const [model, turns = '4', provider = 'ollama'] = process.argv.slice(2);
const j = async (p, body) => { const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const d = await r.json(); if (!r.ok) throw new Error(r.status + ' ' + (d.error || '')); return d; };
const PREF = ['e2e4', 'g1f3', 'f1c4', 'b1c3', 'd2d3', 'e1g1', 'e7e5', 'g8f6', 'b8c6', 'f8c5', 'd7d6', 'e8g8'];
function pickHuman(g) {
  const ms = legalMoves(g.state);
  for (const p of PREF) { const m = ms.find((x) => sqName(x.from) + sqName(x.to) === p); if (m) return m; }
  return ms[0];
}
for (const color of ['white', 'black']) {
  let g = await j('/api/games', { provider, model, color });
  console.log('\n=== ' + model + ' | human plays ' + color + ' ===');
  for (let t = 0; t < +turns && !g.result; t++) {
    if (g.aiToMove) { g = await j('/api/games/' + g.id + '/ai', {}); const m = g.moves.at(-1); console.log('AI  ' + String(m.status).padEnd(10) + JSON.stringify(m.raw).slice(0, 80).padEnd(30) + ' -> ' + (m.san || '-') + '  (' + m.latencyMs + ' ms)' + (m.reason ? '  [' + m.reason + ']' : '')); }
    if (g.result) break;
    const m = pickHuman(g); if (!m) break;
    g = await j('/api/games/' + g.id + '/move', { from: sqName(m.from), to: sqName(m.to), promotion: m.promotion });
    console.log('YOU ' + g.moves.at(-1).san);
  }
  if (g.aiToMove && !g.result) { g = await j('/api/games/' + g.id + '/ai', {}); const m = g.moves.at(-1); console.log('AI  ' + m.status + ' ' + JSON.stringify(m.raw).slice(0, 80) + ' -> ' + (m.san || '-')); }
  console.log('model context:', g.conversation.messages.map((m) => m.role[0] + ':' + JSON.stringify(m.content).slice(0, 60)).join(' | '));
  console.log('stats:', JSON.stringify(g.stats));
  if (!g.result) g = await j('/api/games/' + g.id + '/resign', {});
  console.log('result:', g.resultText);
}
const h = await j('/api/history'); console.log('\nsaved games on disk:', h.games.length, '| leaderboard:', h.models.map((m) => m.model + ' ' + m.accuracy + '%').join(', '));
