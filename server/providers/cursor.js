// Cursor CLI provider ("agent" / "cursor-agent").
// Blindfold: runs in an EMPTY throwaway folder (never the project), sandboxed where the CLI supports it, no web, no memory, no subagents,
// tools auto-denied, one agent turn. History lives in the CLI session (-s on turn 1, -r afterwards):
// each call sends ONLY the newest line ("White played e4.").
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const BIN = process.env.CURSOR_AGENT_BIN || 'agent';
const EXTRA = (process.env.STUPIDCHESS_CURSOR_EXTRA_ARGS || '').split(' ').filter(Boolean);
const ROOT = join(tmpdir(), 'stupid-chess-blind');

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r/g, '');

export function run(bin, args, { cwd, timeoutMs = 180000, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false;
    let child;
    try {
      child = spawnImpl(bin, args, { cwd, shell: process.platform === 'win32', windowsHide: true, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    } catch (e) { reject(new Error('Could not start Cursor CLI (' + bin + '): ' + e.message)); return; }
    const timer = setTimeout(() => { if (!done) { done = true; try { child.kill(); } catch {} reject(new Error('Cursor CLI timed out after ' + timeoutMs / 1000 + 's')); } }, timeoutMs);
    child.stdout?.on('data', (d) => (out += d));
    child.stderr?.on('data', (d) => (err += d));
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); reject(new Error('Could not start Cursor CLI (' + bin + '): ' + e.message)); });
    child.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer);
      if (code !== 0) reject(new Error('Cursor CLI exited with code ' + code + ': ' + stripAnsi(err || out).trim().slice(0, 400)));
      else resolve({ stdout: stripAnsi(out), stderr: stripAnsi(err) });
    });
  });
}

export function parseModelList(text) {
  const models = [];
  for (const line of stripAnsi(text).split('\n')) {
    const m = /^\s*[-*]\s+([A-Za-z0-9][\w.:\-\/]*)\s*(\(default\))?\s*$/.exec(line);
    if (m) models.push({ id: m[1], label: m[1], detail: m[2] ? 'CLI default' : '' });
  }
  return models;
}

export function buildArgs({ model, sessionId, resume, promptFile, systemFile, cwd }) {
  const args = [
    '--prompt-file', promptFile,
    '--output-format', 'plain',
    '--cwd', cwd,
    '--permission-mode', 'dontAsk',
    '--disable-web-search',
    '--no-subagents',
    '--no-memory',
    '--no-plan',
    '--max-turns', '1',
    '--verbatim',
  ];
  // The CLI has no sandbox enforcement on Windows (it prints a warning), so only ask for it where it works.
  if (process.platform !== 'win32') args.push('--sandbox', 'enabled');
  if (model && model !== 'default') args.push('-m', model);
  if (resume) args.push('-r', sessionId);
  else args.push('-s', sessionId, '--system-prompt-file', systemFile);
  return args.concat(EXTRA);
}

export function createCursorProvider({ bin = BIN, spawnImpl } = {}) {
  return {
    id: 'cursor', label: 'Cursor CLI',
    async listModels() {
      const { stdout } = await run(bin, ['models'], { timeoutMs: 30000, spawnImpl });
      const models = parseModelList(stdout);
      if (!models.length) throw new Error('Cursor CLI returned no models (are you logged in? try "agent login")');
      return models;
    },
    // session: mutable per-game object { sessionId, started }. prompt: newest user line only.
    async chat({ model, systemPrompt, prompt, session }) {
      const dir = join(ROOT, session.gameId || 'game');
      const cwd = join(dir, 'empty');
      mkdirSync(cwd, { recursive: true });
      if (!session.started) session.sessionId = randomUUID();
      const promptFile = join(dir, 'prompt-' + Date.now() + '.txt');
      const systemFile = join(dir, 'system.txt');
      writeFileSync(promptFile, prompt);
      if (!session.started) writeFileSync(systemFile, systemPrompt);
      try {
        const { stdout } = await run(bin, buildArgs({ model, sessionId: session.sessionId, resume: session.started, promptFile, systemFile, cwd }), { cwd, spawnImpl });
        session.started = true;
        const content = stdout.split('\n').filter((l) => !/^\s*warning:/i.test(l)).join('\n').trim();
        return { content, thinking: '', meta: { sessionId: session.sessionId } };
      } finally { try { rmSync(promptFile, { force: true }); } catch {} }
    },
  };
}
