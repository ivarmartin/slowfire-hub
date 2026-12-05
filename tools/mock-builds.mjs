// A stand-in for builds.slowfire.tv, for trying the preview fetch on this machine.
//   node tools/mock-builds.mjs <web build folder> <version> [port]
// e.g. node tools/mock-builds.mjs ..\slowfire\dist-web 0.24.0
// It signs the build with a throwaway key made at start (kept only in a temporary folder, never
// in this repository), serves it as the contract lays out, and prints how to start the hub
// against it. Left out, as on the real server: birds/ and video/.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

const [from, version, port = '8780'] = process.argv.slice(2);
if (!from || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('Use: node tools/mock-builds.mjs <web build folder> <version x.y.z> [port]');
  process.exit(1);
}
const LEFT_OUT = ['birds', 'video'];
const files = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = relative(from, path).split(sep).join('/');
    if (LEFT_OUT.includes(rel.split('/')[0])) continue;
    if (statSync(path).isDirectory()) walk(path);
    else files[rel] = readFileSync(path);
  }
};
walk(from);
const list = {};
for (const path of Object.keys(files).sort()) {
  list[path] = { bytes: files[path].length, sha256: createHash('sha256').update(files[path]).digest('hex') };
}
const manifest = Buffer.from(
  JSON.stringify({ format: 1, app: 'slowfire', kind: 'web', version, built: new Date().toISOString(), entry: 'index.html', files: list }, null, 2) + '\n',
);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyDir = mkdtempSync(join(tmpdir(), 'slowfire-mock-key-'));
const keyFile = join(keyDir, 'builds.pub');
writeFileSync(keyFile, publicKey.export({ type: 'spki', format: 'pem' }));
const sig = sign(null, manifest, privateKey).toString('base64') + '\n';

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://mock').pathname);
  const base = `/app/web/${version}/`;
  let body;
  if (path === '/app/web/latest.json') body = JSON.stringify({ version });
  else if (path === base + 'manifest.json') body = manifest;
  else if (path === base + 'manifest.sig') body = sig;
  else if (path.startsWith(base)) body = files[path.slice(base.length)];
  console.log(`${body === undefined ? 404 : 200} ${path}`);
  response.writeHead(body === undefined ? 404 : 200, { 'Access-Control-Allow-Origin': '*' });
  response.end(body ?? 'Not found.');
}).listen(Number(port), () => {
  console.log(`Mock builds server: Slowfire ${version}, ${Object.keys(list).length} files, on http://localhost:${port}`);
  console.log('Start the hub against it (PowerShell):');
  console.log(`  $env:HUB_BUILDS = "http://localhost:${port}"; $env:HUB_BUILDS_KEY = "${keyFile}"; $env:HUB_DATA = "$PWD\\data"; node slowfire_hub/server/server.mjs`);
});
