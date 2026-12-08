// The app for the planner's preview, fetched from builds.slowfire.tv. No packages: Node's own
// fetch and crypto do it all.
//
// How builds are laid out there (the "builds contract", version 1):
//   /app/web/latest.json              { "version": "0.24.0" }, the newest web build
//   /app/web/<version>/manifest.json  every file of that build, with its size and sha256
//   /app/web/<version>/manifest.sig   an Ed25519 signature of manifest.json's exact bytes (base64)
//   /app/web/<version>/<file>         the files themselves
//
// The hub trusts nothing it downloads until it has checked it: the signature first (against the
// public key in builds.pub, next to this file), then every file's size and sha256. Only files
// the manifest lists are fetched or served. A build goes to <data>/app/<version>/ through a
// temporary folder that is renamed when the build is complete, so a half-fetched build is never
// served. The newest two are kept.
//
// The version to fetch is the one the TV reports (it reaches the hub on the open feed port, so
// it is checked strictly), else the newest. If the TV's version is not published (a development
// build) and nothing is cached, the newest is fetched meanwhile: a preview beats none. One fetch at a time; after a failure the next try
// of that version waits, longer each time and never the same length (nothing in Slowfire runs on a
// fixed beat). A new version from the TV does not wait: it is worked on at once.
import { createHash, verify } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const BASE = 'https://builds.slowfire.tv';
export const LIMITS = {
  manifestBytes: 1024 * 1024, // a manifest is a few kilobytes
  sigBytes: 1024,
  latestBytes: 4096,
  files: 1000, // a web build is a few dozen
  totalBytes: 50 * 1024 * 1024, // a web build is a few megabytes
};
const TIMEOUT = 60_000; // per request

/** x.y.z, nothing else (the TV's report arrives on the open feed port). */
export const isVersion = (v) => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);
/** Newest first. */
export const byVersion = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
};

/**
 * A path in a build: relative, with `/` between plain names. No `..`, no `.`, nothing hidden
 * (names starting with a dot are kept for the hub's own files), no backslashes, nothing absolute.
 */
export function isSafePath(path) {
  return (
    typeof path === 'string' &&
    path.length > 0 &&
    path.length <= 200 &&
    path.split('/').every((name) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name) && !name.includes('..'))
  );
}

const fail = (why) => {
  throw new Error(why);
};

/**
 * Check a manifest: its signature first, then that it is what the contract says. Returns
 * { version, entry, files: Map(path -> { bytes, sha256 }), total }, or throws in plain words.
 */
export function readManifest(manifestBytes, sigText, publicKey, version) {
  if (manifestBytes.length > LIMITS.manifestBytes) fail('the manifest is too big');
  const sig = Buffer.from(String(sigText).trim(), 'base64');
  if (sig.length !== 64 || !verify(null, manifestBytes, publicKey, sig)) {
    fail('the signature does not match (not signed with the Slowfire key)');
  }
  let m;
  try {
    m = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    fail('the manifest is not JSON');
  }
  if (m?.format !== 1 || m.app !== 'slowfire' || m.kind !== 'web') fail('the manifest is not a Slowfire web build');
  if (m.version !== version) fail(`the manifest is for ${m.version}, not ${version}`);
  if (!m.files || typeof m.files !== 'object' || Array.isArray(m.files)) fail('the manifest lists no files');
  const files = new Map();
  let total = 0;
  for (const [path, info] of Object.entries(m.files)) {
    if (files.size >= LIMITS.files) fail('the manifest lists too many files');
    if (!isSafePath(path)) fail(`the manifest lists a path the hub will not write: ${JSON.stringify(path).slice(0, 80)}`);
    const bytes = info?.bytes;
    if (!Number.isSafeInteger(bytes) || bytes < 0) fail(`no size for ${path}`);
    if (typeof info.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(info.sha256)) fail(`no sha256 for ${path}`);
    total += bytes;
    if (total > LIMITS.totalBytes) fail('the build is bigger than the hub accepts');
    files.set(path, { bytes, sha256: info.sha256 });
  }
  if (!files.has(m.entry)) fail('the manifest has no entry page');
  return { version, entry: m.entry, files, total };
}

/** Is this one of the manifest's files, exactly as listed? Throws if not. */
export function checkFile(manifest, path, buffer) {
  const info = manifest.files.get(path);
  if (!info) fail(`${path} is not in the manifest`);
  if (buffer.length !== info.bytes) fail(`${path} has the wrong size`);
  if (createHash('sha256').update(buffer).digest('hex') !== info.sha256) fail(`${path} does not match its sha256`);
}

/** A build key as the TV sends it: 43 characters of base64url (contract-builds 2, §Keys). */
export const isBuildKey = (key) => typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key);

/**
 * GET a URL into a Buffer, refusing redirects, slow answers and anything over `max` bytes.
 * With a build key, it goes along as Authorization: Bearer. The key is never put in an error
 * or a log line: those name the address and the status only.
 */
async function get(fetcher, url, max, key) {
  const response = await fetcher(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT),
    ...(key ? { headers: { Authorization: `Bearer ${key}` } } : {}),
  });
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    const error = new Error(`${url} answered ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > max) {
      await response.body.cancel().catch(() => {});
      fail(`${url} is bigger than expected`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const versionUrl = (base, version) => `${base}/app/web/${version}/`;
const fileUrl = (base, version, path) => versionUrl(base, version) + path.split('/').map(encodeURIComponent).join('/');

/** The newest version on the server. */
export async function fetchLatest({ base = BASE, fetcher = fetch } = {}) {
  const body = await get(fetcher, `${base}/app/web/latest.json`, LIMITS.latestBytes);
  let version;
  try {
    version = JSON.parse(body.toString('utf8'))?.version;
  } catch {
    // (below)
  }
  if (!isVersion(version)) fail('latest.json names no version');
  return version;
}

/**
 * Fetch one version into <dir>/<version>/, checked, through a temporary folder. Returns the
 * manifest. Leaves nothing behind on failure.
 */
export async function download({ base = BASE, version, publicKey, dir, fetcher = fetch, key }) {
  if (!isVersion(version)) fail('that is not a version');
  if (!isBuildKey(key)) key = undefined;
  const manifestBytes = await get(fetcher, versionUrl(base, version) + 'manifest.json', LIMITS.manifestBytes, key);
  const sig = await get(fetcher, versionUrl(base, version) + 'manifest.sig', LIMITS.sigBytes, key);
  const manifest = readManifest(manifestBytes, sig.toString('utf8'), publicKey, version);
  const temp = join(dir, `.incoming-${version}`);
  await rm(temp, { recursive: true, force: true });
  await mkdir(temp, { recursive: true });
  try {
    for (const [path, info] of manifest.files) {
      const body = await get(fetcher, fileUrl(base, version, path), info.bytes, key);
      checkFile(manifest, path, body);
      await mkdir(dirname(join(temp, path)), { recursive: true });
      await writeFile(join(temp, path), body);
    }
    // The manifest and signature go last: a folder with them is a complete build.
    await writeFile(join(temp, '.manifest.sig'), sig);
    await writeFile(join(temp, '.manifest.json'), manifestBytes);
    await rm(join(dir, version), { recursive: true, force: true });
    await rename(temp, join(dir, version));
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
  return manifest;
}

/** The complete builds in <dir>, newest first. */
export async function cachedVersions(dir) {
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const complete = [];
  for (const name of names.filter(isVersion)) {
    try {
      await readFile(join(dir, name, '.manifest.json'));
      complete.push(name);
    } catch {
      // Not complete.
    }
  }
  return complete.sort(byVersion);
}

/** A cached build's manifest, its signature checked again. */
export async function readCached(dir, version, publicKey) {
  const bytes = await readFile(join(dir, version, '.manifest.json'));
  const sig = await readFile(join(dir, version, '.manifest.sig'), 'utf8');
  return readManifest(bytes, sig, publicKey, version);
}

/** Remove every build in <dir> but those in `keep`, and any half-fetched one. */
export async function prune(dir, keep) {
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!keep.includes(name)) await rm(join(dir, name), { recursive: true, force: true });
  }
}

const say = (text) => console.log(`${new Date().toISOString()} preview: ${text}`);
const roughly = (ms) =>
  ms < 90_000 ? `${Math.round(ms / 1000)} seconds` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 3_600_000)} hours`;

/**
 * Keeps the preview's app fetched. `want(version)` when the TV reports one; `current()` is what
 * to serve: { version, dir, manifest } or null.
 */
export function createUpdater({ base = BASE, dir, publicKey, fetcher = fetch, log = say, random = Math.random }) {
  let current = null;
  let target = null; // what the TV reported; null: the newest
  let busy = false;
  let timer = null;
  let failures = 0;
  // The build key of the version the TV runs, as the TV gave it (contract-hub-pairing: the
  // X-Slowfire-Build-Key header). In memory only: never written to the data folder, never
  // logged, sent nowhere but to the builds site. After a restart the TV's next read brings it.
  let key = null; // { version, key }
  let hurry = false; // want() was called while a fetch ran
  const keyOf = (version) => (key && key.version === version ? key.key : undefined);
  const host = new URL(base).host;

  const use = async (version) => {
    current = { version, dir: join(dir, version), manifest: await readCached(dir, version, publicKey) };
  };
  const later = (ms, why) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      run();
    }, ms);
    timer.unref?.();
    if (why) log(why);
  };

  async function run() {
    if (busy || timer) return; // one at a time; a waiting retry is not hurried
    busy = true;
    const asked = target;
    let version = asked;
    try {
      version ??= await fetchLatest({ base, fetcher });
      if (current?.version !== version) {
        if ((await cachedVersions(dir)).includes(version)) {
          await use(version);
          log(`using Slowfire ${version}, fetched before`);
        } else {
          log(`fetching Slowfire ${version} from ${host}`);
          const manifest = await download({ base, version, publicKey, dir, fetcher, key: keyOf(version) });
          await use(version);
          log(`Slowfire ${version} is ready (${manifest.files.size} files, ${(manifest.total / 1048576).toFixed(1)} MB)`);
        }
        const others = (await cachedVersions(dir)).filter((v) => v !== version);
        await prune(dir, [version, ...others.slice(0, 1)]);
      }
      failures = 0;
      // With no TV to follow, look for a newer build about once a day.
      if (asked === null && target === null) later((20 + 8 * random()) * 3_600_000);
    } catch (error) {
      if (target !== asked) {
        // The TV moved on meanwhile: its new version is tried at once, not after a wait.
        log(`could not fetch ${version ? `Slowfire ${version}` : 'the newest version'} (${error.message}); the TV now wants ${target}`);
        return;
      }
      // The TV's version is not there, and there is no preview at all: fetch the newest meanwhile.
      if (asked !== null && !current && error.status === 404) {
        try {
          const latest = await fetchLatest({ base, fetcher });
          if ((await cachedVersions(dir)).includes(latest)) await use(latest);
          else {
            log(`Slowfire ${asked} (the TV's) is not on ${host}; fetching the newest, ${latest}, meanwhile`);
            const manifest = await download({ base, version: latest, publicKey, dir, fetcher, key: keyOf(latest) });
            await use(latest);
            log(`Slowfire ${latest} is ready (${manifest.files.size} files, ${(manifest.total / 1048576).toFixed(1)} MB)`);
          }
          await prune(dir, [latest]);
        } catch (also) {
          log(`the newest could not be fetched either (${also.message})`);
        }
        if (target !== asked) return; // (the TV moved on while the newest was fetched)
      }
      failures++;
      const wait = Math.min(6 * 3_600_000, 60_000 * 2 ** (failures - 1)) * (0.5 + random());
      const keeping = current ? `the preview keeps Slowfire ${current.version}` : 'no preview until then';
      // 403: the builds site is locked and wants this version's key, which only the TV has.
      const why =
        error.status === 403
          ? keyOf(version)
            ? `${host} refused the key the TV gave for it`
            : `${host} wants a key for it, and no TV has given one yet`
          : error.message;
      log(`could not fetch ${version ? `Slowfire ${version}` : 'the newest version'} (${why}). Trying again in about ${roughly(wait)}; ${keeping}.`);
      later(wait);
    } finally {
      busy = false;
      if (hurry) {
        // The TV reported another version, or gave its key, while this ran: no waiting.
        hurry = false;
        failures = 0;
        clearTimeout(timer);
        timer = null;
        run();
      } else if (target !== asked && !timer) run(); // the TV reported something else meanwhile
    }
  }

  return {
    /** Start: serve what is cached, then fetch in the background. */
    async start(reported) {
      if (isVersion(reported)) target = reported;
      try {
        const versions = await cachedVersions(dir);
        const pick = versions.includes(target) ? target : versions[0];
        if (pick) await use(pick);
      } catch (error) {
        log(`the cached app could not be read (${error.message}); fetching again`);
        current = null;
      }
      run();
    },
    /**
     * The TV reported its app version. A new one is worked on at once (from the cache if it is
     * there, else fetched), with any wait from earlier failures forgotten: only retrying the
     * same version backs off. With the version's build key (the TV sends it along), a version
     * that was refused for want of a key is tried again at once.
     */
    want(version, givenKey) {
      if (!isVersion(version)) return;
      // The TV's key for its own version (optional). A new one is worth a try at once.
      let newKey = false;
      if (isBuildKey(givenKey) && keyOf(version) !== givenKey) {
        key = { version, key: givenKey };
        newKey = true;
      }
      if (version === target) {
        if (!newKey || current?.version === version) return;
        log(`the TV gave the key for Slowfire ${version}`);
      } else {
        target = version;
        log(`the TV now runs Slowfire ${version}`);
      }
      failures = 0;
      clearTimeout(timer);
      timer = null;
      if (busy) hurry = true; // (a fetch is running: this follows as soon as it ends)
      else run();
    },
    current: () => current,
    /** For tests: wait until nothing is running. */
    idle: async () => {
      while (busy) await new Promise((resolve) => setTimeout(resolve, 5));
    },
    stop: () => clearTimeout(timer),
  };
}
