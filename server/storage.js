import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

export function createStorage(file) {
  mkdirSync(dirname(file), { recursive: true });
  const load = () => {
    if (!existsSync(file)) return [];
    try { const d = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(d) ? d : []; }
    catch { return []; }
  };
  return {
    file,
    list: () => load(),
    save(record) {
      mkdirSync(dirname(file), { recursive: true });
      const all = load().filter((g) => g.id !== record.id);
      all.push(record);
      const tmp = file + '.tmp';
      writeFileSync(tmp, JSON.stringify(all, null, 2));
      renameSync(tmp, file);
      return record;
    },
    remove(id) {
      mkdirSync(dirname(file), { recursive: true });
      const all = load().filter((g) => g.id !== id);
      const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(all, null, 2)); renameSync(tmp, file);
    },
  };
}

export function summarize(games) {
  const by = new Map();
  for (const g of games.flatMap(g => g.mode === 'duel' && g.players ? ['w','b'].map(c=>({...g,...g.players[c],effort:g.players[c].effort,think:g.players[c].think,humanColor:c==='w'?'b':'w',stats:g.botStats[c],conversation:{log:g.conversations[c].log.filter(l=>!l.coin)}})) : [g])) {
    // Older Codex games used the CLI default. Never infer an explicit level.
    const effort = g.provider === 'codex' ? (g.effort || 'default') : null;
    const think = g.provider === 'ollama' ? !!g.think : null;
    const k = JSON.stringify([g.provider, g.model, effort, think]);
    const a = by.get(k) || { provider: g.provider, providerLabel: g.providerLabel, model: g.model, effort, think, games: 0, aiWins: 0, humanWins: 0, draws: 0, moves: 0, legal: 0, illegal: 0, impossible: 0, ambiguous: 0, totalMs: 0, timed: 0 };
    a.games++;
    const w = g.result?.winner;
    if (g.result?.reason === 'abandoned') {} else if (w == null) a.draws++; else if (w === g.humanColor) a.humanWins++; else a.aiWins++;
    const s = g.stats || {};
    a.moves += s.totalMoves || 0; a.legal += s.legal || 0; a.illegal += s.illegal || 0; a.impossible += s.impossible || 0; a.ambiguous += s.ambiguous || 0;
    a.totalMs += s.totalResponseMs || 0; a.timed += (g.conversation?.log || []).filter((l) => !l.error).length;
    by.set(k, a);
  }
  return [...by.values()].map((a) => ({ ...a, accuracy: a.moves ? Math.round((a.legal / a.moves) * 1000) / 10 : null, avgResponseMs: a.timed ? Math.round(a.totalMs / a.timed) : null }))
    .sort((x, y) => (y.accuracy ?? -1) - (x.accuracy ?? -1));
}
