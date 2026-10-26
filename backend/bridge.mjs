import {createInterface} from 'node:readline';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {createClaudeCodeProvider} from './vendor/pi-claude-code/provider.mjs';
import {getClaudeStatus} from './vendor/pi-claude-code/claude-cli.mjs';
import {cleanError,copilotModelRejectedMessage,isCopilotModelRejectedError,isOAuthCredentialError,loginOAuth,logoutOAuth,oauthProviderStatus,reauthMessage,shouldRemoveCredentialEnvironment} from './oauth-support.mjs';
import {runTurn} from './turn.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const profile=process.argv[2];
if(!profile) throw new Error('Profile path is required');
await mkdir(profile,{recursive:true});
for(const key of Object.keys(process.env)) if(shouldRemoveCredentialEnvironment(key)) delete process.env[key];
process.env.CLAUDE_CONFIG_DIR=join(profile,'claude');
process.env.PI_CLAUDE_CODE_CONFIG_DIR=process.env.CLAUDE_CONFIG_DIR;
process.env.PI_CLAUDE_CODE_COMMAND=join(root,'node_modules/@anthropic-ai/claude-code/bin/claude.exe');
await mkdir(process.env.CLAUDE_CONFIG_DIR,{recursive:true});
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
const pending=new Map(), locks=new Map();
let serial=0,job=null,loginController=null,claudeLogin=null;
const reauthRequired=new Set(),verifiedProviders=new Set(),rejectedModels=new Map();
function host(op,data={}) {
  const id='host-'+(++serial);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Хранилище приложения не ответило.'));},30000);
    pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}});
    send({type:'credential',id,op,...data});
  });
}
async function locked(provider,fn) {
  const prior=locks.get(provider)||Promise.resolve();
  const next=prior.catch(()=>{}).then(fn);locks.set(provider,next);
  try{return await next}finally{if(locks.get(provider)===next)locks.delete(provider)}
}
const credentials={
  read:async provider=>(await host('read',{provider}))||undefined,
  list:()=>host('list'),
  modify:(provider,fn)=>locked(provider,async()=>{const current=await host('read',{provider});const next=await fn(current||undefined);if(next!==undefined)await host('write',{provider,value:next});return next===undefined?current:next}),
  delete:provider=>locked(provider,()=>host('delete',{provider})),
};
const runtime=await ModelRuntime.create({credentials,modelsPath:null,modelsStorePath:join(profile,'models-cache.json'),refreshOnCreate:false});
runtime.registerNativeProvider(createClaudeCodeProvider());
const allowed=['openai-codex','github-copilot','claude-code'];
const names={'openai-codex':'ChatGPT / Codex','github-copilot':'GitHub Copilot','claude-code':'Claude'};
async function status() {
  const stored=await credentials.list();
  const claude=await getClaudeStatus(process.env,AbortSignal.timeout(15000));
  const providers=[];
  for(const id of allowed) {
    if(id==='claude-code') {
      providers.push({id,name:names[id],connected:claude.loggedIn,credentialStored:claude.loggedIn,serviceStatus:claude.loggedIn?'available':'not_configured',serviceAvailable:claude.loggedIn,modelsAvailability:claude.loggedIn?'account':'not_authenticated',models:runtime.getModels(id).map(m=>({id:m.id,name:m.name}))});
    }else{
      providers.push(await oauthProviderStatus({id,name:names[id],runtime,credentials,stored:stored.some(c=>c.providerId===id),reauthRequired:reauthRequired.has(id),verified:verifiedProviders.has(id),rejectedModelIds:rejectedModels.get(id)}));
    }
  }
  return {providers};
}
function authPrompt(request,signal) {
  const id='prompt-'+(++serial);
  return new Promise((resolve,reject)=>{
    const abort=()=>{pending.delete(id);send({type:'auth_prompt_clear',id});reject(new Error('Вход отменён.'))};
    if(signal?.aborted){abort();return}
    signal?.addEventListener('abort',abort,{once:true});
    pending.set(id,{resolve:v=>{signal?.removeEventListener('abort',abort);resolve(v)},reject});
    send({type:'auth_prompt',id,prompt:request});
  });
}
async function loginClaude(signal) {
  await new Promise((resolve,reject)=>{
    const child=spawn(process.env.PI_CLAUDE_CODE_COMMAND,['auth','login','--claudeai'],{cwd:profile,env:process.env,windowsHide:true,stdio:['pipe','pipe','pipe']});
    claudeLogin=child;
    let output='',prompted=false;
    const abort=()=>{child.kill();reject(new Error('Вход отменён.'))};
    signal.addEventListener('abort',abort,{once:true});
    const read=chunk=>{
      const text=chunk.toString('utf8').replace(/\x1b\[[0-9;]*m/g,'');output=(output+text).slice(-12000);
      const urls=text.match(/https:\/\/[^\s<>"\x1b]+/g)||[];
      for(const url of urls) if(url.includes('oauth')||url.includes('authorize')) send({type:'auth_event',event:{type:'auth_url',url,open:false,instructions:'Заверши вход в браузере Claude Code.'}});
      if(!prompted && /paste.*(?:code|url)|enter.*(?:code|url)/i.test(text)) {
        prompted=true;authPrompt({type:'manual_code',message:'Если браузер не вернул ответ автоматически, вставь код Claude Code.'},signal).then(code=>child.stdin.write(code+'\n')).catch(()=>{});
      }
    };
    child.stdout.on('data',read);child.stderr.on('data',read);
    child.once('error',reject);
    child.once('close',code=>{signal.removeEventListener('abort',abort);claudeLogin=null;code===0?resolve():reject(new Error(signal.aborted?'Вход отменён.':'Claude Code не завершил вход. Попробуй ещё раз.'))});
  });
}
async function handle(message) {
  if(message.type==='host_reply'||message.type==='auth_reply') {
    const callback=pending.get(message.id);if(callback){pending.delete(message.id);message.error?callback.reject(new Error(message.error)):callback.resolve(message.value)}return;
  }
  if(message.type==='cancel') {
    loginController?.abort();claudeLogin?.kill();if(job){job.cancelled=true;await job.session?.abort()}return;
  }
  const id=message.id;
  try {
    if(message.type==='status') {send({type:'result',id,data:await status()});return}
    if(message.type==='logout') {
      if(job||loginController) throw new Error('Сначала останови текущую операцию.');
      if(message.provider==='claude-code') await new Promise((resolve,reject)=>{const c=spawn(process.env.PI_CLAUDE_CODE_COMMAND,['auth','logout'],{cwd:profile,env:process.env,windowsHide:true,stdio:'ignore'});c.once('error',reject);c.once('close',code=>code===0?resolve():reject(new Error('Не удалось выйти из Claude.')))});
      else if(['openai-codex','github-copilot'].includes(message.provider)) await logoutOAuth(runtime,message.provider);
      else throw new Error('Неизвестный провайдер');
      reauthRequired.delete(message.provider);verifiedProviders.delete(message.provider);rejectedModels.delete(message.provider);
      send({type:'result',id,data:await status()});return;
    }
    if(message.type==='login') {
      if(job||loginController) throw new Error('Дождись завершения текущей операции.');
      if(!allowed.includes(message.provider))throw new Error('Неизвестный провайдер');
      loginController=new AbortController();const timer=setTimeout(()=>loginController?.abort(),600000);
      try {
        if(message.provider==='claude-code') await loginClaude(loginController.signal);
        else {
          let deviceId;try{deviceId=await readFile(join(profile,'device-id'),'utf8')}catch{deviceId='urn:uuid:'+randomUUID();await writeFile(join(profile,'device-id'),deviceId,{mode:0o600})}
          await loginOAuth(runtime,message.provider,loginController.signal,authPrompt,event=>send({type:'auth_event',event}),()=>deviceId);
        }
        reauthRequired.delete(message.provider);verifiedProviders.add(message.provider);rejectedModels.delete(message.provider);
        send({type:'result',id,data:await status()});
      }finally{clearTimeout(timer);loginController=null}
      return;
    }
    if(message.type==='generate') {
      if(job||loginController)throw new Error('Сначала заверши текущую операцию.');
      if(!allowed.includes(message.provider))throw new Error('Выбери провайдера в настройках.');
      if(reauthRequired.has(message.provider))throw new Error(`OAuth refresh failed for ${message.provider}`);
      if(['openai-codex','github-copilot'].includes(message.provider)) {
        const available=await runtime.getAvailable(message.provider);
        if(!available.some(candidate=>candidate.id===message.model))throw new Error('Выбранная модель недоступна для подключённого аккаунта. Обнови список или выполни вход заново.');
      }
      const model=runtime.getModel(message.provider,message.model);
      if(!model)throw new Error('Выбранная модель не найдена. Обнови список в настройках.');
      job={id,session:null,cancelled:false};const active=job;
      const timer=setTimeout(()=>{active.cancelled=true;active.session?.abort()},300000);
      try {
        const data=await runTurn({runtime,model,kind:message.kind,prompt:message.prompt,system:message.system,cwd:profile,isCancelled:()=>active.cancelled,onDelta:text=>send({type:'delta',id,text}),onSession:s=>{active.session=s;if(active.cancelled)s.abort()}});
        if(active.cancelled)throw new Error('Запрос остановлен.');
        verifiedProviders.add(message.provider);reauthRequired.delete(message.provider);
        send({type:'result',id,data});
      }finally{clearTimeout(timer);job=null}
      return;
    }
    throw new Error('Неизвестная команда');
  }catch(e){
    const rejectedCopilotModel=message.provider==='github-copilot' && isCopilotModelRejectedError(e);
    const authFailure=['openai-codex','github-copilot'].includes(message.provider) && isOAuthCredentialError(e);
    if(authFailure) reauthRequired.add(message.provider);
    if(rejectedCopilotModel) {
      const rejected=rejectedModels.get(message.provider)||new Set();
      if(message.model) rejected.add(message.model);
      rejectedModels.set(message.provider,rejected);
      verifiedProviders.delete(message.provider);
    }
    send({type:'error',id,error:rejectedCopilotModel?copilotModelRejectedMessage():authFailure?reauthMessage(names[message.provider]):cleanError(e),reauthProvider:authFailure?message.provider:undefined,rejectedModelProvider:rejectedCopilotModel?message.provider:undefined,rejectedModel:rejectedCopilotModel?message.model:undefined});
  }
}
createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  try { const message=JSON.parse(line);handle(message).catch(e=>send({type:'error',id:message.id,error:cleanError(e)})); }
  catch{send({type:'error',error:'Некорректная команда приложения.'})}
}).on('close',()=>{loginController?.abort();claudeLogin?.kill();job?.session?.dispose();setTimeout(()=>process.exit(0),200).unref()});
send({type:'ready'});
