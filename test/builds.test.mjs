// Run with: node --test
// Fetching the preview's app: the checks on a build, against a throwaway key made here (the
// real one, builds.pub, only checks real builds).
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  cachedVersions,
  checkFile,
  createUpdater,
  download,
  isSafePath,
  isVersion,
  readManifest,
} from '../slowfire_hub/server/builds.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const sha = (b) => createHash('sha256').update(b).digest('hex');

/** A small build: its files, manifest bytes and signature. */
function build(version, files = { 'index.html': '<p>hi</p>', 'assets/app.js': 'go()' }, more = {}) {
  const bodies = Object.fromEntries(Object.entries(files).map(([p, t]) => [p, Buffer.from(t)]));
  const list = Object.fromEntries(
    Object.keys(bodies)
      .sort()
      .map((p) => [p, { bytes: bodies[p].length, sha256: sha(bodies[p]) }]),
  );
  const manifest = Buffer.from(
    JSON.stringify({ format: 1, app: 'slowfire', kind: 'web', version, built: '2026-12-06T10:00:00Z', entry: 'index.html', files: list, ...more }, null, 2),
  );
  return { bodies, manifest, sig: sign(null, manifest, more.key ?? privateKey).toString('base64') + '\n' };
}

/** A builds.slowfire.tv stand-in: a fetch that answers from builds held in memory. */
function server(builds, { latest, tamper = {} } = {}) {
  const asked = [];
  let running = 0;
  let most = 0;
  const fetcher = async (url) => {
    asked.push(url);
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    const path = new URL(url).pathname;
    let body;
    if (path === '/app/web/latest.json') body = JSON.stringify({ version: latest });
    const m = /^\/app\/web\/([^/]+)\/(.+)$/.exec(path);
    const b = m && builds[m[1]];
    if (b) {
      const name = decodeURIComponent(m[2]);
      body = name === 'manifest.json' ? b.manifest : name === 'manifest.sig' ? b.sig : b.bodies[name];
      if (tamper[name] !== undefined) body = tamper[name];
    }
    return body === undefined ? new Response('no', { status: 404 }) : new Response(body);
  };
  return { fetcher, asked, most: () => most };
}

const temps = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'slowfire-hub-test-'));
  temps.push(dir);
  return dir;
};
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test('versions and paths: strict', () => {
  assert.ok(isVersion('0.24.0'));
  for (const v of ['0.24', '0.24.0.1', 'v0.24.0', '0.24.0-beta', '../0.24.0', ' 0.24.0', null]) assert.ok(!isVersion(v), v);
  assert.ok(isSafePath('index.html'));
  assert.ok(isSafePath('assets/index-AbC_1.js'));
  for (const p of ['../x', 'a/../b', '/etc/passwd', 'a\\b', 'C:/x', '.manifest.json', 'a//b', 'a/', '', './a', 'a/..']) {
    assert.ok(!isSafePath(p), p);
  }
});

test('a good manifest is read', () => {
  const b = build('0.24.0');
  const m = readManifest(b.manifest, b.sig, publicKey, '0.24.0');
  assert.equal(m.entry, 'index.html');
  assert.deepEqual([...m.files.keys()], ['assets/app.js', 'index.html']);
  checkFile(m, 'index.html', b.bodies['index.html']);
});

test('a bad signature is refused: another key, or one changed byte', () => {
  const b = build('0.24.0', undefined, { key: other.privateKey });
  assert.throws(() => readManifest(b.manifest, b.sig, publicKey, '0.24.0'), /signature/);
  const good = build('0.24.0');
  const changed = Buffer.from(good.manifest.toString().replace('index.html', 'indey.html'));
  assert.throws(() => readManifest(changed, good.sig, publicKey, '0.24.0'), /signature/);
  assert.throws(() => readManifest(good.manifest, 'not a signature', publicKey, '0.24.0'), /signature/);
});

test('a signed manifest must still be right', () => {
  const wrongVersion = build('0.25.0');
  assert.throws(() => readManifest(wrongVersion.manifest, wrongVersion.sig, publicKey, '0.24.0'), /0\.25\.0/);
  const climbing = build('0.24.0', { 'index.html': 'x', '../outside.js': 'y' });
  assert.throws(() => readManifest(climbing.manifest, climbing.sig, publicKey, '0.24.0'), /path/);
  const huge = build('0.24.0', { 'index.html': 'x' });
  const m = JSON.parse(huge.manifest);
  m.files['index.html'].bytes = 60 * 1024 * 1024;
  const hb = Buffer.from(JSON.stringify(m));
  assert.throws(() => readManifest(hb, sign(null, hb, privateKey).toString('base64'), publicKey, '0.24.0'), /bigger/);
});

test('a bad hash is refused, and so is an unlisted file', () => {
  const b = build('0.24.0');
  const m = readManifest(b.manifest, b.sig, publicKey, '0.24.0');
  assert.throws(() => checkFile(m, 'index.html', Buffer.from('<p>hI</p>')), /sha256/);
  assert.throws(() => checkFile(m, 'index.html', Buffer.from('<p>hi</p>!')), /size/);
  assert.throws(() => checkFile(m, 'extra.js', Buffer.from('evil()')), /not in the manifest/);
});

test('download: a good build lands complete; only listed files are asked for', async () => {
  const dir = temp();
  const s = server({ '0.24.0': build('0.24.0') });
  await download({ base: 'https://b.test', version: '0.24.0', publicKey, dir, fetcher: s.fetcher });
  assert.equal(readFileSync(join(dir, '0.24.0', 'assets', 'app.js'), 'utf8'), 'go()');
  assert.ok(existsSync(join(dir, '0.24.0', '.manifest.json')));
  assert.deepEqual(await cachedVersions(dir), ['0.24.0']);
  assert.equal(s.asked.length, 4); // manifest, signature, two files
  assert.ok(s.asked.every((url) => url.startsWith('https://b.test/app/web/0.24.0/')));
});

test('download: a file that does not match leaves nothing behind', async () => {
  const dir = temp();
  const s = server({ '0.24.0': build('0.24.0') }, { tamper: { 'assets/app.js': 'gO()' } });
  await assert.rejects(download({ base: 'https://b.test', version: '0.24.0', publicKey, dir, fetcher: s.fetcher }), /sha256/);
  assert.deepEqual(readdirSync(dir), []);
});

test('download: a file bigger than listed is cut off', async () => {
  const dir = temp();
  const s = server({ '0.24.0': build('0.24.0') }, { tamper: { 'assets/app.js': 'go()'.repeat(1000) } });
  await assert.rejects(download({ base: 'https://b.test', version: '0.24.0', publicKey, dir, fetcher: s.fetcher }), /bigger/);
  assert.deepEqual(readdirSync(dir), []);
});

test('the updater: newest when no TV, then what the TV reports, keeping two', async () => {
  const dir = temp();
  const s = server({ '0.24.0': build('0.24.0'), '0.25.0': build('0.25.0'), '0.26.0': build('0.26.0') }, { latest: '0.26.0' });
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: () => {}, random: () => 0.5 });
  await u.start(undefined);
  await u.idle();
  assert.equal(u.current().version, '0.26.0');
  u.want('0.24.0');
  u.want('0.24.0');
  await u.idle();
  assert.equal(u.current().version, '0.24.0');
  u.want('0.25.0');
  await u.idle();
  assert.equal(u.current().version, '0.25.0');
  // Kept: the one in use, and the newest other.
  assert.deepEqual(await cachedVersions(dir), ['0.26.0', '0.25.0']);
  assert.equal(s.most(), 1, 'one request at a time');
  u.want('../../etc'); // not a version: ignored
  await u.idle();
  assert.equal(u.current().version, '0.25.0');
  u.stop();
});

test('the updater: a failure keeps what is cached and waits before trying again', async () => {
  const dir = temp();
  const good = server({ '0.23.0': build('0.23.0'), '0.24.0': build('0.24.0') }, { latest: '0.24.0' });
  const first = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: good.fetcher, log: () => {} });
  await first.start('0.23.0');
  await first.idle();
  first.want('0.24.0');
  await first.idle();
  first.stop();

  const lines = [];
  const down = async () => {
    throw new Error('offline');
  };
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: down, log: (l) => lines.push(l), random: () => 0.5 });
  await u.start('0.25.0');
  await u.idle();
  assert.equal(u.current().version, '0.24.0'); // what the cache had
  assert.match(lines.at(-1), /could not fetch Slowfire 0\.25\.0 \(offline\)\. Trying again in about 60 seconds; the preview keeps Slowfire 0\.24\.0/);
  u.want('0.23.0'); // a new version: at once, from the cache (nothing to fetch)
  await u.idle();
  assert.ok(lines.includes('the TV now runs Slowfire 0.23.0'));
  assert.match(lines.at(-1), /using Slowfire 0\.23\.0/);
  assert.equal(u.current().version, '0.23.0');
  u.stop();
});

test('the updater: a new version from the TV does not wait behind a retry of the old one', async () => {
  const dir = temp();
  const s = server({ '0.26.0': build('0.26.0'), '0.26.1': build('0.26.1') }, { latest: '0.26.1' });
  let broken = '0.26.0'; // builds.slowfire.tv fails for this one
  const fetcher = async (url) => {
    if (url.includes(`/${broken}/`)) throw new Error('offline');
    return s.fetcher(url);
  };
  const lines = [];
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher, log: (l) => lines.push(l), random: () => 0.5 });
  await u.start('0.26.0');
  await u.idle();
  assert.match(lines.at(-1), /could not fetch Slowfire 0\.26\.0 \(offline\)\. Trying again in about 60 seconds/);
  u.want('0.26.0'); // the same version again: it keeps its wait
  await u.idle();
  assert.match(lines.at(-1), /Trying again in about 60 seconds/);
  u.want('0.26.1'); // the TV updated: fetched now, the old wait forgotten
  await u.idle();
  assert.equal(u.current().version, '0.26.1');
  assert.deepEqual(lines.slice(-3), ['the TV now runs Slowfire 0.26.1', 'fetching Slowfire 0.26.1 from b.test', 'Slowfire 0.26.1 is ready (2 files, 0.0 MB)']);
  // And a failure of the new version starts its own wait from the shortest, not the old one's.
  broken = '0.26.2';
  u.want('0.26.2');
  await u.idle();
  assert.match(lines.at(-1), /could not fetch Slowfire 0\.26\.2 \(offline\)\. Trying again in about 60 seconds; the preview keeps Slowfire 0\.26\.1/);
  u.stop();
});

test('the updater: the TV moving on while a fetch runs is followed at once, even if that fetch fails', async () => {
  const dir = temp();
  const s = server({ '0.26.1': build('0.26.1') }, { latest: '0.26.1' });
  let u;
  const fetcher = async (url) => {
    if (url.includes('/0.26.0/')) {
      u.want('0.26.1'); // reported while 0.26.0 is being fetched
      throw new Error('offline');
    }
    return s.fetcher(url);
  };
  const lines = [];
  u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher, log: (l) => lines.push(l), random: () => 0.5 });
  await u.start('0.26.0');
  await u.idle();
  await u.idle();
  assert.equal(u.current().version, '0.26.1');
  assert.ok(!lines.some((l) => /Trying again/.test(l)), lines.join(' | '));
  u.stop();
});

test("the updater: the TV's version is not published and nothing is cached, so the newest meanwhile", async () => {
  const dir = temp();
  const builds = { '0.24.0': build('0.24.0') };
  const s = server(builds, { latest: '0.24.0' });
  const lines = [];
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: (l) => lines.push(l), random: () => 0 });
  await u.start('0.24.1');
  await u.idle();
  assert.equal(u.current().version, '0.24.0');
  assert.ok(lines.some((l) => /0\.24\.1 \(the TV's\) is not on b\.test; fetching the newest, 0\.24\.0, meanwhile/.test(l)));
  assert.match(lines.at(-1), /Trying again in about 30 seconds; the preview keeps Slowfire 0\.24\.0/);
  u.stop();
});

test('the updater: no fallback for anything but "not there", nor when a preview is cached', async () => {
  const dir = temp();
  const s = server({ '0.24.0': build('0.24.0') }, { latest: '0.24.0', tamper: { 'manifest.sig': 'junk' } });
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: () => {}, random: () => 0 });
  await u.start('0.24.0'); // there, but the signature is bad: no preview, and no other build tried
  await u.idle();
  assert.equal(u.current(), null);
  assert.ok(!s.asked.some((url) => url.endsWith('latest.json')));
  u.stop();
});

// ---- the locked builds site (contract-builds 2): a version is served only to its key ----

const KEY_A = 'A'.repeat(43);
const KEY_B = 'B'.repeat(43);

/** The stand-in above, locked: every path under a version wants that version's key. */
function locked(builds, keys, options) {
  const inner = server(builds, options);
  const sent = []; // [url, Authorization or undefined]
  const fetcher = async (url, init = {}) => {
    const auth = init.headers?.Authorization;
    sent.push([url, auth]);
    const version = /^\/app\/web\/(\d+\.\d+\.\d+)\//.exec(new URL(url).pathname)?.[1];
    if (version && auth !== `Bearer ${keys[version]}`) return new Response('no', { status: 403 });
    return inner.fetcher(url);
  };
  return { fetcher, sent, asked: inner.asked };
}

test('download: the key goes along on the manifest, the signature and every file, and nowhere else', async () => {
  const dir = temp();
  const s = locked({ '0.41.0': build('0.41.0') }, { '0.41.0': KEY_A });
  await download({ base: 'https://b.test', version: '0.41.0', publicKey, dir, fetcher: s.fetcher, key: KEY_A });
  assert.equal(s.sent.length, 4);
  assert.ok(s.sent.every(([, auth]) => auth === `Bearer ${KEY_A}`));
  assert.ok(existsSync(join(dir, '0.41.0', 'index.html')));
  // Without the key, or with something that is not a key: refused, and nothing is left behind.
  for (const key of [undefined, 'short', KEY_B]) {
    await assert.rejects(
      download({ base: 'https://b.test', version: '0.41.0', publicKey, dir: temp(), fetcher: s.fetcher, key }),
      (error) => error.status === 403 && !error.message.includes(KEY_B),
    );
  }
});

test('the updater: a locked version waits for the TV’s key, then is fetched at once', async () => {
  const dir = temp();
  const s = locked({ '0.41.0': build('0.41.0') }, { '0.41.0': KEY_A }, { latest: '0.41.0' });
  const lines = [];
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: (l) => lines.push(l), random: () => 0.5 });
  await u.start('0.41.0'); // after a restart: the version is known, the key is not
  await u.idle();
  assert.equal(u.current(), null);
  assert.ok(lines.some((l) => l.includes('wants a key for it, and no TV has given one yet')));
  assert.ok(!s.sent.some(([url]) => url.endsWith('latest.json')), 'a refusal is not "not there": no fallback');
  u.want('0.41.0'); // the same version without a key: it keeps its wait
  await u.idle();
  assert.equal(u.current(), null);
  u.want('0.41.0', KEY_A); // the TV's next read brings the key: no waiting
  await u.idle();
  assert.equal(u.current().version, '0.41.0');
  const before = s.sent.length;
  u.want('0.41.0', KEY_A); // the same key again: nothing to do
  await u.idle();
  assert.equal(s.sent.length, before);
  // latest.json is never sent a key; no line of the log holds one.
  assert.ok(s.sent.filter(([url]) => url.endsWith('latest.json')).every(([, auth]) => auth === undefined));
  assert.ok(!lines.some((l) => l.includes(KEY_A)));
  u.stop();
});

test('the updater: a refused key keeps the cached preview; a key opens only its own version', async () => {
  const dir = temp();
  const s = locked({ '0.41.0': build('0.41.0'), '0.42.0': build('0.42.0') }, { '0.41.0': KEY_A, '0.42.0': KEY_B });
  const lines = [];
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: (l) => lines.push(l), random: () => 0.5 });
  await u.start('0.41.0');
  u.want('0.41.0', KEY_A);
  await u.idle();
  assert.equal(u.current().version, '0.41.0');
  u.want('0.42.0', KEY_A); // the TV updated but sends a key the site refuses
  await u.idle();
  assert.equal(u.current().version, '0.41.0', 'the cached preview stays');
  assert.ok(lines.some((l) => l.includes('refused the key the TV gave for it') && l.includes('keeps Slowfire 0.41.0')));
  // The old version's key is never sent for the new version's files once the right one is known.
  u.want('0.42.0', KEY_B);
  await u.idle();
  assert.equal(u.current().version, '0.42.0');
  assert.ok(s.sent.filter(([url]) => url.includes('/0.42.0/')).slice(-4).every(([, auth]) => auth === `Bearer ${KEY_B}`));
  assert.ok(!lines.some((l) => l.includes(KEY_A) || l.includes(KEY_B)));
  u.stop();
});

test('the updater: a key that arrives while a fetch runs is used as soon as that fetch ends', async () => {
  const dir = temp();
  const s = locked({ '0.41.0': build('0.41.0') }, { '0.41.0': KEY_A });
  let u;
  let given = false;
  const fetcher = async (url, init) => {
    if (!given && url.endsWith('/0.41.0/manifest.json')) {
      given = true;
      u.want('0.41.0', KEY_A); // the TV's read comes in while the keyless try is on its way
    }
    return s.fetcher(url, init);
  };
  u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher, log: () => {}, random: () => 0.5 });
  await u.start('0.41.0');
  await u.idle();
  assert.equal(u.current().version, '0.41.0');
  u.stop();
});

test('the updater: an open builds site still works without any key', async () => {
  const dir = temp();
  const s = server({ '0.39.3': build('0.39.3') }, { latest: '0.39.3' });
  const u = createUpdater({ base: 'https://b.test', dir, publicKey, fetcher: s.fetcher, log: () => {}, random: () => 0.5 });
  await u.start('0.39.3');
  u.want('0.39.3', 'not a key at all');
  await u.idle();
  assert.equal(u.current().version, '0.39.3');
  u.stop();
});
