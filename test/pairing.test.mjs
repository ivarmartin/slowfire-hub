// Run with: node --test
// Pairing a TV and the Home Assistant bridge, through the hub's real handlers on throwaway ports,
// with a stand-in for Home Assistant.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../slowfire_hub/server/bridge.mjs';
import { createHub } from '../slowfire_hub/server/hub.mjs';
import { createPairing } from '../slowfire_hub/server/pairing.mjs';

const WEB = fileURLToPath(new URL('../slowfire_hub/web', import.meta.url));
const temps = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'slowfire-hub-pair-'));
  temps.push(dir);
  return dir;
};
const servers = [];
after(() => {
  servers.forEach((s) => s.close());
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

/** A stand-in for Home Assistant's API: a few entities, and a record of the presses. */
function homeAssistant() {
  const states = {
    'sun.sun': { entity_id: 'sun.sun', state: 'above_horizon', attributes: { elevation: 12, friendly_name: 'Sun' }, last_changed: '2026-12-05T08:00:00Z', context: { id: 'x' } },
    'input_number.campfire_fuel': { entity_id: 'input_number.campfire_fuel', state: '42.0', attributes: { min: 0, max: 100, friendly_name: 'Campfire fuel' }, last_changed: '2026-12-05T09:00:00Z' },
    'input_button.campfire_log': { entity_id: 'input_button.campfire_log', state: 'unknown', attributes: { friendly_name: 'Add a log' }, last_changed: '2026-12-05T09:00:00Z' },
    'light.kitchen': { entity_id: 'light.kitchen', state: 'on', attributes: {}, last_changed: '2026-12-05T09:00:00Z' },
  };
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method ?? 'GET', auth: options.headers?.Authorization, body: options.body });
    const path = new URL(url).pathname;
    if (path === '/core/api/states') return Response.json(Object.values(states));
    const one = /^\/core\/api\/states\/(.+)$/.exec(path);
    if (one) return states[decodeURIComponent(one[1])] ? Response.json(states[decodeURIComponent(one[1])]) : new Response('', { status: 404 });
    if (path === '/core/api/services/input_button/press') return Response.json([]);
    return new Response('', { status: 404 });
  };
  return { fetcher, calls, states };
}

/** A hub on two throwaway ports. */
async function hub({ ha = homeAssistant(), token = 'ha-token', clock } = {}) {
  const data = temp();
  const lines = [];
  const bridge = createBridge({ base: 'http://supervisor/core/api', token, fetcher: ha.fetcher, ...(clock ? { now: clock } : {}) });
  const h = createHub({ data, web: WEB, version: '0.5.0', bridge, log: (l) => lines.push(l) });
  const listen = (handler) =>
    new Promise((resolve) => {
      const s = createServer(handler).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`));
      servers.push(s);
    });
  const feed = await listen(h.feed);
  const planner = await listen(h.planner);
  const call = (base) => async (path, { method = 'GET', body, key, headers = {} } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: r.status, json, headers: r.headers };
  };
  return { tv: call(feed), admin: call(planner), data, lines, ha };
}

/** Pair a TV all the way; returns its key and device id. */
async function pair(h, device = 'Samsung TV') {
  const asked = await h.tv('/pair', { method: 'POST', body: { device, app: '0.25.0' } });
  assert.equal(asked.status, 200);
  const approved = await h.admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } });
  assert.equal(approved.status, 200);
  const got = await h.tv(`/pair/${asked.json.request}`);
  assert.equal(got.json.state, 'approved');
  return { key: got.json.key, id: got.json.device };
}

test('health says what this is', async () => {
  const h = await hub();
  const r = await h.tv('/health');
  assert.deepEqual(r.json, { hub: 'slowfire', ok: true, version: '0.5.0', api: 1, name: 'Home' });
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('the preflight lets a TV send its key', async () => {
  const h = await hub();
  for (const path of ['/ha/state/fuel', '/pair', '/plan.json']) {
    const r = await h.tv(path, { method: 'OPTIONS', headers: { Origin: 'file://', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
    assert.equal(r.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
  }
});

test('pairing: ask, the admin types the code, the key comes once; only its hash is kept', async () => {
  const h = await hub();
  const asked = await h.tv('/pair', { method: 'POST', body: { device: 'Samsung TV\u0007 in the living room, a long name indeed', app: '0.25.0' } });
  assert.match(asked.json.request, /^[A-Za-z0-9_-]{22}$/); // 128 bits
  assert.match(asked.json.code, /^\d{4}$/);
  assert.equal(asked.json.expires, 600);
  assert.deepEqual((await h.tv(`/pair/${asked.json.request}`)).json, { state: 'waiting' });

  // The planner lists it without its code.
  const list = (await h.admin('/api/tvs')).json;
  assert.equal(list.waiting.length, 1);
  assert.equal(list.waiting[0].device, 'Samsung TV in the living room, a long na');
  assert.ok(!JSON.stringify(list).includes(asked.json.code) || asked.json.code === '0000');
  assert.ok(!('code' in list.waiting[0]));

  const wrongCode = String((Number(asked.json.code) + 1) % 10_000).padStart(4, '0');
  assert.equal((await h.admin('/api/tvs/approve', { method: 'POST', body: { code: wrongCode } })).status, 400);
  const ok = await h.admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } });
  assert.equal(ok.status, 200);

  const got = await h.tv(`/pair/${asked.json.request}`);
  assert.equal(got.json.state, 'approved');
  assert.match(got.json.key, /^[A-Za-z0-9_-]{43}$/); // 256 bits
  assert.equal(got.json.device, ok.json.id);
  assert.equal((await h.tv(`/pair/${asked.json.request}`)).status, 404, 'handed out once');

  const saved = readFileSync(join(h.data, 'devices.json'), 'utf8');
  assert.ok(!saved.includes(got.json.key), 'the key is not stored');
  assert.match(saved, /"keyHash": "[0-9a-f]{64}"/);
  assert.ok(!h.lines.some((l) => l.includes(asked.json.code) || l.includes(asked.json.request)), 'neither code nor request in the log');

  // The key works; the TV's app version and "last seen" are noted.
  assert.equal((await h.tv('/plan.json?app=0.25.1', { key: got.json.key })).status, 200);
  const tv = (await h.admin('/api/tvs')).json.devices[0];
  assert.equal(tv.app, '0.25.1');
  assert.ok(tv.lastSeen);
});

test('pairing: denied', async () => {
  const h = await hub();
  const asked = await h.tv('/pair', { method: 'POST', body: { device: 'Somebody' } });
  assert.equal((await h.admin('/api/tvs/deny', { method: 'POST', body: { request: asked.json.request } })).status, 200);
  assert.deepEqual((await h.tv(`/pair/${asked.json.request}`)).json, { state: 'denied' });
  assert.equal((await h.admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } })).status, 400);
});

test('pairing: three may wait, a fourth gets 429', async () => {
  const h = await hub();
  const codes = new Set();
  for (let i = 0; i < 3; i++) {
    const r = await h.tv('/pair', { method: 'POST', body: { device: `TV ${i}` } });
    assert.equal(r.status, 200);
    codes.add(r.json.code);
  }
  assert.equal(codes.size, 3, 'codes are unique among the waiting');
  assert.equal((await h.tv('/pair', { method: 'POST', body: { device: 'TV 4' } })).status, 429);
});

test('pairing: a request expires after ten minutes, and its code no longer works', () => {
  let t = Date.parse('2026-12-05T10:00:00Z');
  const p = createPairing({ file: join(temp(), 'devices.json'), now: () => t });
  const asked = p.ask({ device: 'TV' });
  t += 599_000;
  assert.deepEqual(p.poll(asked.request), { state: 'waiting' });
  t += 2_000;
  assert.deepEqual(p.poll(asked.request), { state: 'expired' });
  assert.deepEqual(p.approve(asked.code), { wrong: true });
  assert.equal(p.waiting().length, 0);
  t += 601_000;
  assert.equal(p.poll(asked.request), null, 'forgotten later');
});

test('pairing: five wrong codes in ten minutes lock approving for a while', () => {
  let t = Date.parse('2026-12-05T10:00:00Z');
  const p = createPairing({ file: join(temp(), 'devices.json'), now: () => t });
  const asked = p.ask({ device: 'TV' });
  const wrong = String((Number(asked.code) + 1) % 10_000).padStart(4, '0');
  for (let i = 0; i < 5; i++) assert.deepEqual(p.approve(wrong), { wrong: true });
  assert.ok(p.approve(asked.code).locked > 0, 'even the right code waits');
  t += 9 * 60_000; // the request is still waiting…
  assert.ok(p.approve(asked.code).locked > 0);
  t += 61_000; // …and the first wrong code is ten minutes old: but the request has expired by now
  assert.deepEqual(p.approve(asked.code), { wrong: true });
});

test('a removed TV: its key gets 401 everywhere, at once', async () => {
  const h = await hub();
  const { key, id } = await pair(h);
  assert.equal((await h.tv('/story-files.json', { key })).status, 200);
  assert.equal((await h.admin(`/api/tvs/${id}`, { method: 'DELETE' })).status, 200);
  for (const path of ['/plan.json', '/story-files.json', '/stories.json', '/ha/state/fuel']) {
    const r = await h.tv(path, { key });
    assert.equal(r.status, 401, path);
    assert.equal(r.headers.get('www-authenticate'), 'Bearer');
  }
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 401);
  assert.equal((await h.tv('/plan.json', { key: 'made-up' })).status, 401, 'a made-up key too');
  assert.equal((await h.tv('/plan.json')).status, 200, 'no key: open while "Only paired TVs" is off');
});

test('"Only paired TVs": the calendar needs a key', async () => {
  const h = await hub();
  const { key } = await pair(h);
  assert.equal((await h.admin('/api/bridge', { method: 'PUT', body: { pairedOnly: true } })).status, 200);
  assert.equal((await h.tv('/plan.json')).status, 401);
  assert.equal((await h.tv('/story-files.json')).status, 401);
  assert.equal((await h.tv('/plan.json', { key })).status, 200);
  assert.equal((await h.tv('/health')).status, 200, 'health stays open');
});

test('the bridge: a picked role is read and pressed; nothing else is reachable', async () => {
  let t = 1_000_000;
  const h = await hub({ clock: () => t });
  const { key } = await pair(h);
  assert.equal((await h.tv('/ha/state/fuel')).status, 401, 'no key, no Home Assistant');
  assert.equal((await h.tv('/ha/state/fuel', { key })).status, 404, 'not picked yet');
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 404, 'not picked yet');

  // The planner: a wrong kind of entity is refused, the right one taken.
  const bad = await h.admin('/api/bridge', { method: 'PUT', body: { roles: { fuel: 'light.kitchen' } } });
  assert.equal(bad.status, 400);
  const picked = await h.admin('/api/bridge', { method: 'PUT', body: { roles: { fuel: 'input_number.campfire_fuel', log: 'input_button.campfire_log', sun: 'sun.sun' } } });
  assert.equal(picked.status, 200);
  assert.deepEqual((await h.admin('/api/ha/entities?role=fuel')).json, [{ entity: 'input_number.campfire_fuel', name: 'Campfire fuel', state: '42.0' }]);

  const fuel = await h.tv('/ha/state/fuel', { key });
  assert.deepEqual(fuel.json, { state: '42.0', attributes: { min: 0, max: 100, friendly_name: 'Campfire fuel' }, last_changed: '2026-12-05T09:00:00Z' });
  const reads = h.ha.calls.filter((c) => c.url.endsWith('/states/input_number.campfire_fuel')).length;
  await h.tv('/ha/state/fuel', { key });
  assert.equal(h.ha.calls.filter((c) => c.url.endsWith('/states/input_number.campfire_fuel')).length, reads, 'cached for a second');
  assert.ok(h.ha.calls.every((c) => c.auth === 'Bearer ha-token'));

  assert.equal((await h.tv('/ha/press/sun', { method: 'POST', key })).status, 404, 'only buttons are pressed');
  assert.equal((await h.tv('/ha/state/light', { key })).status, 404, 'no such role');
  assert.equal((await h.tv('/ha/state/fuel', { method: 'POST', key })).status, 405);

  // Pressing: once a second at most.
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 204);
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 429);
  t += 1_000;
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 204);
  const presses = h.ha.calls.filter((c) => c.method === 'POST');
  assert.equal(presses.length, 2);
  assert.deepEqual(JSON.parse(presses[0].body), { entity_id: 'input_button.campfire_log' });
  assert.ok(!h.lines.some((l) => l.includes('ha-token')), 'the token is never logged');

  // Home Assistant gone: 502.
  h.ha.states['sun.sun'] = undefined;
  assert.equal((await h.tv('/ha/state/sun', { key })).status, 502);
});

test('the planner only takes JSON for changes (a page elsewhere cannot post a form to it)', async () => {
  const h = await hub();
  const asked = await h.tv('/pair', { method: 'POST', body: { device: 'TV' } });
  const form = await h.admin('/api/tvs/approve', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 415);
  assert.equal((await h.tv(`/pair/${asked.json.request}`)).json.state, 'waiting');
});

test('the hub name: short, plain, in /health', async () => {
  const h = await hub();
  await h.admin('/api/bridge', { method: 'PUT', body: { name: 'Cabin\n by the lake, the one up north past the bridge' } });
  assert.equal((await h.tv('/health')).json.name, 'Cabin by the lake, the one up');
});
