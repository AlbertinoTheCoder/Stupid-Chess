import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { catalog, download, ollama, voice } from '../server/setup.js';

const chat={name:'already-installed:latest',chat:true};
const embed={name:'plain-model',chat:false};
const fallback={name:'frob/qwen3.5-instruct:4b',chat:true};
const quiet=()=>{};
const env=process.env.OLLAMA_URL;
delete process.env.OLLAMA_URL;
async function scenario(lists,{installed=true,portOccupied=false,offline=false}={}){
  const events=[];
  const io={
    catalog:async()=>{const next=lists.shift();if(!next)throw Error('offline');return next;},
    portResponds:async()=>portOccupied,
    getOllama:async()=>{events.push('detect');return installed?'ollama.exe':null;},
    installOllama:async()=>{events.push('install');if(offline)throw Error('offline');return 'ollama.exe';},
    pull:async(_,model)=>{assert.equal(model,fallback.name);events.push('pull');},
    start:()=>{events.push('start');},wait:quiet
  };
  return {events,run:()=>ollama('unused',quiet,io)};
}
try{
  let test=await scenario([[chat]]);
  await test.run();assert.deepEqual(test.events,[]);
  test=await scenario([[fallback]]);await test.run();assert.deepEqual(test.events,[]);
  test=await scenario([[embed],[fallback]]);
  await test.run();assert.deepEqual(test.events,['pull']);
  test=await scenario([null,null,[chat]]);
  await test.run();assert.deepEqual(test.events,['detect','start']);
  test=await scenario([null,null,[],[fallback]],{installed:false});
  await test.run();assert.deepEqual(test.events,['detect','install','start','pull']);
  test=await scenario([null],{installed:false,offline:true});
  await assert.rejects(test.run(),/offline/);assert.deepEqual(test.events,['detect','install']);
  test=await scenario([null],{portOccupied:true});
  await assert.rejects(test.run(),/11434/);assert.deepEqual(test.events,[]);
  const models=await catalog('http://loopback',async(url,b)=>{
    if(url.endsWith('/tags'))return {models:[{name:'dense:latest'},{name:'normal:latest'},{name:'fast-embed:latest'},{name:'remote-cloud:latest',remote_host:'cloud.example'}]};
    return {capabilities:b.model==='dense:latest'?['embedding']:['completion']};
  });
  assert.deepEqual(models.map(m=>m.chat),[false,true,false,false]);
  console.log('PASS dependency routing: running/stopped/missing Ollama, empty/embedding-only/existing catalog, offline and occupied port');
}finally{
  if(env===undefined)delete process.env.OLLAMA_URL; else process.env.OLLAMA_URL=env;
}

const dir=await mkdtemp(join(tmpdir(),'stupid-chess-deps-test-'));
const remote=createServer((_,res)=>{res.setHeader('content-length',5);res.end('hello');});
await new Promise(r=>remote.listen(0,'127.0.0.1',r));
try{
  const url='http://127.0.0.1:'+remote.address().port;
  await download(url,join(dir,'valid'),createHash('sha256').update('hello').digest('hex'),'Test download',quiet);
  assert.equal(await readFile(join(dir,'valid'),'utf8'),'hello');
  await assert.rejects(download(url,join(dir,'corrupt'),'0'.repeat(64),'Test download',quiet),/checksum/);
  console.log('PASS validated download rejects wrong checksum');
  if(process.argv.includes('--real-piper')){
    await mkdir(join(dir,'dependencies'));
    for (let i=0;i<2;i++) await voice(dir,dir,(label)=>console.log(label),i===0?undefined:{download:()=>{throw Error('Piper downloaded twice');}});
    assert.equal(await readFile(join(dir,'dependencies','piper-v1','ready'),'utf8'),'piper-v1');
    console.log('PASS fresh private Python/Piper/Praat, synthesized WAV, then reused dependencies');
  }
}finally{
  await new Promise(r=>remote.close(r));
  await rm(dir,{recursive:true,force:true});
}
