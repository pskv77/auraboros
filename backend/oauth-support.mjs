export const GITHUB_ENTERPRISE_PROMPT = 'GitHub Enterprise URL/domain (blank for github.com)';

/**
 * @typedef {import('@earendil-works/pi-ai').Api} Api
 * @typedef {import('@earendil-works/pi-ai').AuthEvent} AuthEvent
 * @typedef {import('@earendil-works/pi-ai').AuthPrompt} AuthPrompt
 * @typedef {import('@earendil-works/pi-ai').CredentialStore} CredentialStore
 * @typedef {import('@earendil-works/pi-ai').Model<Api>} Model
 * @typedef {import('@earendil-works/pi-coding-agent').ModelRuntime} ModelRuntime
 * @typedef {import('@earendil-works/pi-coding-agent').ProviderModelConfig} ProviderModelConfig
 * @typedef {AuthPrompt & {optional?: boolean}} SafeAuthPrompt
 * @typedef {{getModels(provider: string): readonly Model[], getAvailable(provider: string): Promise<readonly Model[]>}} AvailabilityRuntime
 * @typedef {{id: string, name: string, supportedParameters: string[] | undefined, cost: {input: number, output: number, cacheRead: number, cacheWrite: number} | undefined, pricingStatus: 'free' | 'paid' | 'unknown', input: ('text' | 'image')[] | undefined, contextWindow: number | undefined, maxTokens: number | undefined, reasoning: boolean | undefined}} OpenRouterModelMetadata
 * @typedef {{id: string, name: string, label: string, pricing: 'free' | 'paid' | 'unknown', price: string, cost: {input: number | null, output: number | null, cacheRead: number | null, cacheWrite: number | null}, capabilities: string[], supportedParameters: string[], structuredOutput: 'supported' | 'unsupported' | 'unknown', reasoningMode: 'required' | 'supported' | 'unsupported' | 'unknown', contextWindow: number | null, maxTokens: number | null, pricingConfirmation?: string}} PublicModel
 * @typedef {{id: string, name: string, connected: boolean, credentialStored: boolean, serviceStatus: string, serviceAvailable: boolean | null, modelsAvailability: string, models: PublicModel[], rejectedModelIds?: string[]}} OAuthProviderStatus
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

/** @param {unknown} error */
function errorChain(error) {
  /** @type {{message?: unknown, cause?: unknown, code?: unknown, status?: unknown, statusCode?: unknown, headers?: unknown, response?: unknown}[]} */
  const values = [];
  /** @type {Set<unknown>} */
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current) && values.length < 8) {
    seen.add(current);
    values.push(
      /** @type {{message?: unknown, cause?: unknown, code?: unknown, status?: unknown, statusCode?: unknown, headers?: unknown, response?: unknown}} */ (
        current
      ),
    );
    current = values.at(-1)?.cause;
  }
  return values;
}

/** @param {unknown} headers @param {string} name */
function headerValue(headers, name) {
  if (headers instanceof Headers) return headers.get(name) || '';
  if (!headers || typeof headers !== 'object') return '';
  const expected = name.toLowerCase();
  for (const [key, value] of Object.entries(headers))
    if (key.toLowerCase() === expected && (typeof value === 'string' || typeof value === 'number'))
      return String(value);
  return '';
}

/** @param {unknown} error @param {number} [now] */
export function openRouterRetryAfter(error, now = Date.now()) {
  for (const value of errorChain(error)) {
    const responseHeaders =
      value.response && typeof value.response === 'object'
        ? /** @type {{headers?: unknown}} */ (value.response).headers
        : undefined;
    const raw =
      headerValue(value.headers, 'retry-after') || headerValue(responseHeaders, 'retry-after');
    if (!raw) continue;
    const seconds = Number(raw);
    const delay = Number.isFinite(seconds) ? seconds : (Date.parse(raw) - now) / 1000;
    if (Number.isFinite(delay) && delay >= 0) return Math.min(Math.ceil(delay), 24 * 60 * 60);
  }
  const message = errorChain(error)
    .map((value) => String(value.message || ''))
    .join('\n');
  const milliseconds = message.match(/retry-after-ms\s*[:=]\s*(\d+(?:\.\d+)?)/i)?.[1];
  if (milliseconds !== undefined)
    return Math.min(Math.ceil(Number(milliseconds) / 1000), 24 * 60 * 60);
  const seconds = message.match(/retry-after\s*[:=]\s*(\d+(?:\.\d+)?)/i)?.[1];
  if (seconds !== undefined) return Math.min(Math.ceil(Number(seconds)), 24 * 60 * 60);
  return undefined;
}

/** @param {unknown} error */
export function classifyOpenRouterError(error) {
  const chain = errorChain(error);
  const message = chain.map((value) => String(value.message || '')).join('\n');
  const statuses = chain.map((value) => Number(value.status || value.statusCode));
  const codes = chain.map((value) => String(value.code || ''));
  /** @param {number} status */
  const hasStatus = (status) =>
    statuses.includes(status) || new RegExp(`(?:^|\\D)${status}(?:\\D|$)`).test(message);
  if (/login cancelled|вход отмен|(?:^|\s)aborted(?:\s|$)/i.test(message))
    return { code: 'cancelled', message: 'Вход в OpenRouter отменён.' };
  if (
    hasStatus(402) ||
    /(?:insufficient|low).{0,30}(?:balance|credit)|(?:balance|credit).{0,30}(?:insufficient|exhausted)/i.test(
      message,
    )
  )
    return {
      code: 'insufficient_balance',
      message:
        'Недостаточно средств или кредитов OpenRouter. Пополни баланс либо выбери бесплатную модель.',
    };
  if (hasStatus(429) || codes.includes('rate_limit_exceeded') || /rate.?limit/i.test(message)) {
    const retryAfterSeconds = openRouterRetryAfter(error);
    const rateLimitScope = /\b(?:daily|per day|day limit)\b/i.test(message)
      ? 'daily'
      : /\b(?:per minute|minute limit|minutely)\b/i.test(message)
        ? 'minute'
        : undefined;
    return {
      code: 'rate_limited',
      message:
        (rateLimitScope === 'daily'
          ? 'OpenRouter исчерпал дневной лимит запросов.'
          : rateLimitScope === 'minute'
            ? 'OpenRouter исчерпал минутный лимит запросов.'
            : 'OpenRouter временно ограничил частоту запросов.') +
        (retryAfterSeconds !== undefined
          ? ` Повтори попытку не раньше чем через ${retryAfterSeconds} сек.`
          : ' Сервер не сообщил время восстановления лимита; повтори попытку позже.'),
      retryAfterSeconds,
      rateLimitScope,
    };
  }
  if (
    (hasStatus(400) || hasStatus(404)) &&
    /model.{0,50}(?:not found|unavailable|unsupported|not available|no longer available)|no endpoints found/i.test(
      message,
    )
  )
    return {
      code: 'model_unavailable',
      message: 'Выбранная модель сейчас недоступна в OpenRouter. Выбери другую модель.',
    };
  if (
    hasStatus(400) &&
    /reasoning.{0,40}(?:mandatory|required|cannot be disabled)|(?:mandatory|required).{0,40}reasoning/i.test(
      message,
    )
  )
    return {
      code: 'reasoning_required',
      message:
        'Выбранный endpoint OpenRouter требует reasoning, но его режим нельзя согласовать с метаданными модели в текущем Pi SDK. Выбери другую модель или обнови каталог.',
    };
  if (hasStatus(401))
    return {
      code: 'unauthorized',
      message: 'OpenRouter отклонил данные входа. Выполни вход заново.',
    };
  if (hasStatus(403))
    return {
      code: 'forbidden',
      message:
        'OpenRouter запретил эту операцию. Проверь ограничения ключа, workspace и настройки аккаунта.',
    };
  if (/network|fetch failed|timed?\s*out|timeout|econn|enotfound|socket|dns|offline/i.test(message))
    return {
      code: 'network_error',
      message: 'Не удалось связаться с OpenRouter. Проверь сеть и повтори попытку.',
    };
  return undefined;
}

export function copilotModelRejectedMessage() {
  return 'GitHub Copilot отклонил выбранную модель. На тарифах Free и Student доступен только автоматический выбор модели, который текущая версия Auraboros не поддерживает. На других тарифах модель также может быть недоступна или ограничена настройками аккаунта.';
}

/** @param {string} providerName */
export function reauthMessage(providerName) {
  return `Срок действия входа ${providerName} истёк или доступ был отклонён. Выполни вход заново.`;
}

/** @param {unknown} value */
function finiteCost(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** @param {unknown} value */
function perMillionCost(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed * 1_000_000 : undefined;
}

/** @param {unknown} value */
function positiveInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/** @param {unknown} payload @returns {Map<string, OpenRouterModelMetadata>} */
export function parseOpenRouterModels(payload) {
  const data = /** @type {{data?: unknown}} */ (payload)?.data;
  if (!Array.isArray(data) || data.length > 5000)
    throw new Error('Каталог OpenRouter вернул некорректные model metadata.');
  /** @type {Map<string, OpenRouterModelMetadata>} */
  const result = new Map();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    const value =
      /** @type {{id?: unknown, name?: unknown, supported_parameters?: unknown, pricing?: unknown, architecture?: unknown, context_length?: unknown, top_provider?: unknown}} */ (
        entry
      );
    if (typeof value.id !== 'string' || !value.id || value.id.length > 300) continue;
    const parameters = Array.isArray(value.supported_parameters)
      ? value.supported_parameters.filter(
          (parameter) => typeof parameter === 'string' && parameter.length <= 80,
        )
      : undefined;
    const pricing =
      value.pricing && typeof value.pricing === 'object'
        ? /** @type {{prompt?: unknown, completion?: unknown, input_cache_read?: unknown, input_cache_write?: unknown}} */ (
            value.pricing
          )
        : undefined;
    const inputModalities =
      value.architecture && typeof value.architecture === 'object'
        ? /** @type {{input_modalities?: unknown}} */ (value.architecture).input_modalities
        : undefined;
    const input = Array.isArray(inputModalities)
      ? /** @type {('text' | 'image')[]} */ ([
          ...new Set(inputModalities.filter((item) => item === 'text' || item === 'image')),
        ])
      : undefined;
    const topProvider =
      value.top_provider && typeof value.top_provider === 'object'
        ? /** @type {{max_completion_tokens?: unknown}} */ (value.top_provider)
        : undefined;
    const inputCost = perMillionCost(pricing?.prompt);
    const outputCost = perMillionCost(pricing?.completion);
    const pricingValues = pricing ? Object.values(pricing) : [];
    const normalizedPricing = pricingValues.map(perMillionCost);
    const pricingStatus =
      inputCost === undefined ||
      outputCost === undefined ||
      normalizedPricing.some((price) => price === undefined)
        ? 'unknown'
        : normalizedPricing.some((price) => price !== undefined && price > 0)
          ? 'paid'
          : 'free';
    const cost =
      inputCost === undefined || outputCost === undefined
        ? undefined
        : {
            input: inputCost,
            output: outputCost,
            cacheRead: perMillionCost(pricing?.input_cache_read) ?? 0,
            cacheWrite: perMillionCost(pricing?.input_cache_write) ?? 0,
          };
    result.set(value.id, {
      id: value.id,
      name: typeof value.name === 'string' && value.name.length <= 300 ? value.name : value.id,
      supportedParameters:
        parameters && parameters.length <= 100 ? [...new Set(parameters)] : undefined,
      cost,
      pricingStatus,
      input: input?.length ? input : undefined,
      contextWindow: positiveInteger(value.context_length),
      maxTokens: positiveInteger(topProvider?.max_completion_tokens),
      reasoning: parameters ? parameters.includes('reasoning') : undefined,
    });
  }
  return result;
}

/** @param {unknown} payload */
export function parseOpenRouterModelCapabilities(payload) {
  /** @type {Map<string, string[]>} */
  const result = new Map();
  for (const [id, metadata] of parseOpenRouterModels(payload))
    if (metadata.supportedParameters) result.set(id, metadata.supportedParameters);
  return result;
}

/** @param {string} access @param {AbortSignal} signal @param {string} path @param {typeof fetch} fetcher */
async function fetchOpenRouterModels(access, signal, path, fetcher) {
  const response = await fetcher(`https://openrouter.ai/api/v1/${path}`, {
    headers: { authorization: `Bearer ${access}`, accept: 'application/json' },
    signal,
  });
  if (!response.ok)
    throw Object.assign(new Error(`OpenRouter model catalog returned HTTP ${response.status}.`), {
      status: response.status,
    });
  return parseOpenRouterModels(await response.json());
}

/** @param {string} access @param {AbortSignal} signal @param {typeof fetch} [fetcher] */
export async function fetchOpenRouterModelCapabilities(access, signal, fetcher = globalThis.fetch) {
  const models = await fetchOpenRouterModels(access, signal, 'models', fetcher);
  return new Map(
    [...models].flatMap(([id, metadata]) =>
      metadata.supportedParameters ? [[id, metadata.supportedParameters]] : [],
    ),
  );
}

/** @param {string} access @param {AbortSignal} signal @param {typeof fetch} [fetcher] */
export function fetchOpenRouterPublicModels(access, signal, fetcher = globalThis.fetch) {
  return fetchOpenRouterModels(access, signal, 'models', fetcher);
}

/** @param {string} access @param {AbortSignal} signal @param {typeof fetch} [fetcher] */
export function fetchOpenRouterUserModels(access, signal, fetcher = globalThis.fetch) {
  return fetchOpenRouterModels(access, signal, 'models/user?limit=1000', fetcher);
}

/** @param {Model} model @param {OpenRouterModelMetadata | readonly string[]} [metadataOrParameters] @param {string} [pricingConfirmation] @returns {PublicModel} */
export function publicModel(model, metadataOrParameters, pricingConfirmation) {
  const metadata = Array.isArray(metadataOrParameters)
    ? undefined
    : /** @type {OpenRouterModelMetadata | undefined} */ (metadataOrParameters);
  const supportedParameters = Array.isArray(metadataOrParameters)
    ? metadataOrParameters
    : metadata?.supportedParameters;
  const sourceCost = metadata ? metadata.cost : model.cost;
  const cost = {
    input: finiteCost(sourceCost?.input),
    output: finiteCost(sourceCost?.output),
    cacheRead: finiteCost(sourceCost?.cacheRead),
    cacheWrite: finiteCost(sourceCost?.cacheWrite),
  };
  const rates = Object.values(cost);
  const explicitlyFree =
    model.id.endsWith(':free') || model.id === 'openrouter/free' || /\(free\)/i.test(model.name);
  const pricing = metadata
    ? metadata.pricingStatus
    : rates.every((rate) => rate !== null)
      ? rates.every((rate) => rate === 0) && explicitlyFree
        ? 'free'
        : rates.some((rate) => rate > 0)
          ? 'paid'
          : 'unknown'
      : 'unknown';
  const parameters = supportedParameters ? [...supportedParameters] : [];
  const structuredOutput = supportedParameters
    ? parameters.includes('response_format')
      ? 'supported'
      : 'unsupported'
    : 'unknown';
  const capabilities = [
    ...(metadata?.input ?? model.input),
    ...((metadata?.reasoning ?? model.reasoning) ? ['reasoning'] : []),
    ...(parameters.includes('tools') || parameters.includes('tool_choice') ? ['tool calling'] : []),
    ...(structuredOutput === 'supported' ? ['structured output'] : []),
  ];
  const price =
    pricing === 'free'
      ? 'бесплатно'
      : pricing === 'paid'
        ? `$${cost.input}/$${cost.output} за 1M токенов (ввод/вывод); возможны дополнительные тарифы OpenRouter`
        : 'стоимость неизвестна';
  return {
    id: model.id,
    name: metadata?.name ?? model.name,
    label: `${pricing === 'free' ? 'Бесплатно' : pricing === 'paid' ? 'Платно' : 'Цена неизвестна'} · ${metadata?.name ?? model.name}`,
    pricing,
    cost,
    capabilities,
    supportedParameters: parameters,
    structuredOutput,
    reasoningMode:
      model.reasoning && model.thinkingLevelMap?.off === null
        ? 'required'
        : supportedParameters
          ? parameters.includes('reasoning')
            ? 'supported'
            : 'unsupported'
          : 'unknown',
    contextWindow: Number.isFinite(metadata?.contextWindow ?? model.contextWindow)
      ? (metadata?.contextWindow ?? model.contextWindow)
      : null,
    maxTokens: Number.isFinite(metadata?.maxTokens ?? model.maxTokens)
      ? (metadata?.maxTokens ?? model.maxTokens)
      : null,
    price,
    ...(pricing !== 'free' && pricingConfirmation ? { pricingConfirmation } : {}),
  };
}

/** @param {Model} model @param {OpenRouterModelMetadata | undefined} metadata @param {string | undefined} expected @param {string | null | undefined} received */
export function openRouterRequiresConfirmation(model, metadata, expected, received) {
  return publicModel(model, metadata).pricing !== 'free' && (!expected || received !== expected);
}

/** @param {string} account @param {Pick<PublicModel, 'id' | 'pricing' | 'cost'>} model */
export function openRouterPricingFingerprint(account, model) {
  return JSON.stringify([account, model.id, model.pricing, model.cost]);
}

/** @param {Model} model @param {OpenRouterModelMetadata | undefined} _metadata */
export function openRouterThinkingLevel(model, _metadata) {
  if (!model.reasoning) return 'off';
  if (model.thinkingLevelMap?.off === null) return 'minimal';
  // supported_parameters says that reasoning can be configured, not that it is mandatory.
  // Only Pi's explicit `off: null` contract proves that disabling it is invalid.
  return 'off';
}

/**
 * Build an account-scoped runtime catalog. Only IDs returned by /models/user are retained.
 * Unknown models require every descriptor field that Pi needs; missing values are never invented.
 * @param {readonly Model[]} baseModels
 * @param {ReadonlyMap<string, OpenRouterModelMetadata>} metadata
 * @returns {ProviderModelConfig[]}
 */
export function openRouterModelDescriptors(baseModels, metadata) {
  const base = new Map(baseModels.map((model) => [model.id, model]));
  /** @type {ProviderModelConfig[]} */
  const models = [];
  for (const item of metadata.values()) {
    const known = base.get(item.id);
    const cost = item.cost ?? known?.cost;
    const input = item.input ?? known?.input;
    const contextWindow = item.contextWindow ?? known?.contextWindow;
    const maxTokens = item.maxTokens ?? known?.maxTokens;
    if (!cost || !input?.length || !contextWindow || !maxTokens) continue;
    models.push({
      id: item.id,
      name: item.name,
      api: known?.api ?? 'openai-completions',
      baseUrl: known?.baseUrl ?? 'https://openrouter.ai/api/v1',
      reasoning: item.reasoning ?? known?.reasoning ?? false,
      ...(known?.thinkingLevelMap ? { thinkingLevelMap: known.thinkingLevelMap } : {}),
      input,
      cost,
      contextWindow,
      maxTokens,
      ...(known?.samplingParams ? { samplingParams: known.samplingParams } : {}),
      ...(known?.compat
        ? { compat: known.compat }
        : item.reasoning
          ? { compat: { thinkingFormat: 'openrouter' } }
          : {}),
      ...(known?.inputLimits ? { inputLimits: known.inputLimits } : {}),
    });
  }
  return models;
}

/** @param {readonly Model[]} models @param {ReadonlyMap<string, OpenRouterModelMetadata> | undefined} modelMetadata @param {ReadonlyMap<string, string> | undefined} pricingConfirmations */
function publicModels(models, modelMetadata, pricingConfirmations) {
  const order = { free: 0, paid: 1, unknown: 2 };
  return models
    .map((model) =>
      publicModel(model, modelMetadata?.get(model.id), pricingConfirmations?.get(model.id)),
    )
    .toSorted(
      (left, right) =>
        order[left.pricing] - order[right.pricing] || left.name.localeCompare(right.name),
    );
}

/**
 * @param {{id: string, name: string, runtime: AvailabilityRuntime, credentials: CredentialStore, stored: boolean, reauthRequired?: boolean, verified?: boolean, rejectedModelIds?: string[], modelMetadata?: ReadonlyMap<string, OpenRouterModelMetadata>, pricingConfirmations?: ReadonlyMap<string, string>, now?: number}} options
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
  modelMetadata,
  pricingConfirmations,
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
      models: publicModels(runtime.getModels(id), modelMetadata, pricingConfirmations),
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
      models: publicModels(runtime.getModels(id), modelMetadata, pricingConfirmations),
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
  const connected = !reauthRequired;
  return {
    id,
    name,
    connected,
    credentialStored: true,
    serviceStatus,
    serviceAvailable: reauthRequired ? false : verified && !modelRejected ? true : null,
    modelsAvailability,
    models: publicModels(models, modelMetadata, pricingConfirmations),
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
