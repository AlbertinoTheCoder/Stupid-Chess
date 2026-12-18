// Ollama provider. Blindfold: only the conversation messages are sent. No tools, no board, no extras.
const DEFAULT_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

async function fetchJson(url, opts = {}, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body; try { body = JSON.parse(text); } catch { body = { raw: text }; }
    if (!res.ok) { const e = new Error(body.error || ('HTTP ' + res.status)); e.status = res.status; throw e; }
    return body;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Ollama did not answer within ' + Math.round(timeoutMs / 1000) + 's');
    if (e.cause && /ECONNREFUSED|ENOTFOUND|connect/i.test(String(e.cause.code || e.cause.message))) throw new Error('Ollama is not reachable at ' + url.replace(/\/api.*/, '') + ' — is it running?');
    throw e;
  } finally { clearTimeout(timer); }
}

export const isChatModel = m => typeof (m.name || m.model) === 'string' && !/embed/i.test(m.name || m.model) && !/bert|embed/i.test(m.details?.family || '');

export async function classifyOllamaModel(model, describe) {
  const name=model.name||model.model;
  if (!isChatModel(model) || model.remote_host || /(?:-|:)cloud$/i.test(name)) return false;
  const detail=await describe(name).catch(()=>null);
  return !Array.isArray(detail?.capabilities) || detail.capabilities.includes('completion');
}

export function createOllamaProvider({ baseUrl = DEFAULT_URL } = {}) {
  return {
    id: 'ollama', label: 'Ollama',
    async listModels() {
      const body = await fetchJson(baseUrl + '/api/tags', {}, 5000);
      const models = await Promise.all((body.models || []).map(async m => ({
        ...m, name:m.name || m.model,
        chat:await classifyOllamaModel(m,name=>fetchJson(baseUrl+'/api/show',{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:name}),
        },3000)),
      })));
      return models
        .filter(m=>m.chat)
        .map((m) => ({ id: m.name, label: m.name, detail: [m.details?.parameter_size, m.details?.quantization_level].filter(Boolean).join(' · '), size: m.size }));
    },
    // messages: [{role, content}] — the exact, full conversation history (system + turns).
    async chat({ model, messages, think = false }) {
      const payload = { model, messages: messages.map((m) => ({ role: m.role, content: m.content })), stream: false, think };
      let body;
      try {
        body = await fetchJson(baseUrl + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }, 300000);
      } catch (e) {
        // Some models reject the "think" field entirely. That is a transport error (no model output yet), so resend without it.
        if (/think/i.test(e.message)) { delete payload.think; body = await fetchJson(baseUrl + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }, 300000); }
        else if (e.status === 404) throw new Error('Model "' + model + '" is not installed in Ollama');
        else throw e;
      }
      return { content: body.message?.content ?? '', thinking: body.message?.thinking || '', meta: { evalCount: body.eval_count, totalDurationMs: body.total_duration ? Math.round(body.total_duration / 1e6) : undefined } };
    },
  };
}
