export const GITHUB_ENTERPRISE_PROMPT = 'GitHub Enterprise URL/domain (blank for github.com)';

export function prepareAuthPrompt(provider, request) {
  const {signal:_, optional:__, ...safe}=request;
  if(provider==='github-copilot' && safe.type==='text' && safe.message===GITHUB_ENTERPRISE_PROMPT) safe.optional=true;
  return safe;
}

export function shouldRemoveCredentialEnvironment(name) {
  const key=name.toUpperCase();
  return key.endsWith('API_KEY') || key.endsWith('ACCESS_TOKEN') || key.endsWith('REFRESH_TOKEN') || key.startsWith('ANTHROPIC_') || key.startsWith('CLAUDE_CODE_OAUTH') || key.startsWith('CLAUDE_CODE_USE_') || key.startsWith('OPENAI_') || key.startsWith('COPILOT_') || key.startsWith('PI_CLAUDE_') || key==='CLAUDE_CONFIG_DIR';
}

export function redactSecrets(value) {
  return String(value)
    .replace(/\bBearer\s+[^\s"'<>]+/gi,'Bearer [redacted]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,'[redacted]')
    .replace(/\b(?:sk-[A-Za-z0-9_.-]{15,}|eyJ[A-Za-z0-9_.-]{15,})\b/g,'[redacted]')
    .replace(/\b((?:access|refresh)_token=)[^\s&"'<>]+/gi,'$1[redacted]')
    .replace(/(["']?(?:access|refresh|token)["']?\s*[:=]\s*["'])[^"']+(["'])/gi,'$1[redacted]$2')
    .replace(/\btid=[^\s"'<>]{10,}/gi,'[redacted]');
}

export function cleanError(error) {
  return redactSecrets(error?.message||error).slice(0,3000);
}

export function isOAuthCredentialError(error) {
  const messages=[];
  const seen=new Set();
  let current=error;
  while(current && !seen.has(current) && messages.length<8) {
    seen.add(current);
    messages.push(String(current?.message||current));
    current=current?.cause;
  }
  return /oauth refresh failed|invalid_grant|bad credentials|unauthori[sz]ed|authentication failed|token.{0,40}(?:expired|invalid|revoked)|(?:^|\D)(?:401|403)(?:\D|$)/i.test(messages.join('\n'));
}

export function isCopilotModelRejectedError(error) {
  const messages=[];
  const seen=new Set();
  let current=error;
  let unsupported=false,badRequest=false;
  while(current && !seen.has(current) && messages.length<8) {
    seen.add(current);
    messages.push(String(current?.message||current));
    unsupported=unsupported || current?.code==='model_not_supported';
    badRequest=badRequest || Number(current?.status||current?.statusCode)===400;
    current=current?.cause;
  }
  const message=messages.join('\n');
  return (unsupported || /model_not_supported/i.test(message)) && (badRequest || /(?:^|\D)400(?:\D|$)/.test(message));
}

export function copilotModelRejectedMessage() {
  return 'GitHub Copilot отклонил выбранную модель. На тарифах Free и Student доступен только автоматический выбор модели, который текущая версия Auraboros не поддерживает. На других тарифах модель также может быть недоступна или ограничена настройками аккаунта.';
}

export function reauthMessage(providerName) {
  return `Срок действия входа ${providerName} истёк или доступ был отклонён. Выполни вход заново.`;
}

function publicModels(models) {
  return models.map(model=>({id:model.id,name:model.name}));
}

export async function oauthProviderStatus({id,name,runtime,credentials,stored,reauthRequired=false,verified=false,rejectedModelIds=[],now=Date.now()}) {
  if(!stored) {
    return {id,name,connected:false,credentialStored:false,serviceStatus:'not_configured',serviceAvailable:false,modelsAvailability:'not_authenticated',models:publicModels(runtime.getModels(id))};
  }
  const credential=await credentials.read(id);
  if(!credential) {
    return {id,name,connected:false,credentialStored:false,serviceStatus:'not_configured',serviceAvailable:false,modelsAvailability:'not_authenticated',models:publicModels(runtime.getModels(id))};
  }
  const explicit=Array.isArray(credential.availableModelIds) && credential.availableModelIds.every(modelId=>typeof modelId==='string');
  const modelsAvailability=explicit?(credential.availableModelIds.length?'explicit':'explicit_empty'):'unknown';
  const expired=credential.type==='oauth' && Number.isFinite(credential.expires) && credential.expires<=now;
  const rejected=new Set(rejectedModelIds);
  const models=reauthRequired?[]:(await runtime.getAvailable(id)).filter(model=>!rejected.has(model.id));
  const modelRejected=rejected.size>0;
  const serviceStatus=reauthRequired?'reauth_required':expired?'refresh_required':modelRejected?'model_rejected':verified?'available':'unknown';
  const connected=!reauthRequired && (!modelRejected || models.length>0);
  return {id,name,connected,credentialStored:true,serviceStatus,serviceAvailable:reauthRequired?false:verified && !modelRejected?true:null,modelsAvailability,models:publicModels(models),rejectedModelIds:[...rejected]};
}

export function loginOAuth(runtime,provider,signal,prompt,notify,getDeviceId) {
  return runtime.login(provider,'oauth',{signal,prompt:request=>prompt(prepareAuthPrompt(provider,request),request.signal||signal),notify},{getDeviceId});
}

export function logoutOAuth(runtime,provider) {
  return runtime.logout(provider);
}
