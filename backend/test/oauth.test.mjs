import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  GITHUB_ENTERPRISE_PROMPT,
  cleanError,
  copilotModelRejectedMessage,
  isCopilotModelRejectedError,
  isOAuthCredentialError,
  loginOAuth,
  logoutOAuth,
  oauthProviderStatus,
  prepareAuthPrompt,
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
  assert.equal(exhausted.connected, false);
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
  assert.equal(isOAuthCredentialError(new Error('Network timeout')), false);
  const secrets = [
    ['gho', '_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '1234567890'].join(''),
    ['github', '_pat_', '11AA_', 'syntheticvalue1234567890', '1234567890'].join(''),
    'tid=synthetic;exp=999999;sku=free;proxy-ep=proxy.example.test',
    'eyJsyntheticHeader.syntheticPayload.syntheticSignature',
  ];
  const message = cleanError(
    new Error(
      `Bearer ${secrets[0]} access_token=${secrets[1]} token: '${secrets[2]}' jwt=${secrets[3]}`,
    ),
  );
  for (const secret of secrets) assert.equal(message.includes(secret), false);
  assert.match(message, /\[redacted\]/);
});

test('Copilot ambient token variables are removed while unrelated values remain', () => {
  assert.equal(shouldRemoveCredentialEnvironment('COPILOT_GITHUB_TOKEN'), true);
  assert.equal(shouldRemoveCredentialEnvironment('COPILOT_FUTURE_TOKEN'), true);
  assert.equal(shouldRemoveCredentialEnvironment('OPENAI_API_KEY'), true);
  assert.equal(shouldRemoveCredentialEnvironment('PATH'), false);
});
