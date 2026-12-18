import { spawn } from 'node:child_process';
import { homedir,tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync,existsSync,mkdtempSync,rmSync } from 'node:fs';

const script=join(process.env.APPDATA||'', 'npm/node_modules/@openai/codex/bin/codex.js');
function listModels(){
  const models=[{id:'default',label:'Codex CLI default',efforts:['low','medium','high','xhigh']}];
  try {
    const home=process.env.CODEX_HOME||join(homedir(),'.codex');
    for(const m of JSON.parse(readFileSync(join(home,'models_cache.json'),'utf8')).models)
      if(m.visibility==='list'&&/^[\w.-]+$/.test(m.slug))models.push({id:m.slug,label:m.display_name||m.slug,efforts:(m.supported_reasoning_levels||[]).map(l=>l.effort).filter(e=>/^[a-z_]+$/.test(e))});
  }catch{}
  return models;
}
export const codex={
  id:'codex',label:'Codex CLI',listModels,
  async chat({model,messages,effort}){
    if(!listModels().some(m=>m.id===model))throw Error('Refresh the Codex model list');
    if(effort && !listModels().find(m=>m.id===model)?.efforts.includes(effort))throw Error('Unsupported reasoning effort for this model');
    const cwd=mkdtempSync(join(tmpdir(),'stupid-chess-codex-'));
    const output=join(cwd,'reply.txt');
    const useNode=!process.env.CODEX_BIN&&process.platform==='win32'&&existsSync(script);
    const args=[...(useNode?[script]:[]),'exec','--ephemeral','--ignore-user-config','--skip-git-repo-check','--sandbox','read-only','--disable','shell_tool','-c','web_search="disabled"','-o',output];
    if(effort)args.push('-c','model_reasoning_effort='+JSON.stringify(effort));
    if(model!=='default')args.push('-m',model);
    try {
      await new Promise((resolve,reject)=>{
        const child=spawn(useNode?process.execPath:process.env.CODEX_BIN||'codex',[...args,'-'],{cwd,windowsHide:true,timeout:180000,stdio:['pipe','ignore','pipe']});
        let err='';
        child.stderr.on('data',d=>err=(err+d).slice(-600));
        child.on('error',()=>reject(Error('Install Codex CLI and run codex login, or set CODEX_BIN.')));
        child.on('close',code=>code===0?resolve():reject(Error('Codex CLI failed. '+err)));
        child.stdin.on('error',()=>{});
        child.stdin.end('Play this blindfold chess conversation. No tools. Reply only to the last user turn. For a coin call return only heads or tails.\n'+JSON.stringify(messages));
      });
      return {content:readFileSync(output,'utf8').trim()};
    } finally {rmSync(cwd,{recursive:true,force:true});}
  }
};
