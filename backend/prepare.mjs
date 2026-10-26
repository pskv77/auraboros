import { stripTypeScriptTypes } from 'node:module';
import { readdir, readFile, mkdir, writeFile, copyFile, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
// The official Codex package keeps its Windows runtime in an optional platform package.
await access(
  join(root, 'node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'),
);
const src = join(root, 'node_modules/@earendil-works/pi-claude-code');
const dst = join(root, 'vendor/pi-claude-code');
await mkdir(dst, { recursive: true });
for (const name of await readdir(join(src, 'src'))) {
  if (!name.endsWith('.ts')) continue;
  const text = await readFile(join(src, 'src', name), 'utf8');
  const js = stripTypeScriptTypes(text, { mode: 'transform' }).replace(
    /(from\s+["']|import\s*\(["'])(\.[^"']+)\.ts(["'])/g,
    '$1$2.mjs$3',
  );
  await writeFile(join(dst, name.replace(/\.ts$/, '.mjs')), js);
}
await copyFile(join(src, 'LICENSE'), join(dst, 'LICENSE'));
// Sidecars expose only the two adapter entrypoints consumed by authored code.
for (const name of ['provider.d.mts', 'claude-cli.d.mts']) {
  await copyFile(join(root, 'types', name), join(dst, name));
}
await mkdir(join(root, 'bin'), { recursive: true });
await copyFile(process.execPath, join(root, 'bin/node.exe'));
console.log('Prepared Pi Claude adapter and bundled Node runtime.');
