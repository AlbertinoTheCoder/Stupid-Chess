import assert from 'node:assert/strict';
import { Duel } from '../server/duel.js';
import { fromFen, sqIndex, positionKey } from '../public/js/chess-core.js';
import { summarize } from '../server/storage.js';
const calls=[];const replies={w:['e4','Nf3','e2e8','heads'],b:['e5','Nc6']};
const make=(c)=>({chat:async req=>{calls.push({c,...req});return {content:replies[c].shift()};}});
const providers={ollama:make('w'),cursor:make('b')};
const players={w:{provider:'ollama',model:'qwen'},b:{provider:'cursor',model:'llama'}};
let d=new Duel(players);await d.aiTurn(providers);await d.aiTurn(providers);await d.aiTurn(providers);await d.aiTurn(providers);
assert.equal(d.moves.length,4);assert.deepEqual(d.moves.map(m=>m.color),['w','b','w','b']);assert.equal(calls[1].prompt,'White played e4.');assert.equal(calls[2].prompt,'Black played e5.');assert.notEqual(calls[0].session.gameId,calls[1].session.gameId);assert.equal(calls[2].messages.length,4);assert.equal(d.statsFor('w').legal,2);assert.equal(d.statsFor('b').legal,2);
d.state=fromFen('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');d.positions=[positionKey(d.state)];await d.aiTurn(providers);assert.ok(d.pendingCoinFlip);assert.equal(d.state.board[sqIndex('e8')],'bK');assert.equal(await d.chooseCoin(providers),'heads');assert.throws(()=>d.coinFlip('tails',()=> 'heads'));assert.equal(d.coinFlip('heads',()=> 'heads').won,true);assert.equal(d.result.winner,'w');const leaderboard=summarize([d.toRecord()]);assert.equal(leaderboard.length,2);assert.equal(leaderboard.find(x=>x.model==='qwen').aiWins,1);assert.equal(leaderboard.find(x=>x.model==='llama').humanWins,1);
const d2=new Duel(players);d2.state=fromFen('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');replies.w.push('e2e8','both heads and tails','tails');await d2.aiTurn(providers);const call=await d2.chooseCoin(providers);assert.ok(['heads','tails'].includes(call));assert.equal(d2.pendingCoinFlip.automatic,true);assert.equal(await d2.chooseCoin(providers),call);assert.equal(d2.coinFlip(call,()=>call==='heads'?'tails':'heads').won,false);assert.equal(d2.state.board[sqIndex('e8')],'bK');assert.equal(d2.state.board[sqIndex('e2')],null);assert.equal(d2.state.turn,'b');console.log('Duel assertions passed: independent contexts, alternating moves, coin win/loss, malformed calls, leaderboard.');

const bot = effort => ({provider:'codex',model:'same',effort});
const record = d.toRecord();
const split = summarize([
  {...record,players:{w:bot('low'),b:bot('high')},effort:'high'},
  {...bot('low'),stats:{totalMoves:2,legal:1}},
  bot(''),bot(undefined)
]);
assert.equal(split.length,3);
const byEffort = Object.fromEntries(split.map(row=>[row.effort,row]));
assert.equal(byEffort.low.games,2);
assert.equal(byEffort.low.moves,record.botStats.w.totalMoves+2);
assert.equal(byEffort.high.games,1);
assert.equal(byEffort.high.moves,record.botStats.b.totalMoves);
assert.equal(byEffort.default.games,2);
console.log('Reasoning effort benchmarks passed.');

const ollamaBot = think => ({provider:'ollama',model:'same',think});
const modes = summarize([
  {...record,players:{w:ollamaBot(true),b:ollamaBot(false)}},
  {...ollamaBot(false),stats:{totalMoves:2,legal:1}}
]);
assert.equal(modes.length,2);
assert.equal(modes.find(m=>m.think===true).moves,record.botStats.w.totalMoves);
assert.equal(modes.find(m=>m.think===false).moves,record.botStats.b.totalMoves+2);
assert.equal(modes.find(m=>m.think===false).games,2);
console.log('Ollama thinking benchmarks passed.');
