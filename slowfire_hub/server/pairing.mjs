// Pairing a TV with the hub (the "hub pairing" contract, version 1).
//
// A TV asks to pair (POST /pair on the open feed port) and shows a 4-digit code. An admin types
// that code in the planner (behind Home Assistant's login), which approves the TV: it gets its
// own key, once, the next time it asks (GET /pair/<request>). From then on it sends the key with
// every request. Only a sha256 of each key is kept (devices.json), compared in constant time;
// removing a TV in the planner makes its key stop working at once.
//
// Waiting requests live in memory only (a restart forgets them; the TV simply asks again). At most
// three wait at a time, each for ten minutes, and one per address: a device that asks again
// replaces its own earlier request (so one device cannot take every place).
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const WAITING_MAX = 3;
export const EXPIRES = 600; // seconds a request waits for the admin
export const WRONG_MAX = 5; // wrong codes typed in the planner per ten minutes, so none can be guessed
const KEPT = 600_000; // ms an answered or expired request can still be asked about

const hash = (key) => createHash('sha256').update(key).digest();
const plain = (text, max) =>
  String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .slice(0, max)
    .trim();
const isVersion = (v) => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

/** A short id for a paired TV (shown nowhere secret; it names the TV in the planner's calls). */
const deviceId = () => randomBytes(9).toString('base64url');

export function createPairing({ file, now = Date.now, log = () => {} }) {
  /** @type {{ id: string, name: string, keyHash: string, created: string, lastSeen: string | null, app: string | null }[]} */
  let devices = [];
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(saved)) devices = saved.filter((d) => d && typeof d.keyHash === 'string' && /^[0-9a-f]{64}$/.test(d.keyHash));
  } catch {
    // None yet.
  }
  const save = () => {
    writeFileSync(file + '.new', JSON.stringify(devices, null, 2) + '\n');
    renameSync(file + '.new', file);
  };

  /** request id -> { id, code, device, app, created, state, key?, deviceId?, answered? } */
  const requests = new Map();
  // (A clock set back makes a time look negative: that counts as expired, never as forever.)
  const tidy = () => {
    const t = now();
    for (const [id, r] of requests) {
      if (r.state === 'waiting' && (t - r.created > EXPIRES * 1000 || t < r.created)) {
        r.state = 'expired';
        r.answered = Math.min(r.created + EXPIRES * 1000, t);
        delete r.code;
      }
      if (r.state !== 'waiting' && (t - r.answered > KEPT || t < r.answered)) requests.delete(id);
    }
  };
  const waiting = () => [...requests.values()].filter((r) => r.state === 'waiting');
  let wrong = []; // when wrong codes were typed

  return {
    /**
     * A TV asks (from `address`). Returns the answer for it, or null when three are waiting
     * already (429). An earlier request from the same address is replaced: it expires.
     */
    ask({ device, app } = {}, address = '') {
      tidy();
      for (const r of waiting()) {
        if (r.address === address) {
          Object.assign(r, { state: 'expired', answered: now() });
          delete r.code;
        }
      }
      if (waiting().length >= WAITING_MAX) return null;
      const taken = new Set(waiting().map((r) => r.code));
      let code;
      do code = String(randomInt(0, 10_000)).padStart(4, '0');
      while (taken.has(code));
      const id = randomBytes(16).toString('base64url');
      const name = plain(device, 40) || 'A TV';
      requests.set(id, { id, code, device: name, app: isVersion(app) ? app : null, created: now(), state: 'waiting', address });
      log(`a TV asked to pair (${name}); approve it in the planner with the code on its screen`);
      return { request: id, code, expires: EXPIRES };
    },

    /** The TV asks how it went. null: no such request (404). The key is handed out once. */
    poll(id) {
      tidy();
      const r = requests.get(id);
      if (!r) return null;
      if (r.state !== 'approved') return { state: r.state };
      requests.delete(id);
      return { state: 'approved', key: r.key, device: r.deviceId };
    },

    /**
     * The admin typed a code. Returns { device } for the new TV, { wrong: true } if no TV is showing
     * that code, or { locked: seconds } after too many wrong codes.
     */
    approve(code) {
      tidy();
      const t0 = now();
      wrong = wrong.filter((at) => t0 - at >= 0 && t0 - at < EXPIRES * 1000);
      if (wrong.length >= WRONG_MAX) return { locked: Math.ceil((wrong[0] + EXPIRES * 1000 - t0) / 1000) };
      const typed = String(code ?? '').trim();
      const r = waiting().find((w) => w.code === typed);
      if (!r) {
        wrong.push(t0);
        log('a wrong pairing code was typed in the planner');
        return { wrong: true };
      }
      const key = randomBytes(32).toString('base64url');
      const t = new Date(now()).toISOString();
      const added = { id: deviceId(), name: r.device, keyHash: hash(key).toString('hex'), created: t, lastSeen: null, app: r.app };
      devices.push(added);
      save();
      Object.assign(r, { state: 'approved', key, deviceId: added.id, answered: now() });
      delete r.code;
      log(`paired: ${added.name}`);
      return { device: view(added) };
    },

    /** The admin said no. */
    deny(id) {
      tidy();
      const r = requests.get(id);
      if (!r || r.state !== 'waiting') return false;
      Object.assign(r, { state: 'denied', answered: now() });
      delete r.code;
      log(`pairing denied: ${r.device}`);
      return true;
    },

    /** For the planner: waiting requests, without their codes (the admin reads the code off the TV). */
    waiting() {
      tidy();
      return waiting().map((r) => ({ request: r.id, device: r.device, app: r.app, asked: new Date(r.created).toISOString() }));
    },
    devices: () => devices.map(view),
    rename(id, name) {
      const d = devices.find((x) => x.id === id);
      const clean = plain(name, 40);
      if (!d || !clean) return null;
      d.name = clean;
      save();
      return view(d);
    },
    remove(id) {
      const before = devices.length;
      const gone = devices.find((x) => x.id === id);
      devices = devices.filter((x) => x.id !== id);
      if (devices.length === before) return false;
      save();
      log(`removed: ${gone.name} (its key no longer works)`);
      return true;
    },

    /**
     * The TV with this key, or null. Every saved hash is compared, in constant time, so the answer
     * takes as long whether a key is close or not.
     */
    check(key) {
      if (typeof key !== 'string' || !key || key.length > 200) return null;
      const wanted = hash(key);
      let found = null;
      for (const d of devices) {
        if (timingSafeEqual(wanted, Buffer.from(d.keyHash, 'hex')) && !found) found = d;
      }
      return found;
    },
    /** A keyed request: note when the TV was last seen (saved at most once a minute) and its app. */
    seen(device, app) {
      const t = now();
      const changed = (isVersion(app) && app !== device.app) || !device.lastSeen || t - Date.parse(device.lastSeen) > 60_000;
      if (isVersion(app)) device.app = app;
      device.lastSeen = new Date(t).toISOString();
      if (changed) save();
    },
  };
}

const view = ({ id, name, created, lastSeen, app }) => ({ id, name, created, lastSeen, app });
