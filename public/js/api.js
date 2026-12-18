async function req(path, body, method, signal) {
  const res = await fetch(path, { signal, method: method || (body ? 'POST' : 'GET'), headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let data = {}; try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data.error || 'Request failed (' + res.status + ')'); e.status = res.status; e.data = data; throw e; }
  return data;
}
export const api = {
  models: (provider) => req('/api/providers/' + provider + '/models'),
  newGame: (opts) => req('/api/games', opts),
  move: (id, m) => req('/api/games/' + id + '/move', m),
  async ai(id, ply, onStatus) {
    const path = '/api/games/' + id;
    const controller = new AbortController();
    let timer;
    // A disconnected POST can still finish on the server. Never replay it blindly.
    const recovery = new Promise((resolve, reject) => {
      async function check() {
        if (controller.signal.aborted) return;
        try {
          const g = await req(path, null, 'GET', AbortSignal.timeout(6000));
          if (controller.signal.aborted) return;
          if (g.moves.length > ply || g.pendingCoinFlip || g.result) return resolve(g);
          if (!g.busy) {
            const log = g.mode === 'duel' ? g.conversations[g.state.turn].log : g.conversation.log;
            return reject(new Error(log.at(-1)?.error || 'No active request. Retry this turn.'));
          }
          onStatus?.('Server waiting for model');
          timer = setTimeout(check, 5000);
        } catch (e) { reject(e); }
      }
      timer = setTimeout(check, 10000);
    });
    try {
      const post = req(path + '/ai', { ply }, 'POST', controller.signal).catch(e => {
        if (e.status && e.status !== 409) throw e;
        return recovery;
      });
      return await Promise.race([post, recovery]);
    } finally { clearTimeout(timer); controller.abort(); }
  },
  coinChoice: (id) => req('/api/games/' + id + '/coin-choice', {}),
  coinFlip: (id, choice) => req('/api/games/' + id + '/coin-flip', { choice }),
  resign: (id) => req('/api/games/' + id + '/resign', {}),
  abandon: (id) => req('/api/games/' + id + '/abandon', {}),
  history: mode => req('/api/history?mode=' + encodeURIComponent(mode || 'both')),
  deleteGame: (id) => req('/api/history/' + id, null, 'DELETE'),
};
