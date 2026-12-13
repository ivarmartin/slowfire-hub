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
import { createHaEvents } from '../slowfire_hub/server/ha-events.mjs';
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
    'weather.forecast_home': { entity_id: 'weather.forecast_home', state: 'snowy', attributes: { temperature: -3, friendly_name: 'Forecast Home' }, last_changed: '2026-12-05T08:00:00Z', context: { id: 'x' } },
    'input_boolean.campfire_frost': { entity_id: 'input_boolean.campfire_frost', state: 'on', attributes: { friendly_name: 'Campfire frost' }, last_changed: '2026-12-05T09:00:00Z' },
    'event.white_button_action': { entity_id: 'event.white_button_action', state: '2026-12-05T09:00:00Z', attributes: { event_type: 'single_press', event_types: ['single_press', 'multi_press', 'long_press_end'], friendly_name: 'White button' }, last_changed: '2026-12-05T09:00:00Z' },
    'input_button.campfire_log': { entity_id: 'input_button.campfire_log', state: 'unknown', attributes: { friendly_name: 'Campfire log' }, last_changed: '2026-12-05T09:00:00Z' },
    'light.kitchen': { entity_id: 'light.kitchen', state: 'on', attributes: {}, last_changed: '2026-12-05T09:00:00Z' },
  };
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method ?? 'GET', auth: options.headers?.Authorization, body: options.body });
    const path = new URL(url).pathname;
    if (path === '/core/api/states') return Response.json(Object.values(states));
    const one = /^\/core\/api\/states\/(.+)$/.exec(path);
    if (one && mock.nonsense) return new Response(mock.nonsense);
    if (one) return states[decodeURIComponent(one[1])] ? Response.json(states[decodeURIComponent(one[1])]) : new Response('', { status: 404 });
    return new Response('', { status: 404 });
  };
  const mock = { fetcher, calls, states, nonsense: null };
  return mock;
}

/** A hub on two throwaway ports. */
async function hub({ ha = homeAssistant(), token = 'ha-token', clock = Date.now } = {}) {
  const data = temp();
  const lines = [];
  const bridge = createBridge({ base: 'http://supervisor/core/api', token, fetcher: ha.fetcher, now: clock });
  // Home Assistant's websocket, stood in for: the tests call `events.act` and `events.handle`.
  const events = {};
  const moments = [];
  const h = createHub({
    moment: (m) => moments.push(m),
    data,
    web: WEB,
    version: '0.5.0',
    bridge,
    now: clock,
    log: (l) => lines.push(l),
    listen: ({ buttons, act }) => {
      const e = createHaEvents({ url: 'ws://nowhere', token: undefined, buttons, act });
      Object.assign(events, { act, handle: e.handle });
      return e;
    },
  });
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
  return { tv: call(feed), admin: call(planner), data, lines, ha, events, hub: h, moments };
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
  assert.deepEqual(r.json, { hub: 'slowfire', ok: true, version: '0.5.0', api: 2, name: 'Home' });
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('the preflight lets a TV send its key', async () => {
  const h = await hub();
  for (const path of ['/ha/state/weather', '/fire', '/fire/log', '/pair', '/plan.json']) {
    const r = await h.tv(path, { method: 'OPTIONS', headers: { Origin: 'file://', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.headers.get('access-control-allow-headers'), 'Authorization, Content-Type, X-Slowfire-Build-Key');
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

  // The key works; the TV's app version and "last seen" are noted, on any ask with ?app=.
  assert.equal((await h.tv('/fire?app=0.44.0', { key: got.json.key })).status, 200);
  const tv = (await h.admin('/api/tvs')).json.devices[0];
  assert.equal(tv.app, '0.44.0');
  assert.ok(tv.lastSeen);
});

test('pairing: denied', async () => {
  const h = await hub();
  const asked = await h.tv('/pair', { method: 'POST', body: { device: 'Somebody' } });
  assert.equal((await h.admin('/api/tvs/deny', { method: 'POST', body: { request: asked.json.request } })).status, 200);
  assert.deepEqual((await h.tv(`/pair/${asked.json.request}`)).json, { state: 'denied' });
  assert.equal((await h.admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } })).status, 400);
});

test('pairing: three may wait (a fourth gets 429), one per address: asking again replaces', async () => {
  const p = createPairing({ file: join(temp(), 'devices.json') });
  const first = p.ask({ device: 'TV A' }, '192.168.1.10');
  const codes = new Set([first.code, p.ask({ device: 'TV B' }, '192.168.1.11').code, p.ask({ device: 'TV C' }, '192.168.1.12').code]);
  assert.equal(codes.size, 3, 'codes are unique among the waiting');
  assert.equal(p.ask({ device: 'TV D' }, '192.168.1.13'), null, 'a fourth: 429');
  const again = p.ask({ device: 'TV A' }, '192.168.1.10');
  assert.ok(again, 'the same device asking again is not shut out');
  assert.deepEqual(p.poll(first.request), { state: 'expired' }, 'its earlier request is replaced');
  assert.equal(p.waiting().length, 3);

  // Over HTTP: one device cannot take every place.
  const h = await hub();
  const one = await h.tv('/pair', { method: 'POST', body: { device: 'Spammer' } });
  const two = await h.tv('/pair', { method: 'POST', body: { device: 'Spammer' } });
  assert.equal(two.status, 200);
  assert.deepEqual((await h.tv(`/pair/${one.json.request}`)).json, { state: 'expired' });
  assert.equal((await h.admin('/api/tvs')).json.waiting.length, 1);
});

test('pairing: a clock set back counts as expired, not as forever', () => {
  let t = Date.parse('2026-12-05T10:00:00Z');
  const p = createPairing({ file: join(temp(), 'devices.json'), now: () => t });
  const asked = p.ask({ device: 'TV' });
  t -= 3_600_000;
  assert.deepEqual(p.poll(asked.request), { state: 'expired' });
  const again = p.ask({ device: 'TV' });
  const wrong = String((Number(again.code) + 1) % 10_000).padStart(4, '0');
  for (let i = 0; i < 5; i++) p.approve(wrong);
  t -= 60_000; // wrong codes "in the future" no longer lock approving
  assert.ok(!p.approve(again.code).locked);
});

test('the planner answers only Home Assistant\'s ingress (and this machine)', async () => {
  const h = createHub({ data: temp(), web: WEB, version: '0.5.0', bridge: createBridge({ base: 'http://x', token: undefined }), log: () => {} });
  const ask = (address) =>
    new Promise((resolve) => {
      const response = { headersSent: false, writeHead: (status) => resolve(status), end: () => {} };
      h.planner({ method: 'GET', url: '/api/tvs', headers: {}, socket: { remoteAddress: address } }, response);
    });
  assert.equal(await ask('172.30.32.2'), 200, 'ingress');
  assert.equal(await ask('::ffff:172.30.32.2'), 200);
  assert.equal(await ask('127.0.0.1'), 200, 'this machine');
  assert.equal(await ask('::1'), 200);
  assert.equal(await ask('172.30.33.5'), 403, 'another add-on');
  assert.equal(await ask('192.168.1.50'), 403, 'the home network');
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
  assert.equal((await h.tv('/fire', { key })).status, 200);
  assert.equal((await h.admin(`/api/tvs/${id}`, { method: 'DELETE' })).status, 200);
  for (const path of ['/plan.json', '/weather.json', '/ha/state/weather', '/fire']) {
    const r = await h.tv(path, { key });
    assert.equal(r.status, 401, path);
    assert.equal(r.headers.get('www-authenticate'), 'Bearer');
  }
  assert.equal((await h.tv('/fire/log', { method: 'POST', key })).status, 401);
  assert.equal((await h.tv('/plan.json', { key: 'made-up' })).status, 401, 'a made-up key too');
});

test('the calendar left the hub (0.9.0): a TV from before gets an empty one, with its key only', async () => {
  const h = await hub();
  const { key } = await pair(h);
  assert.equal((await h.tv('/plan.json')).status, 401);
  const old = await h.tv('/plan.json?app=0.43.0&stories=birthday', { key, headers: { 'X-Slowfire-Build-Key': 'anything' } });
  assert.equal(old.status, 200);
  assert.deepEqual(old.json, { bookings: [] });
  assert.equal((await h.admin('/api/tvs')).json.devices[0].app, '0.43.0', 'the old TV is still seen, with its version');
  for (const path of ['/stories.json', '/story-files.json']) assert.equal((await h.tv(path, { key })).status, 404, path);
  for (const path of ['/api/plan', '/stories.json', '/app/index.html']) assert.equal((await h.admin(path)).status, 404, path);
  assert.equal((await h.admin('/api/plan', { method: 'PUT', body: { bookings: [] } })).status, 405, 'nothing can be booked');
  assert.equal((await h.tv('/health')).status, 200, 'health stays open');
});

test('the bridge: a picked role is read; nothing else is reachable', async () => {
  let t = 1_000_000;
  const h = await hub({ clock: () => t });
  const { key } = await pair(h);
  assert.equal((await h.tv('/ha/state/weather')).status, 401, 'no key, no Home Assistant');
  assert.equal((await h.tv('/ha/state/weather', { key })).status, 404, 'not picked: the TV uses its own');

  // The planner: a wrong kind of entity is refused, the right one taken; gone roles are refused.
  assert.equal((await h.admin('/api/bridge', { method: 'PUT', body: { roles: { frost: 'light.kitchen' } } })).status, 400);
  assert.equal((await h.admin('/api/bridge', { method: 'PUT', body: { roles: { fuel: 'input_number.campfire_fuel' } } })).status, 400);
  const picked = await h.admin('/api/bridge', { method: 'PUT', body: { roles: { weather: 'weather.forecast_home', frost: 'input_boolean.campfire_frost' } } });
  assert.equal(picked.status, 200);
  assert.deepEqual((await h.admin('/api/ha/entities?role=frost')).json, [{ entity: 'input_boolean.campfire_frost', name: 'Campfire frost', state: 'on' }]);

  const weather = await h.tv('/ha/state/weather', { key });
  assert.deepEqual(weather.json, { state: 'snowy', attributes: { temperature: -3, friendly_name: 'Forecast Home' }, last_changed: '2026-12-05T08:00:00Z' });
  const reads = () => h.ha.calls.filter((c) => c.url.endsWith('/states/weather.forecast_home')).length;
  const before = reads();
  t += 9_000;
  await h.tv('/ha/state/weather', { key });
  assert.equal(reads(), before, 'cached for up to ten seconds');
  t += 2_000;
  await h.tv('/ha/state/weather', { key });
  assert.equal(reads(), before + 1);
  assert.ok(h.ha.calls.every((c) => c.auth === 'Bearer ha-token' && c.method === 'GET'), 'the token goes only to Home Assistant; it only reads');

  assert.equal((await h.tv('/ha/state/light', { key })).status, 404, 'no such role');
  const before404 = h.ha.calls.length;
  assert.equal((await h.tv('/ha/state/constructor', { key })).status, 404, 'not a role, though every object has one');
  assert.equal(h.ha.calls.length, before404, 'Home Assistant is not asked');
  assert.equal((await h.tv('/ha/state/weather', { method: 'POST', key })).status, 405);
  assert.equal((await h.tv('/ha/press/log', { method: 'POST', key })).status, 404, 'no pressing any more');
  assert.ok(!h.lines.some((l) => l.includes('ha-token')), 'the token is never logged');

  // Home Assistant gone, or answering nonsense: 502, never 500.
  h.ha.states['input_boolean.campfire_frost'] = undefined;
  assert.equal((await h.tv('/ha/state/frost', { key })).status, 502);
  h.ha.nonsense = 'null';
  t += 20_000;
  assert.equal((await h.tv('/ha/state/weather', { key })).status, 502, 'a null body');
  h.ha.nonsense = '<html>';
  assert.equal((await h.tv('/ha/state/weather', { key })).status, 502, 'not JSON');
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

test('lights: a TV’s fire poll may carry its glow, scene and colour; every happening is a moment', async () => {
  const h = await hub();
  const { key, id } = await pair(h);
  await h.tv('/fire?since=0&app=0.45.0', { key });
  assert.equal(h.hub.glow.of(id), null, 'a TV that sends no glow has none');
  await h.tv('/fire?since=0&app=0.45.0&glow=0.8&scene=aurora&rgb=FF8800', { key });
  assert.deepEqual(h.hub.glow.of(id), { glow: 0.8, scene: 'aurora', rgb: 'ff8800' }, 'the first report is taken as it is');
  await h.tv('/fire?glow=2&scene=Not%20a%20word&rgb=xyz', { key });
  assert.equal(h.hub.glow.of(id).scene, 'aurora', 'nonsense is ignored');
  // Unpaired: nothing is taken.
  await h.tv('/fire?glow=0.1', {});
  assert.equal(h.hub.glow.of('nobody'), null);

  // Moments: from a TV, and from Home Assistant (a button or an automation).
  await h.tv('/fire/log', { method: 'POST', key });
  h.events.act('surprise', 'automation', { name: 'x' });
  assert.deepEqual(h.moments.map((m) => [m.kind, m.from]), [['log', 'tv'], ['surprise', 'automation']]);
});

test('told: a TV says what it did with a message; each counts once, never with words', async () => {
  const h = await hub();
  const { key, id } = await pair(h);
  const { seq } = h.hub.fire.trigger('message', { text: 'Dinner is ready' }).happening;
  h.moments.length = 0;
  await h.tv(`/fire?since=0&told=${seq}.cannot-draw`, { key });
  assert.deepEqual(h.moments, [{ kind: 'told', from: 'tv', seq, result: 'cannot-draw', about: 'message', tv: 'Samsung TV' }]);
  assert.equal(h.hub.told.of(id).result, 'cannot-draw');
  // The poll's answer was lost, so the TV tells again: harmless.
  await h.tv(`/fire?since=0&told=${seq}.cannot-draw`, { key });
  assert.equal(h.moments.length, 1, 'a repeat counts once');
  // Not a message the hub holds, a word not agreed, or not paired: nothing.
  await h.tv(`/fire?told=999.asked,${seq}.shown`, { key });
  await h.tv(`/fire?told=${seq}.asked`, {});
  assert.equal(h.moments.length, 1);
  assert.ok(!JSON.stringify(h.moments).includes('Dinner'), 'no words');
  // A story ask, a second later: the story words, and its own sensor.
  await new Promise((r) => setTimeout(r, 1010));
  const story = h.hub.fire.trigger('story', { name: 'birthday', part: 'toast' }).happening.seq;
  await h.tv(`/fire?told=${story}.nobody-about`, { key });
  assert.deepEqual(h.moments.at(-1), { kind: 'told', from: 'tv', seq: story, result: 'nobody-about', about: 'story', tv: 'Samsung TV' });
  assert.equal(h.hub.told.of(id, 'story').result, 'nobody-about');
  assert.equal(h.hub.told.of(id).result, 'cannot-draw', 'the message sensor keeps its own');
});
