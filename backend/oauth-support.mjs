export const GITHUB_ENTERPRISE_PROMPT = 'GitHub Enterprise URL/domain (blank for github.com)';

/**
 * @typedef {import('@earendil-works/pi-ai').Api} Api
 * @typedef {import('@earendil-works/pi-ai').AuthEvent} AuthEvent
 * @typedef {import('@earendil-works/pi-ai').AuthPrompt} AuthPrompt
 * @typedef {import('@earendil-works/pi-ai').CredentialStore} CredentialStore
 * @typedef {import('@earendil-works/pi-ai').Model<Api>} Model
 * @typedef {import('@earendil-works/pi-coding-agent').ModelRuntime} ModelRuntime
 * @typedef {AuthPrompt & {optional?: boolean}} SafeAuthPrompt
 * @typedef {{getModels(provider: string): readonly Model[], getAvailable(provider: string): Promise<readonly Model[]>}} AvailabilityRuntime
 * @typedef {{id: string, name: string, connected: boolean, credentialStored: boolean, serviceStatus: string, serviceAvailable: boolean | null, modelsAvailability: string, models: {id: string, name: string}[], rejectedModelIds?: string[]}} OAuthProviderStatus
 */

/** @param {string} provider @param {AuthPrompt} request @returns {SafeAuthPrompt} */
export function prepareAuthPrompt(provider, request) {
  const {
    signal: _,
    optional: __,
    ...prompt
  } = /** @type {SafeAuthPrompt & {signal?: AbortSignal}} */ (request);
  /** @type {SafeAuthPrompt} */
  const safe = { ...prompt };
  if (
    provider === 'github-copilot' &&
    safe.type === 'text' &&
    safe.message === GITHUB_ENTERPRISE_PROMPT
  )
    safe.optional = true;
  return safe;
}

/** @param {string} name */
export function shouldRemoveCredentialEnvironment(name) {
  const key = name.toUpperCase();
  return (
    key.endsWith('API_KEY') ||
    key.endsWith('ACCESS_TOKEN') ||
    key.endsWith('REFRESH_TOKEN') ||
    key.startsWith('ANTHROPIC_') ||
    key.startsWith('CLAUDE_CODE_OAUTH') ||
    key.startsWith('CLAUDE_CODE_USE_') ||
    key.startsWith('OPENAI_') ||
    key.startsWith('COPILOT_') ||
    key.startsWith('PI_CLAUDE_') ||
    key === 'CLAUDE_CONFIG_DIR'
  );
}

/** @param {unknown} value */
export function redactSecrets(value) {
  return String(value)
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[redacted]')
    .replace(/\b(?:sk-[A-Za-z0-9_.-]{15,}|eyJ[A-Za-z0-9_.-]{15,})\b/g, '[redacted]')
    .replace(/\b((?:access|refresh)_token=)[^\s&"'<>]+/gi, '$1[redacted]')
    .replace(/(["']?(?:access|refresh|token)["']?\s*[:=]\s*["'])[^"']+(["'])/gi, '$1[redacted]$2')
    .replace(/\btid=[^\s"'<>]{10,}/gi, '[redacted]');
}

/** @param {unknown} error */
export function cleanError(error) {
  const value = /** @type {{message?: unknown}} */ (error);
  return redactSecrets(value?.message || error).slice(0, 3000);
}

/** @param {unknown} error */
export function isOAuthCredentialError(error) {
  /** @type {string[]} */
  const messages = [];
  /** @type {Set<unknown>} */
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current) && messages.length < 8) {
    seen.add(current);
    const value = /** @type {{message?: unknown, cause?: unknown}} */ (current);
    messages.push(String(value.message || current));
    current = value.cause;
  }
  return /oauth refresh failed|invalid_grant|bad credentials|unauthori[sz]ed|authentication failed|token.{0,40}(?:expired|invalid|revoked)|(?:^|\D)(?:401|403)(?:\D|$)/i.test(
    messages.join('\n'),
  );
}

/** @param {unknown} error */
export function isCopilotModelRejectedError(error) {
  /** @type {string[]} */
  const messages = [];
  /** @type {Set<unknown>} */
  const seen = new Set();
  let current = error;
  let unsupported = false,
    badRequest = false;
  while (current && !seen.has(current) && messages.length < 8) {
    seen.add(current);
    const value =
      /** @type {{message?: unknown, cause?: unknown, code?: unknown, status?: unknown, statusCode?: unknown}} */ (
        current
      );
    messages.push(String(value.message || current));
    unsupported = unsupported || value.code === 'model_not_supported';
    badRequest = badRequest || Number(value.status || value.statusCode) === 400;
    current = value.cause;
  }
  const message = messages.join('\n');
  return (
    (unsupported || /model_not_supported/i.test(message)) &&
    (badRequest || /(?:^|\D)400(?:\D|$)/.test(message))
  );
}

export function copilotModelRejectedMessage() {
  return 'GitHub Copilot отклонил выбранную модель. На тарифах Free и Student доступен только автоматический выбор модели, который текущая версия Auraboros не поддерживает. На других тарифах модель также может быть недоступна или ограничена настройками аккаунта.';
}

/** @param {string} providerName */
export function reauthMessage(providerName) {
  return `Срок действия входа ${providerName} истёк или доступ был отклонён. Выполни вход заново.`;
}

/** @param {readonly Model[]} models */
function publicModels(models) {
  return models.map((model) => ({ id: model.id, name: model.name }));
}

/**
 * @param {{id: string, name: string, runtime: AvailabilityRuntime, credentials: CredentialStore, stored: boolean, reauthRequired?: boolean, verified?: boolean, rejectedModelIds?: string[], now?: number}} options
 * @returns {Promise<OAuthProviderStatus>}
 */
export async function oauthProviderStatus({
  id,
  name,
  runtime,
  credentials,
  stored,
  reauthRequired = false,
  verified = false,
  rejectedModelIds = [],
  now = Date.now(),
}) {
  if (!stored) {
    return {
      id,
      name,
      connected: false,
      credentialStored: false,
      serviceStatus: 'not_configured',
      serviceAvailable: false,
      modelsAvailability: 'not_authenticated',
      models: publicModels(runtime.getModels(id)),
    };
  }
  const credential = await credentials.read(id);
  if (!credential) {
    return {
      id,
      name,
      connected: false,
      credentialStored: false,
      serviceStatus: 'not_configured',
      serviceAvailable: false,
      modelsAvailability: 'not_authenticated',
      models: publicModels(runtime.getModels(id)),
    };
  }
  const availableModelIds = /** @type {{availableModelIds?: unknown}} */ (credential)
    .availableModelIds;
  const explicit =
    Array.isArray(availableModelIds) &&
    availableModelIds.every((modelId) => typeof modelId === 'string');
  const modelsAvailability = explicit
    ? availableModelIds.length
      ? 'explicit'
      : 'explicit_empty'
    : 'unknown';
  const expired =
    credential.type === 'oauth' && Number.isFinite(credential.expires) && credential.expires <= now;
  const rejected = new Set(rejectedModelIds);
  const models = reauthRequired
    ? []
    : (await runtime.getAvailable(id)).filter((model) => !rejected.has(model.id));
  const modelRejected = rejected.size > 0;
  const serviceStatus = reauthRequired
    ? 'reauth_required'
    : expired
      ? 'refresh_required'
      : modelRejected
        ? 'model_rejected'
        : verified
          ? 'available'
          : 'unknown';
  const connected = !reauthRequired && (!modelRejected || models.length > 0);
  return {
    id,
    name,
    connected,
    credentialStored: true,
    serviceStatus,
    serviceAvailable: reauthRequired ? false : verified && !modelRejected ? true : null,
    modelsAvailability,
    models: publicModels(models),
    rejectedModelIds: [...rejected],
  };
}

/**
 * @param {ModelRuntime} runtime
 * @param {string} provider
 * @param {AbortSignal} signal
 * @param {(prompt: SafeAuthPrompt, signal?: AbortSignal) => Promise<string>} prompt
 * @param {(event: AuthEvent) => void} notify
 * @param {() => string} getDeviceId
 */
export function loginOAuth(runtime, provider, signal, prompt, notify, getDeviceId) {
  return runtime.login(
    provider,
    'oauth',
    {
      signal,
      prompt: (request) => prompt(prepareAuthPrompt(provider, request), request.signal || signal),
      notify,
    },
    { getDeviceId },
  );
}

/** @param {ModelRuntime} runtime @param {string} provider */
export function logoutOAuth(runtime, provider) {
  return runtime.logout(provider);
}
