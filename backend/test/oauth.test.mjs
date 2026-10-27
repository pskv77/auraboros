import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  GITHUB_ENTERPRISE_PROMPT,
  classifyOpenRouterError,
  cleanError,
  copilotModelRejectedMessage,
  fetchOpenRouterModelCapabilities,
  fetchOpenRouterUserModels,
  isCopilotModelRejectedError,
  isOAuthCredentialError,
  loginOAuth,
  logoutOAuth,
  oauthProviderStatus,
  openRouterRequiresConfirmation,
  openRouterModelDescriptors,
  openRouterPricingFingerprint,
  openRouterRetryAfter,
  openRouterThinkingLevel,
  parseOpenRouterModelCapabilities,
  parseOpenRouterModels,
  prepareAuthPrompt,
  publicModel,
  shouldRemoveCredentialEnvironment,
} from '../oauth-support.mjs';

/**
 * @typedef {import('@earendil-works/pi-ai').Credential} Credential
 * @typedef {import('@earendil-works/pi-ai').CredentialStore} CredentialStore
 * @typedef {import('@earendil-works/pi-ai').AuthPrompt} AuthPrompt
 * @typedef {import('@earendil-works/pi-ai').OAuthCredential} OAuthCredential
 * @typedef {import('@earendil-works/pi-coding-agent').ModelRuntime} ModelRuntimeType
 */

class MemoryCredentials {
  /** @param {Record<string, Credential>} [entries] */
  constructor(entries = {}) {
    /** @type {Map<string, Credential>} */
    this.entries = new Map(Object.entries(entries));
  }
  /** @param {string} provider */
  async read(provider) {
    return this.entries.get(provider);
  }
  async list() {
    return [...this.entries].map(([providerId, value]) => ({ providerId, type: value.type }));
  }
  /** @param {string} provider @param {(current: Credential | undefined) => Promise<Credential | undefined>} fn */
  async modify(provider, fn) {
    const next = await fn(this.entries.get(provider));
    if (next !== undefined) this.entries.set(provider, next);
    return next === undefined ? this.entries.get(provider) : next;
  }
  /** @param {string} provider */
  async delete(provider) {
    this.entries.delete(provider);
  }
}

/**
 * @param {string[] | undefined} availableModelIds
 * @param {number} [expires]
 * @returns {OAuthCredential & {availableModelIds?: string[]}}
 */
const credential = (availableModelIds, expires = Date.now() + 60_000) => ({
  type: 'oauth',
  access: 'synthetic-access',
  refresh: 'synthetic-refresh',
  expires,
  ...(availableModelIds === undefined ? {} : { availableModelIds }),
});

/** @param {CredentialStore} store */
async function copilotRuntime(store) {
  return ModelRuntime.create({ credentials: store, modelsPath: null, refreshOnCreate: false });
}

test('GitHub domain prompt is optional only for the exact Copilot text prompt', () => {
  const standard = prepareAuthPrompt('github-copilot', {
    type: 'text',
    message: GITHUB_ENTERPRISE_PROMPT,
    placeholder: 'company.ghe.com',
    signal: new AbortController().signal,
  });
  assert.equal(standard.optional, true);
  assert.equal('signal' in standard, false);
  assert.equal(
    prepareAuthPrompt('openai-codex', { type: 'text', message: GITHUB_ENTERPRISE_PROMPT }).optional,
    undefined,
  );
  assert.equal(
    prepareAuthPrompt('github-copilot', { type: 'manual_code', message: 'Enter code' }).optional,
    undefined,
  );
  assert.equal(
    prepareAuthPrompt(
      'github-copilot',
      /** @type {AuthPrompt} */ (
        /** @type {unknown} */ ({ type: 'secret', message: 'Enter secret', optional: true })
      ),
    ).optional,
    undefined,
  );
});

test('OAuth wrapper preserves blank github.com and Enterprise domain answers', async () => {
  for (const answer of ['', 'https://company.ghe.com']) {
    let observed;
    const runtime = {
      /** @param {string} provider @param {string} type @param {import('@earendil-works/pi-ai').AuthInteraction} interaction @param {import('@earendil-works/pi-ai').LoginOptions} options */
      async login(provider, type, interaction, options) {
        assert.equal(provider, 'github-copilot');
        assert.equal(type, 'oauth');
        assert.ok(options.getDeviceId);
        assert.equal(options.getDeviceId(), 'device-1');
        observed = await interaction.prompt({
          type: 'text',
          message: GITHUB_ENTERPRISE_PROMPT,
          placeholder: 'company.ghe.com',
        });
        return credential([]);
      },
    };
    const result = await loginOAuth(
      /** @type {ModelRuntimeType} */ (/** @type {unknown} */ (runtime)),
      'github-copilot',
      new AbortController().signal,
      async (prompt) => {
        assert.equal(prompt.optional, true);
        return answer;
      },
      () => {},
      () => 'device-1',
    );
    assert.equal(observed, answer);
    assert.equal(result.type, 'oauth');
  }
});

test('Pi SDK 1.0.0 exposes OpenRouter OAuth and the wrapper persists its credential', async () => {
  const store = new MemoryCredentials();
  const sdkRuntime = await ModelRuntime.create({
    credentials: store,
    modelsPath: null,
    refreshOnCreate: false,
  });
  assert.equal(typeof sdkRuntime.getProvider('openrouter')?.auth.oauth?.login, 'function');
  const issued = credential(undefined);
  const runtime = {
    /** @param {string} provider @param {string} type @param {import('@earendil-works/pi-ai').AuthInteraction} interaction */
    async login(provider, type, interaction) {
      assert.equal(provider, 'openrouter');
      assert.equal(type, 'oauth');
      interaction.notify({
        type: 'auth_url',
        url: 'https://openrouter.ai/auth?synthetic=1',
      });
      const redirect = await interaction.prompt({
        type: 'manual_code',
        message: 'Paste redirect URL',
      });
      assert.equal(redirect, 'http://127.0.0.1/callback?code=synthetic');
      await store.modify('openrouter', async () => issued);
      return issued;
    },
    /** @param {string} provider */
    async logout(provider) {
      await store.delete(provider);
    },
  };
  /** @type {import('@earendil-works/pi-ai').AuthEvent[]} */
  const events = [];
  await loginOAuth(
    /** @type {ModelRuntimeType} */ (/** @type {unknown} */ (runtime)),
    'openrouter',
    new AbortController().signal,
    async () => 'http://127.0.0.1/callback?code=synthetic',
    (event) => events.push(event),
    () => 'unused-device-id',
  );
  assert.equal(events[0].type, 'auth_url');
  assert.deepEqual(await store.read('openrouter'), issued);

  const restarted = await copilotRuntime(store);
  assert.ok((await restarted.getAvailable('openrouter')).length > 0);
  await logoutOAuth(
    /** @type {ModelRuntimeType} */ (/** @type {unknown} */ (runtime)),
    'openrouter',
  );
  assert.equal(await store.read('openrouter'), undefined);
});

test('OpenRouter model metadata separates free, paid, and unknown pricing', () => {
  /** @type {Omit<import('@earendil-works/pi-ai').Model<'openai-completions'>, 'cost'>} */
  const base = {
    id: 'synthetic/model:free',
    name: 'Synthetic Model',
    api: 'openai-completions',
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    reasoning: true,
    input: ['text', 'image'],
    contextWindow: 128000,
    maxTokens: 4096,
  };
  const freeModel = { ...base, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const free = publicModel(freeModel);
  const paidBase = { ...base, id: 'synthetic/model', name: 'Synthetic Paid Model' };
  const paidModel = { ...paidBase, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } };
  const paid = publicModel(paidModel);
  const unknown = publicModel({
    ...paidBase,
    cost: { input: Number.NaN, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
  const zeroWithoutFreeMarker = publicModel({
    ...paidBase,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
  assert.equal(free.pricing, 'free');
  assert.equal(paid.pricing, 'paid');
  assert.equal(unknown.pricing, 'unknown');
  assert.equal(zeroWithoutFreeMarker.pricing, 'unknown');
  assert.deepEqual(paid.capabilities, ['text', 'image', 'reasoning']);
  assert.match(paid.label, /Платно/);
  assert.equal(openRouterRequiresConfirmation(freeModel, undefined, undefined, undefined), false);
  assert.equal(
    openRouterRequiresConfirmation(
      { ...freeModel, id: 'openrouter/free' },
      undefined,
      undefined,
      undefined,
    ),
    false,
  );
  assert.equal(
    openRouterRequiresConfirmation(paidModel, undefined, 'price-token', undefined),
    true,
  );
  assert.equal(
    openRouterRequiresConfirmation(paidModel, undefined, 'price-token', 'wrong-token'),
    true,
  );
  assert.equal(
    openRouterRequiresConfirmation(paidModel, undefined, 'price-token', 'price-token'),
    false,
  );
});

test('OpenRouter account catalog uses official pricing and capability metadata', async () => {
  const payload = {
    data: [
      {
        id: 'synthetic/new-model:free',
        name: 'Synthetic New Model',
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['reasoning', 'response_format', 'tools'],
        architecture: { input_modalities: ['text', 'image', 'audio'] },
        context_length: 131072,
        top_provider: { max_completion_tokens: 8192 },
      },
    ],
  };
  const access = ['sk', '-or-v1-', 'synthetic-user-catalog-key'].join('');
  let requested = '';
  const models = await fetchOpenRouterUserModels(
    access,
    new AbortController().signal,
    async (input, init) => {
      requested = String(input);
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${access}`);
      return new Response(JSON.stringify(payload));
    },
  );
  assert.equal(requested, 'https://openrouter.ai/api/v1/models/user?limit=1000');
  assert.deepEqual(models.get('synthetic/new-model:free'), {
    id: 'synthetic/new-model:free',
    name: 'Synthetic New Model',
    supportedParameters: ['reasoning', 'response_format', 'tools'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricingStatus: 'free',
    input: ['text', 'image'],
    contextWindow: 131072,
    maxTokens: 8192,
    reasoning: true,
  });
  assert.throws(() => parseOpenRouterModels({ data: Array.from({ length: 5001 }) }));
});

test('account catalog adds new models, updates known ones, and drops removed IDs', () => {
  /** @type {import('@earendil-works/pi-ai').Model<'openai-completions'>[]} */
  const bundled = [
    {
      id: 'synthetic/known',
      name: 'Old Name',
      api: 'openai-completions',
      provider: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      reasoning: false,
      input: ['text'],
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 8192,
      maxTokens: 1024,
    },
    {
      id: 'synthetic/removed',
      name: 'Removed',
      api: 'openai-completions',
      provider: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      reasoning: false,
      input: ['text'],
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 8192,
      maxTokens: 1024,
    },
  ];
  const known = parseOpenRouterModels({
    data: [
      {
        id: 'synthetic/known',
        name: 'Renamed Model',
        pricing: { prompt: '0.000003', completion: '0.000006' },
        supported_parameters: ['response_format'],
        architecture: { input_modalities: ['text'] },
        context_length: 32768,
        top_provider: { max_completion_tokens: 4096 },
      },
      {
        id: 'synthetic/new',
        name: 'New Model',
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['reasoning'],
        architecture: { input_modalities: ['text'] },
        context_length: 65536,
        top_provider: { max_completion_tokens: 8192 },
      },
      {
        id: 'synthetic/incomplete',
        name: 'Incomplete Model',
        supported_parameters: [],
      },
    ],
  });
  const descriptors = openRouterModelDescriptors(bundled, known);
  assert.deepEqual(
    descriptors.map((model) => model.id),
    ['synthetic/known', 'synthetic/new'],
  );
  const updated = /** @type {{name: string, cost: unknown, contextWindow: number}} */ (
    /** @type {unknown} */ (descriptors[0])
  );
  assert.equal(updated.name, 'Renamed Model');
  assert.deepEqual(updated.cost, { input: 3, output: 6, cacheRead: 0, cacheWrite: 0 });
  assert.equal(updated.contextWindow, 32768);
  const added = /** @type {{api: string, compat: unknown}} */ (
    /** @type {unknown} */ (descriptors[1])
  );
  assert.equal(added.api, 'openai-completions');
  assert.deepEqual(added.compat, { thinkingFormat: 'openrouter' });
});

test('unknown official pricing remains fail-closed even for a :free model id', () => {
  /** @type {import('@earendil-works/pi-ai').Model<'openai-completions'>} */
  const model = {
    id: 'synthetic/uncertain:free',
    name: 'Synthetic Uncertain (free)',
    api: 'openai-completions',
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    reasoning: false,
    input: /** @type {('text' | 'image')[]} */ (['text']),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8192,
    maxTokens: 1024,
  };
  const metadata = {
    id: model.id,
    name: model.name,
    supportedParameters: [],
    cost: undefined,
    pricingStatus: /** @type {'unknown'} */ ('unknown'),
    input: /** @type {('text' | 'image')[]} */ (['text']),
    contextWindow: 8192,
    maxTokens: 1024,
    reasoning: false,
  };
  assert.equal(publicModel(model, metadata).pricing, 'unknown');
  assert.equal(openRouterRequiresConfirmation(model, metadata, 'token', undefined), true);
  const fixedCharge = parseOpenRouterModels({
    data: [
      {
        id: model.id,
        name: model.name,
        pricing: { prompt: '0', completion: '0', request: '0.001' },
      },
    ],
  }).get(model.id);
  assert.ok(fixedCharge);
  assert.equal(publicModel(model, fixedCharge).pricing, 'paid');
});

test('pricing confirmation identity changes with account, model, or cost', () => {
  /** @type {{id: string, pricing: 'paid', cost: {input: number, output: number, cacheRead: number, cacheWrite: number}}} */
  const model = {
    id: 'synthetic/paid',
    pricing: 'paid',
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  };
  const original = openRouterPricingFingerprint('account-a', model);
  assert.notEqual(openRouterPricingFingerprint('account-b', model), original);
  assert.notEqual(
    openRouterPricingFingerprint('account-a', { ...model, id: 'synthetic/other' }),
    original,
  );
  assert.notEqual(
    openRouterPricingFingerprint('account-a', {
      ...model,
      cost: { ...model.cost, output: 3 },
    }),
    original,
  );
});

test('OpenRouter only enables reasoning when the SDK marks it mandatory', () => {
  /** @type {import('@earendil-works/pi-ai').Model<'openai-completions'>} */
  const base = {
    id: 'synthetic/reasoning',
    name: 'Reasoning',
    api: 'openai-completions',
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8192,
    maxTokens: 1024,
  };
  /** @param {string[]} supportedParameters */
  const metadata = (supportedParameters) => ({
    id: base.id,
    name: base.name,
    supportedParameters,
    cost: base.cost,
    pricingStatus: /** @type {'free'} */ ('free'),
    input: base.input,
    contextWindow: base.contextWindow,
    maxTokens: base.maxTokens,
    reasoning: supportedParameters.includes('reasoning'),
  });
  assert.equal(openRouterThinkingLevel(base, metadata(['reasoning'])), 'off');
  assert.equal(openRouterThinkingLevel(base, metadata(['temperature'])), 'off');
  assert.equal(
    openRouterThinkingLevel({ ...base, thinkingLevelMap: { off: null, low: 'low' } }, metadata([])),
    'minimal',
  );
  assert.equal(
    publicModel({ ...base, thinkingLevelMap: { off: null, low: 'low' } }, metadata(['reasoning']))
      .reasoningMode,
    'required',
  );
  assert.equal(openRouterThinkingLevel({ ...base, reasoning: false }, metadata([])), 'off');
});

test('OpenRouter supported_parameters marks Inkling Small as lacking response_format', async () => {
  const payload = {
    data: [
      {
        id: 'thinkingmachines/inkling-small:free',
        supported_parameters: ['tools', 'tool_choice', 'temperature'],
      },
      {
        id: 'synthetic/structured',
        supported_parameters: ['tools', 'response_format'],
      },
    ],
  };
  const access = ['sk', '-or-v1-', 'synthetic-capability-key'].join('');
  let authorization = '';
  const capabilities = await fetchOpenRouterModelCapabilities(
    access,
    new AbortController().signal,
    async (_input, init) => {
      authorization = new Headers(init?.headers).get('authorization') || '';
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );
  assert.equal(authorization, `Bearer ${access}`);
  const base = {
    id: 'thinkingmachines/inkling-small:free',
    name: 'Thinking Machines: Inkling Small (free)',
    api: 'openai-completions',
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1048576,
    maxTokens: 262144,
  };
  const inkling = publicModel(
    /** @type {import('@earendil-works/pi-ai').Model<'openai-completions'>} */ (base),
    capabilities.get(base.id),
  );
  assert.equal(inkling.structuredOutput, 'unsupported');
  assert.ok(inkling.capabilities.includes('tool calling'));
  assert.equal(inkling.capabilities.includes('structured output'), false);

  const structured = publicModel(
    /** @type {import('@earendil-works/pi-ai').Model<'openai-completions'>} */ ({
      ...base,
      id: 'synthetic/structured',
    }),
    capabilities.get('synthetic/structured'),
  );
  assert.equal(structured.structuredOutput, 'supported');
  assert.ok(structured.capabilities.includes('structured output'));
  assert.throws(() => parseOpenRouterModelCapabilities({ data: 'invalid' }));
});

test('OpenRouter operational errors keep distinct actionable meanings', () => {
  assert.equal(
    classifyOpenRouterError(Object.assign(new Error('insufficient credits'), { status: 402 }))
      ?.code,
    'insufficient_balance',
  );
  assert.equal(
    classifyOpenRouterError(Object.assign(new Error('rate limit'), { status: 429 }))?.code,
    'rate_limited',
  );
  const limited = Object.assign(new Error('rate limit'), {
    status: 429,
    headers: new Headers({ 'retry-after': '17' }),
  });
  assert.equal(openRouterRetryAfter(limited), 17);
  assert.equal(classifyOpenRouterError(limited)?.retryAfterSeconds, 17);
  assert.match(classifyOpenRouterError(limited)?.message || '', /17 сек/);
  assert.equal(openRouterRetryAfter(new Error('HTTP 429 retry-after: 9')), 9);
  assert.equal(
    classifyOpenRouterError(new Error('HTTP 429 daily rate limit reached'))?.rateLimitScope,
    'daily',
  );
  assert.equal(
    classifyOpenRouterError(new Error('HTTP 429 per minute rate limit reached'))?.rateLimitScope,
    'minute',
  );
  assert.equal(
    classifyOpenRouterError(Object.assign(new Error('model not found'), { status: 404 }))?.code,
    'model_unavailable',
  );
  assert.equal(
    classifyOpenRouterError(new Error('404: model is no longer available on OpenRouter'))?.code,
    'model_unavailable',
  );
  assert.equal(
    classifyOpenRouterError(new Error('fetch failed: network timeout'))?.code,
    'network_error',
  );
  assert.equal(classifyOpenRouterError(new Error('Login cancelled'))?.code, 'cancelled');
  assert.equal(
    classifyOpenRouterError(Object.assign(new Error('Unauthorized'), { status: 401 }))?.code,
    'unauthorized',
  );
  assert.equal(
    classifyOpenRouterError(Object.assign(new Error('Forbidden'), { status: 403 }))?.code,
    'forbidden',
  );
  assert.equal(
    classifyOpenRouterError(
      Object.assign(new Error('Reasoning is mandatory and cannot be disabled.'), { status: 400 }),
    )?.code,
    'reasoning_required',
  );
  assert.equal(
    classifyOpenRouterError(new Error('400: Reasoning is mandatory and cannot be disabled.'))?.code,
    'reasoning_required',
  );
});

test('OpenRouter model rejection filters only that model and keeps the credential', async () => {
  const store = new MemoryCredentials({ openrouter: credential(undefined) });
  const runtime = await copilotRuntime(store);
  const catalog = runtime.getModels('openrouter');
  assert.ok(catalog.length > 1);
  const rejected = catalog[0].id;
  const status = await oauthProviderStatus({
    id: 'openrouter',
    name: 'OpenRouter',
    runtime,
    credentials: store,
    stored: true,
    rejectedModelIds: [rejected],
  });
  assert.equal(status.credentialStored, true);
  assert.equal(status.serviceStatus, 'model_rejected');
  assert.ok(status.models.length > 0);
  assert.equal(
    status.models.some((model) => model.id === rejected),
    false,
  );
  assert.ok(await store.read('openrouter'));
});

test('OAuth login cancellation and logout are propagated', async () => {
  const controller = new AbortController();
  controller.abort(new Error('synthetic cancellation'));
  const runtime = {
    /** @param {string} _provider @param {string} _type @param {import('@earendil-works/pi-ai').AuthInteraction} interaction */
    async login(_provider, _type, interaction) {
      interaction.signal?.throwIfAborted();
    },
    /** @param {string} provider */
    async logout(provider) {
      assert.equal(provider, 'github-copilot');
      this.loggedOut = true;
    },
    loggedOut: false,
  };
  await assert.rejects(
    loginOAuth(
      /** @type {ModelRuntimeType} */ (/** @type {unknown} */ (runtime)),
      'github-copilot',
      controller.signal,
      async () => '',
      () => {},
      () => 'device-1',
    ),
    /synthetic cancellation/,
  );
  await logoutOAuth(
    /** @type {ModelRuntimeType} */ (/** @type {unknown} */ (runtime)),
    'github-copilot',
  );
  assert.equal(runtime.loggedOut, true);
});

test('Pi SDK account model filtering distinguishes all availability states', async () => {
  const store = new MemoryCredentials();
  const runtime = await copilotRuntime(store);
  const catalog = runtime.getModels('github-copilot');
  assert.ok(catalog.length > 2);

  let status = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: false,
  });
  assert.equal(status.connected, false);
  assert.equal(status.modelsAvailability, 'not_authenticated');

  store.entries.set('github-copilot', credential(undefined));
  status = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
  });
  assert.equal(status.modelsAvailability, 'unknown');
  assert.equal(
    status.models.length,
    catalog.length,
    'SDK contract keeps the catalog when account availability is absent',
  );

  store.entries.set('github-copilot', credential([]));
  status = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
  });
  assert.equal(status.modelsAvailability, 'explicit_empty');
  assert.deepEqual(status.models, []);

  const allowed = catalog.slice(0, 2).map((model) => model.id);
  store.entries.set('github-copilot', credential(allowed));
  status = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
    verified: true,
  });
  assert.equal(status.modelsAvailability, 'explicit');
  assert.deepEqual(
    status.models.map((model) => model.id),
    allowed,
  );
  assert.equal(status.serviceStatus, 'available');
  assert.equal(status.serviceAvailable, true);
});

test('expired and rejected credentials have distinct connection states', async () => {
  const store = new MemoryCredentials({ 'github-copilot': credential([], Date.now() - 1) });
  const runtime = await copilotRuntime(store);
  const expired = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
  });
  assert.equal(expired.connected, true, 'an expired access token may still be refreshable');
  assert.equal(expired.credentialStored, true);
  assert.equal(expired.serviceStatus, 'refresh_required');
  assert.equal(expired.serviceAvailable, null);

  const rejected = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
    reauthRequired: true,
  });
  assert.equal(rejected.connected, false);
  assert.equal(rejected.serviceStatus, 'reauth_required');
  assert.equal(rejected.serviceAvailable, false);
  assert.deepEqual(rejected.models, []);
});

test('an unauthorized OpenRouter catalog keeps the credential but blocks model use', async () => {
  const store = new MemoryCredentials({ openrouter: credential(undefined) });
  const runtime = await copilotRuntime(store);
  const status = await oauthProviderStatus({
    id: 'openrouter',
    name: 'OpenRouter',
    runtime,
    credentials: store,
    stored: true,
    reauthRequired: true,
  });
  assert.equal(status.connected, false);
  assert.equal(status.credentialStored, true);
  assert.equal(status.serviceStatus, 'reauth_required');
  assert.equal(status.serviceAvailable, false);
  assert.deepEqual(status.models, []);
  assert.ok(await store.read('openrouter'));
});

test('Copilot model rejection preserves credentials and only filters rejected models', async () => {
  const store = new MemoryCredentials({
    'github-copilot': credential(['gpt-5.6-luna', 'claude-haiku-4.5']),
  });
  const runtime = await copilotRuntime(store);
  const status = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
    rejectedModelIds: ['gpt-5.6-luna'],
  });
  assert.equal(status.connected, true);
  assert.equal(status.credentialStored, true);
  assert.equal(status.serviceStatus, 'model_rejected');
  assert.equal(status.serviceAvailable, null);
  assert.deepEqual(
    status.models.map((model) => model.id),
    ['claude-haiku-4.5'],
  );
  assert.deepEqual(status.rejectedModelIds, ['gpt-5.6-luna']);
  assert.ok(
    await store.read('github-copilot'),
    'status reporting must not delete the OAuth credential',
  );

  const exhausted = await oauthProviderStatus({
    id: 'github-copilot',
    name: 'GitHub Copilot',
    runtime,
    credentials: store,
    stored: true,
    rejectedModelIds: ['gpt-5.6-luna', 'claude-haiku-4.5'],
  });
  assert.equal(exhausted.connected, true);
  assert.equal(exhausted.credentialStored, true);
  assert.equal(exhausted.serviceStatus, 'model_rejected');
  assert.deepEqual(exhausted.models, []);
  assert.ok(
    await store.read('github-copilot'),
    'exhausting the model list must not delete the OAuth credential',
  );
});

test('only an explicit Copilot 400 model_not_supported response is classified as a model rejection', () => {
  assert.equal(
    isCopilotModelRejectedError(new Error('400 Bad Request: {"code":"model_not_supported"}')),
    true,
  );
  assert.equal(
    isCopilotModelRejectedError(
      new Error('request failed', { cause: new Error('HTTP 400 model_not_supported') }),
    ),
    true,
  );
  assert.equal(
    isCopilotModelRejectedError(
      Object.assign(new Error('Request rejected'), { status: 400, code: 'model_not_supported' }),
    ),
    true,
  );
  assert.equal(isCopilotModelRejectedError(new Error('400 unsupported_api_for_model')), false);
  assert.equal(isCopilotModelRejectedError(new Error('401 model_not_supported')), false);
  assert.equal(isOAuthCredentialError(new Error('400 model_not_supported')), false);
  assert.match(copilotModelRejectedMessage(), /Free.*Student/);
  assert.match(copilotModelRejectedMessage(), /других тарифах/);
  assert.doesNotMatch(copilotModelRejectedMessage(), /ваш тариф/);
});

test('OAuth failures are recognized and sensitive tokens are redacted', () => {
  assert.equal(
    isOAuthCredentialError(
      new Error('OAuth refresh failed for github-copilot', { cause: new Error('invalid_grant') }),
    ),
    true,
  );
  assert.equal(isOAuthCredentialError(new Error('Provider returned 401 Unauthorized')), true);
  assert.equal(isOAuthCredentialError(new Error('Provider returned 403 Forbidden')), true);
  assert.equal(isOAuthCredentialError(new Error('Provider returned 429 rate limited')), false);
  assert.equal(isOAuthCredentialError(new Error('Network timeout')), false);
  const secrets = [
    ['gho', '_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '1234567890'].join(''),
    ['github', '_pat_', '11AA_', 'syntheticvalue1234567890', '1234567890'].join(''),
    'tid=synthetic;exp=999999;sku=free;proxy-ep=proxy.example.test',
    'eyJsyntheticHeader.syntheticPayload.syntheticSignature',
    ['sk', '-or-v1-', 'syntheticvalue1234567890', '1234567890'].join(''),
  ];
  const message = cleanError(
    new Error(
      `Bearer ${secrets[0]} access_token=${secrets[1]} token: '${secrets[2]}' jwt=${secrets[3]} openrouter_key=${secrets[4]}`,
    ),
  );
  for (const secret of secrets) assert.equal(message.includes(secret), false);
  assert.match(message, /\[redacted\]/);
});

test('Copilot ambient token variables are removed while unrelated values remain', () => {
  assert.equal(shouldRemoveCredentialEnvironment('COPILOT_GITHUB_TOKEN'), true);
  assert.equal(shouldRemoveCredentialEnvironment('OPENROUTER_API_KEY'), true);
  assert.equal(shouldRemoveCredentialEnvironment('OPENROUTER_ACCESS_TOKEN'), true);
  assert.equal(shouldRemoveCredentialEnvironment('COPILOT_FUTURE_TOKEN'), true);
  assert.equal(shouldRemoveCredentialEnvironment('OPENAI_API_KEY'), true);
  assert.equal(shouldRemoveCredentialEnvironment('OPENROUTER_API_KEY'), true);
  assert.equal(shouldRemoveCredentialEnvironment('PATH'), false);
});
