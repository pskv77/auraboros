import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Worker } from 'node:worker_threads';

const denied = new BlockList();
const deniedV6 = new BlockList();
for (const [address, prefix] of /** @type {[string, number][]} */ ([
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
]))
  denied.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of /** @type {[string, number][]} */ ([
  ['::', 96],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['3fff::', 20],
]))
  deniedV6.addSubnet(address, prefix, 'ipv6');

/** @param {string} address */
export function isPublicAddress(address) {
  const family = isIP(address);
  return (
    !!family &&
    !(family === 4 ? denied.check(address, 'ipv4') : deniedV6.check(address, 'ipv6')) &&
    (family === 4 || /^[23]/.test(address))
  );
}

/** @param {string} input */
export function publicUrl(input) {
  const url = new URL(input);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.port && !['80', '443'].includes(url.port)) ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    (!hostname.includes('.') && !isIP(hostname)) ||
    (isIP(hostname) && !isPublicAddress(hostname))
  )
    throw new Error('Разрешены только публичные веб-адреса.');
  url.hash = '';
  return url;
}

/**
 * DNS results are validated and pinned to the socket, including after redirects.
 * @param {string} input
 * @param {AbortSignal} signal
 * @param {{lookup: typeof lookup, httpRequest: typeof httpRequest, httpsRequest: typeof httpsRequest}} [transport]
 * @returns {Promise<{url: string, title: string, text: string}>}
 */
export async function readPublicPage(
  input,
  signal,
  transport = { lookup, httpRequest, httpsRequest },
) {
  let url = publicUrl(input);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  for (let redirect = 0; redirect <= 4; redirect++) {
    bounded.throwIfAborted();
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    // DNS has no cancellation API; race it without allowing a late connection.
    const addresses = await Promise.race([
      transport.lookup(hostname, { all: true }),
      new Promise((_, reject) => {
        bounded.addEventListener('abort', () => reject(new Error('Чтение остановлено.')), {
          once: true,
        });
      }),
    ]);
    bounded.throwIfAborted();
    const resolved = /** @type {import('node:dns').LookupAddress[]} */ (addresses);
    if (!resolved.length || resolved.some((a) => !isPublicAddress(a.address)))
      throw new Error('Источник ссылается на непубличный адрес.');
    const address = resolved[0];
    const response = await new Promise(
      (
        /** @type {(value: {status: number, location?: string, type: string, body: string}) => void} */ resolve,
        reject,
      ) => {
        const req = (url.protocol === 'https:' ? transport.httpsRequest : transport.httpRequest)(
          url,
          {
            signal: bounded,
            family: address.family,
            headers: {
              'User-Agent': 'Auraboros/0.0.1 (source verification)',
              Accept: 'text/html,text/plain',
              'Accept-Encoding': 'identity',
            },
            lookup: (_name, _options, callback) => callback(null, address.address, address.family),
          },
          (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400) {
              res.resume();
              resolve({ status, location: res.headers.location, type: '', body: '' });
              return;
            }
            const type = String(res.headers['content-type'] || '')
              .split(';')[0]
              .toLowerCase();
            if (
              status !== 200 ||
              !['text/html', 'text/plain', 'application/xhtml+xml'].includes(type) ||
              (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
            ) {
              res.destroy();
              reject(new Error('Страница недоступна или её формат не поддерживается.'));
              return;
            }
            /** @type {Buffer[]} */
            const chunks = [];
            let size = 0;
            res.on('data', (chunk) => {
              size += chunk.length;
              if (size > 1_500_000) {
                res.destroy(new Error('Страница превышает лимит размера.'));
              } else chunks.push(chunk);
            });
            res.once('error', reject);
            res.once('end', () =>
              resolve({ status, type, body: Buffer.concat(chunks).toString('utf8') }),
            );
          },
        );
        req.once('error', reject);
        req.end();
      },
    );
    if (response.location) {
      url = publicUrl(new URL(response.location, url).href);
      continue;
    }
    if (response.status !== 200) throw new Error('Слишком много перенаправлений.');
    if (response.type === 'text/plain')
      return { url: url.href, title: hostname, text: response.body };
    bounded.throwIfAborted();
    const worker = new Worker(new URL('./web-extract.mjs', import.meta.url), {
      workerData: { body: response.body, url: url.href },
      resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 },
    });
    const stop = () => {
      void worker.terminate();
    };
    bounded.addEventListener('abort', stop, { once: true });
    try {
      return await new Promise((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', () => reject(new Error('Не удалось извлечь текст страницы.')));
        worker.once('exit', () => reject(new Error('Чтение страницы остановлено.')));
        if (bounded.aborted) stop();
      });
    } finally {
      bounded.removeEventListener('abort', stop);
      await worker.terminate();
    }
  }
  throw new Error('Слишком много перенаправлений.');
}
