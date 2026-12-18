// Installed Windows builds only. All network and install work stays off the game server.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createServer } from 'node:net';
import { classifyOllamaModel } from './providers/ollama.js';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const ps = join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const pythonZip = ['https://www.python.org/ftp/python/3.13.13/python-3.13.13-embed-amd64.zip','8766a8775746235e23cf5aee5027ab1060bb981d93110577adcf3508aa0cbd55'];
const pipWheel = ['https://files.pythonhosted.org/packages/44/3c/d717024885424591d5376220b5e836c2d5293ce2011523c9de23ff7bf068/pip-25.3-py3-none-any.whl','9655943313a94722b7774661c21049070f6bbb0a1516bf02f7c8d5d9201514cd'];
const voiceBase = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/libritts_r/medium/';
const voiceName = 'en_US-libritts_r-medium.onnx';
const voices = [[voiceName,'10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195'],[voiceName+'.json','b471dc60d2d8335e819c393d196d6fbf792817f40051257b269878505bc9afb3']];
const defaultModel = 'frob/qwen3.5-instruct:4b';
const endpoint = 'http://127.0.0.1:11434';
const has = path => access(path).then(()=>true,()=>false);
const sha = async file => {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
};

async function json(url, body, timeout=8000) {
  const res = await fetch(url,{signal:AbortSignal.timeout(timeout), ...(body ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)} : {})});
  if (!res.ok) throw Error('HTTP '+res.status);
  return res.json();
}
async function download(url, file, expected, label, emit) {
  emit(label);
  const response = await fetch(url,{signal:AbortSignal.timeout(900000)});
  if (!response.ok || !response.body) throw Error(label+' returned HTTP '+response.status);
  const total = Number(response.headers.get('content-length')) || undefined;
  let received=0,last=0;
  await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,_,done){
    received+=chunk.length;
    if (Date.now()-last>700) { last=Date.now(); emit(label,received,total); }
    done(null,chunk);
  }}),createWriteStream(file,{flags:'wx'}));
  if (await sha(file)!==expected) throw Error(label+' checksum did not match');
}

const smoke = "import sys; sys.path.insert(0,sys.argv[1]); import parselmouth; from voice import render; assert render('Well played.', 'happy').startswith(b'RIFF')";
async function voice(root, temp, emit, io={download,run}) {
  const ready=join(root,'dependencies','piper-v1');
  if (await has(join(ready,'ready'))) return;
  const stage=join(temp,'piper');
  const exe=join(stage,'python.exe');
  const modelDir=join(stage,'voices');
  const archive=join(temp,'python.zip');
  const wheel=join(temp,'pip-25.3-py3-none-any.whl');
  await io.download(pythonZip[0],archive,pythonZip[1],'Downloading Python for Mittens',emit);
  await io.run(ps,['-NoProfile','-NonInteractive','-Command','Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:SC_ZIP,$env:SC_DEST)'],{env:{...process.env,SC_ZIP:archive,SC_DEST:stage},windowsHide:true,timeout:120000});
  await writeFile(join(stage,'python313._pth'),'python313.zip\n.\nLib/site-packages\n','ascii');
  await io.download(pipWheel[0],wheel,pipWheel[1],'Downloading Piper package installer',emit);
  emit('Installing Piper and voice processing libraries');
  await io.run(exe,['-c',"import sys; sys.path.insert(0,sys.argv.pop(1)); from pip._internal.cli.main import main; raise SystemExit(main())",wheel,'--isolated','install','--disable-pip-version-check','--no-cache-dir','--retries','1','--timeout','20','--only-binary=:all:','--index-url','https://pypi.org/simple','--target',join(stage,'Lib','site-packages'),'piper-tts==1.8.0','numpy','praat-parselmouth'],{windowsHide:true,timeout:360000});
  await mkdir(modelDir,{recursive:true});
  for (const [file,hash] of voices) {
    const old=join(root,'voices',file);
    if (await has(old) && await sha(old)===hash) await copyFile(old,join(modelDir,file));
    else await io.download(voiceBase+file,join(modelDir,file),hash,'Downloading Mittens’ voice',emit);
  }
  emit('Verifying Mittens can speak');
  await io.run(exe,['-X','utf8','-c',smoke,here],{env:{...process.env,SC_VOICE_DIR:modelDir},windowsHide:true,timeout:60000});
  await writeFile(join(stage,'ready'),'piper-v1');
  // Never replace an unrelated Python installation; publish only a verified directory.
  await rename(stage,ready);
}

async function catalog(base=endpoint, request=json) {
  const tags=await request(base+'/api/tags');
  if (!Array.isArray(tags.models)) throw Error('Unexpected Ollama model catalog');
  return Promise.all(tags.models.map(async model=>({
    ...model,chat:await classifyOllamaModel(model,name=>request(base+'/api/show',{model:name},3000)),
  })));
}

async function pull(base, model, emit) {
  const res=await fetch(base+'/api/pull',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model,stream:true}),signal:AbortSignal.timeout(3600000)});
  if (!res.ok || !res.body) throw Error('Model download returned HTTP '+res.status);
  let buffer='',success=false,last=0;
  const layers=new Map();
  const line = raw => {
    if (!raw.trim()) return;
    const event=JSON.parse(raw);
    if (event.error) throw Error('Ollama could not download the default model');
    if (event.status==='success') success=true;
    if (event.digest && Number.isFinite(event.total) && Number.isFinite(event.completed)) {
      layers.set(event.digest,[event.completed,event.total]);
      const done=[...layers.values()].reduce((sum,[bytes])=>sum+bytes,0);
      // Ollama reveals layers incrementally; don't pretend to know the full model size.
      if (Date.now()-last>700) { last=Date.now(); emit('Downloading '+model,done); }
    }
  };
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer+=chunk;
    for (let i; (i=buffer.indexOf('\n'))>=0;) { line(buffer.slice(0,i));buffer=buffer.slice(i+1); }
  }
  line(buffer);
  if (!success) throw Error('Model download did not finish');
}
async function getOllama(local=process.env.LOCALAPPDATA || '') {
  const found=join(local,'Programs','Ollama','ollama.exe');
  if (await has(found)) return found;
  const pf=process.env.ProgramFiles && join(process.env.ProgramFiles,'Ollama','ollama.exe');
  if (pf && await has(pf)) return pf;
  const where=join(process.env.SystemRoot || 'C:/Windows','System32','where.exe');
  try {
    const {stdout}=await run(where,['ollama.exe'],{windowsHide:true,timeout:5000});
    return stdout.trim().split(/\r?\n/)[0];
  } catch { return null; }
}
async function installOllama(temp,emit) {
  emit('Checking official Ollama release');
  const release=await json('https://api.github.com/repos/ollama/ollama/releases/latest',undefined,15000);
  const asset=release.assets?.find(a=>a.name==='OllamaSetup.exe');
  if (release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name||'') || !/^sha256:[a-f0-9]{64}$/.test(asset?.digest||'')) throw Error('No verified Windows Ollama installer was found');
  const setup=join(temp,'OllamaSetup.exe');
  await download('https://github.com/ollama/ollama/releases/download/'+release.tag_name+'/OllamaSetup.exe',setup,asset.digest.slice(7),'Downloading official Ollama installer',emit);
  emit('Installing Ollama for this Windows user');
  await run(setup,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CURRENTUSER','/NOICONS'],{cwd:process.env.SystemRoot || 'C:/Windows',windowsHide:true,timeout:360000});
  const exe=await getOllama();
  if (!exe) throw Error('Ollama executable was not found after installing');
  return exe;
}
async function ollama(temp,emit,io={catalog,getOllama,installOllama,pull,portResponds:async()=>!!await fetch(endpoint,{signal:AbortSignal.timeout(1500)}).catch(()=>null),start:exe=>{
  const child=spawn(exe,['serve'],{cwd:dirname(exe),detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,OLLAMA_HOST:'127.0.0.1:11434'}});
  child.on('error',()=>{});
  child.unref();
},wait}) {
  if (process.env.OLLAMA_URL && process.env.OLLAMA_URL.replace(/\/$/,'')!==endpoint) return;
  let models=await io.catalog().catch(()=>null);
  if (!models) {
    // Don't install/start another server if some service already owns this port.
    if (await io.portResponds()) throw Error('Port 11434 is responding, but the Ollama catalog is unavailable');
    const exe=await io.getOllama() || await io.installOllama(temp,emit);
    emit('Starting local Ollama');
    models=await io.catalog().catch(()=>null);
    if (!models) io.start(exe);
    for(let i=0;!models && i<24;i++) { await io.wait(750); models=await io.catalog().catch(()=>null); }
    if (!models) throw Error('Ollama did not start on port 11434');
  }
  if (models.some(m=>m.chat || [m.name,m.model].includes(defaultModel))) return;
  await io.pull(endpoint,defaultModel,emit);
  const updated=await io.catalog();
  if (!updated.some(m=>m.chat && [m.name,m.model].includes(defaultModel))) throw Error('The downloaded model did not appear in Ollama');
}

async function main(root) {
  const base=join(root,'dependencies');
  const temp=join(base,'setup-'+randomUUID());
  await mkdir(temp,{recursive:true});
  const status=join(base,'status.json');
  const items={};
  let written=Promise.resolve();
  const write=(id,data)=>{
    items[id]=data;
    const body=JSON.stringify(items);
    written=written.then(async()=>{
      const next=join(temp,'status.json');
      await writeFile(next,body);
      await rename(next,status);
    }).catch(()=>{});
  };
  const task=async (id, action)=>{
    const emit=(label,bytes,total)=>write(id,{state:'running',label,bytes,total});
    try { await action(emit); write(id,{state:'ready'}); }
    catch {
      write(id,{state:'error',label:id==='piper'?'Mittens voice setup paused. It will retry next launch.':'Ollama setup paused. Check your connection or Ollama, then reopen the game.'});
    }
  };
  try { await Promise.all([task('piper',emit=>voice(root,temp,emit)),task('ollama',emit=>ollama(temp,emit))]); await written; }
  finally { await rm(temp,{recursive:true,force:true}); }
}
async function lockedSetup(root) {
  // Windows destroys the named pipe when the owner exits, including after a crash.
  const key=createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0,32);
  const lock=createServer(s=>s.destroy());
  try {
    await new Promise((ok,fail)=>{lock.once('error',fail);lock.listen('\\\\.\\pipe\\stupid-chess-setup-'+key,ok);});
  } catch(e) { if(e.code==='EADDRINUSE')return; throw e; }
  try { await main(root); }
  finally { lock.close(); }
}
if (process.argv[1] && resolve(process.argv[1]).toLowerCase()===fileURLToPath(import.meta.url).toLowerCase() && process.env.SC_DATA_DIR) {
  lockedSetup(dirname(resolve(process.env.SC_DATA_DIR))).catch(()=>{process.exitCode=1;});
}
export { catalog, download, ollama, voice };
