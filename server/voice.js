import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {dirname,join} from 'node:path';

let worker, idle;
const jobs=[];
function voiceConfig(){
  const env = {...process.env};
  if (env.SC_BUILD_ID && env.SC_DATA_DIR && !env.PIPER_PYTHON) {
    const dir=join(dirname(env.SC_DATA_DIR),'dependencies','piper-v1');
    if (!existsSync(join(dir,'ready'))) return null;
    env.PIPER_PYTHON=join(dir,'python.exe');
    env.SC_VOICE_DIR=join(dir,'voices');
  }
  return {python:env.PIPER_PYTHON||'python',env};
}
function dispatch(){
  clearTimeout(idle);
  if(!jobs.length){
    idle=setTimeout(()=>{worker?.kill();worker=null;},60000);
    idle.unref();
    return;
  }
  if(!worker){
    const config=voiceConfig();
    if(!config){
      const error=Object.assign(new Error('Mittens voice setup is not ready yet'),{status:503});
      for(const job of jobs.splice(0))job.reject(error);
      return;
    }
    const child=worker=spawn(config.python,['-X','utf8',fileURLToPath(new URL('./voice.py',import.meta.url))],{env:config.env,windowsHide:true,stdio:['pipe','pipe','inherit']});
    const fail=()=>{
      if(worker!==child)return;
      worker=null;
      child.kill();
      for(const job of jobs.splice(0)){clearTimeout(job.timer);job.reject(Error('Local voice unavailable'));}
    };
    child.on('error',fail);child.on('exit',fail);child.stdin.on('error',fail);
    createInterface({input:child.stdout}).on('line',line=>{
      if(child!==worker||!jobs.length)return;
      const job=jobs.shift();clearTimeout(job.timer);
      const audio=Buffer.from(line,'base64');
      if(audio.toString('ascii',0,4)==='RIFF')job.resolve(audio);
      else job.reject(Error('Voice synthesis failed'));
      dispatch();
    });
  }
  const job=jobs[0];
  job.timer=setTimeout(()=>worker?.kill(),20000);
  worker.stdin.write(JSON.stringify(job.data)+'\n');
}
export function speak({text,face}){
  if(typeof text!=='string'||!text.trim()||text.length>360||jobs.length>=6)throw Error('Voice request unavailable');
  return new Promise((resolve,reject)=>{
    jobs.push({data:{text,face:String(face).slice(0,12)},resolve,reject});
    if(jobs.length===1)dispatch();
  });
}
