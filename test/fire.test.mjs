// Run with: node --test
// The shared fire: the contract's test vectors (the app's src/fuel.ts must agree), keeping it,
// the endpoints, and Home Assistant's buttons and events.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../slowfire_hub/server/bridge.mjs';
import { createFire, showName } from '../slowfire_hub/server/fire.mjs';
import { createHaEvents, pressOf } from '../slowfire_hub/server/ha-events.mjs';
import { createHub } from '../slowfire_hub/server/hub.mjs';

const WEB = fileURLToPath(new URL('../slowfire_hub/web', import.meta.url));
const temps = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'slowfire-hub-fire-'));
  temps.push(dir);
  return dir;
};
const servers = [];
after(() => {
  servers.forEach((s) => s.close());
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});
const T0 = Date.parse('2026-12-05T12:00:00Z');
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} is not ${expected}`);

/** A fire on a clock the test moves. */
function fireAt(fuel = 1) {
  const file = join(temp(), 'fire.json');
  writeFileSync(file, JSON.stringify({ fuel, at: T0, lastLog: null, seq: 0 }));
  const clock = { t: T0 };
  const fire = createFire({ file, now: () => clock.t, seed: () => 12345 });
  return { fire, clock, file };
}

// ---- The contract's test vectors ----

test('vector 1: it burns down evenly, full to embers in 5400 s, and stops at 0', () => {
  const { fire, clock } = fireAt(1);
  clock.t = T0 + 2700_000;
  near(fire.view().fuel, 0.5, 'at 2700 s');
  clock.t = T0 + 6000_000;
  near(fire.view().fuel, 0, 'at 6000 s');
});

test('vector 2: a log adds 0.17; none within 3 s of the last one thrown', () => {
  const { fire, clock } = fireAt(0.5);
  assert.equal(fire.act('log').result, 'thrown');
  near(fire.view().fuel, 0.67, 'after the log');
  clock.t = T0 + 2000;
  assert.equal(fire.act('log').result, 'too-soon');
  near(fire.view().fuel, 0.67 - 2 / 5400, '2 s later');
  clock.t = T0 + 3000;
  assert.equal(fire.act('log').result, 'thrown');
  near(fire.view().fuel, 0.67 - 3 / 5400 + 0.17, '3 s later');
});

test('vector 3: above 0.85 a log is taken but adds nothing, and the wait does not start again', () => {
  const { fire, clock } = fireAt(0.9);
  assert.equal(fire.act('log').result, 'full');
  near(fire.view().fuel, 0.9, 'unchanged');
  clock.t = T0 + 1000;
  assert.equal(fire.act('log').result, 'full', 'full again, not too-soon');
});

test('vector 4: water puts it out; a log after that is thrown', () => {
  const { fire, clock } = fireAt(0.5);
  fire.act('water');
  near(fire.view().fuel, 0, 'after water');
  clock.t = T0 + 1000; // no log thrown before: no wait
  assert.equal(fire.act('log').result, 'thrown');
  near(fire.view().fuel, 0.17, 'one log on embers');
});

test('a log never takes it above 1, and a surprise leaves the fuel alone', () => {
  const { fire } = fireAt(0.85);
  assert.equal(fire.act('log').result, 'thrown');
  near(fire.view().fuel, 1, 'capped');
  const s = fire.act('surprise');
  assert.equal(s.seed, 12345);
  near(fire.view().fuel, 1, 'after a surprise');
});

// ---- Keeping it ----

test('kept in fire.json: a restart carries on, and the time between counts', () => {
  const { fire, clock, file } = fireAt(0.5);
  fire.act('log');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['at', 'fuel', 'last', 'lastLog', 'seq']);
  assert.equal(saved.seq, 1);
  clock.t = T0 + 540_000; // nine minutes with the hub off
  const again = createFire({ file, now: () => clock.t });
  near(again.view().fuel, 0.67 - 0.1, 'burnt on meanwhile');
  assert.equal(again.view().seq, 1);
  // The last happening, for Home Assistant's sensor, outlives the restart (the TVs' list does not).
  assert.deepEqual(again.last(), { kind: 'log', at: T0, from: 'tv', result: 'thrown' });
  assert.deepEqual(again.view(0).happened, []);
});

test('a first start is a full fire; a clock set back counts as no time passed', () => {
  const clock = { t: T0 };
  const fire = createFire({ file: join(temp(), 'fire.json'), now: () => clock.t });
  near(fire.view().fuel, 1, 'first start');
  clock.t = T0 + 540_000;
  const fuel = fire.view().fuel;
  clock.t = T0 - 3600_000; // an hour back
  near(fire.view().fuel, fuel, 'no time passed');
  clock.t = T0 - 3600_000 + 54_000;
  near(fire.view().fuel, fuel - 0.01, 'and burns on from there');
});

test('what happened: after `since` only, the last 20, for ten minutes', () => {
  const { fire, clock } = fireAt(0.5);
  assert.deepEqual(fire.view().happened, [], 'without since: none');
  fire.act('water', { from: 'button' });
  fire.act('show', { name: 'Plane over the lake', from: 'automation' });
  const v = fire.view(1);
  assert.deepEqual(v.happened.map(({ seq, kind, name, from }) => ({ seq, kind, name, from })), [{ seq: 2, kind: 'show', name: 'plane', from: 'automation' }]);
  for (let i = 0; i < 25; i++) fire.act('surprise');
  assert.equal(fire.view(0).happened.length, 20);
  assert.equal(fire.view(0).happened.at(-1).seq, 27);
  clock.t += 600_001;
  assert.deepEqual(fire.view(0).happened, [], 'forgotten after ten minutes');
  assert.equal(showName('  42 jumping fox'), 'jumping');
  assert.equal(showName('123'), null);
  assert.equal(showName('abcdefghijklmnopqrstuvwxyz'), 'abcdefghijklmnopqrst');
});

// ---- Home Assistant's buttons ----

test('which state changes are presses', () => {
  const at = (state, attributes = {}) => ({ state, attributes });
  const button = { entity: 'input_button.campfire_log', action: 'log' };
  assert.equal(pressOf(button, at('2026-12-05T09:00:00Z'), at('2026-12-05T09:01:00Z')), 'log');
  assert.equal(pressOf(button, at('unknown'), at('2026-12-05T09:01:00Z')), 'log', 'the first press ever');
  assert.equal(pressOf(button, at('unavailable'), at('2026-12-05T09:01:00Z')), null, 'Home Assistant starting');
  assert.equal(pressOf(button, at('2026-12-05T09:00:00Z'), at('unavailable')), null);
  assert.equal(pressOf(button, at('2026-12-05T09:00:00Z'), at('2026-12-05T09:00:00Z')), null, 'only attributes changed');
  assert.equal(pressOf(button, null, at('2026-12-05T09:01:00Z')), null, 'just added');

  const remote = { entity: 'event.white_button_action', actions: { single_press: 'log', multi_press: 'surprise', long_press_end: 'water' } };
  assert.equal(pressOf(remote, at('t1'), at('t2', { event_type: 'multi_press' })), 'surprise');
  assert.equal(pressOf(remote, at('t1'), at('t2', { event_type: 'long_press' })), null, 'not mapped');

  const sensor = { entity: 'binary_sensor.door', action: 'surprise' };
  assert.equal(pressOf(sensor, at('off'), at('on')), 'surprise');
  assert.equal(pressOf(sensor, at('on'), at('off')), null);
  assert.equal(pressOf(sensor, at('unavailable'), at('on')), null);
  assert.equal(pressOf(sensor, at('unknown'), at('on')), null);
});

/** A hub with a stand-in for Home Assistant's websocket. */
async function hub() {
  const clock = { t: T0 };
  const data = temp();
  const events = {};
  const h = createHub({
    data,
    web: WEB,
    version: '0.5.0',
    bridge: createBridge({ base: 'http://nowhere', token: undefined }),
    now: () => clock.t,
    log: () => {},
    listen: ({ buttons, act }) => {
      const e = createHaEvents({ url: 'ws://nowhere', token: undefined, buttons, act });
      events.handle = e.handle;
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
  const call = (base) => async (path, { method = 'GET', body, key } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined; // (a plain-text answer)
    }
    return { status: r.status, json };
  };
  const tv = call(feed);
  const admin = call(planner);
  const asked = await tv('/pair', { method: 'POST', body: { device: 'TV' } });
  await admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } });
  const key = (await tv(`/pair/${asked.json.request}`)).json.key;
  return { tv, admin, key, clock, events };
}

test('the fire over the feed: read, log, surprise, water, show; only with a key', async () => {
  const h = await hub();
  assert.equal((await h.tv('/fire')).status, 401);
  assert.equal((await h.tv('/fire/log', { method: 'POST' })).status, 401);
  const first = await h.tv('/fire', { key: h.key });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { fuel: 1, at: T0, seq: 0, happened: [] });

  assert.deepEqual((await h.tv('/fire/log', { method: 'POST', key: h.key })).json, { seq: 1, kind: 'log', result: 'full' });
  const surprise = (await h.tv('/fire/surprise', { method: 'POST', key: h.key })).json;
  assert.equal(surprise.kind, 'surprise');
  assert.ok(Number.isInteger(surprise.seed) && surprise.seed >= 0 && surprise.seed < 2 ** 32);
  assert.deepEqual((await h.tv('/fire/water', { method: 'POST', key: h.key })).json, { seq: 3, kind: 'water' });
  assert.deepEqual((await h.tv('/fire/show', { method: 'POST', key: h.key, body: { name: 'Plane!' } })).json, { seq: 4, kind: 'show', name: 'plane' });
  assert.equal((await h.tv('/fire/show', { method: 'POST', key: h.key, body: { name: '42' } })).status, 400);
  assert.equal((await h.tv('/fire/dance', { method: 'POST', key: h.key })).status, 404);
  assert.equal((await h.tv('/fire', { method: 'POST', key: h.key })).status, 404);

  const now = (await h.tv('/fire?since=2', { key: h.key })).json;
  assert.equal(now.fuel, 0);
  assert.deepEqual(
    now.happened.map(({ seq, kind, from }) => ({ seq, kind, from })),
    [
      { seq: 3, kind: 'water', from: 'tv' },
      { seq: 4, kind: 'show', from: 'tv' },
    ],
  );
});

test('more than five posts a second from one TV get 429', async () => {
  const h = await hub();
  const answers = [];
  for (let i = 0; i < 7; i++) answers.push((await h.tv('/fire/surprise', { method: 'POST', key: h.key })).status);
  assert.deepEqual(answers, [200, 200, 200, 200, 200, 429, 429]);
  h.clock.t += 1000;
  assert.equal((await h.tv('/fire/surprise', { method: 'POST', key: h.key })).status, 200);
});

test('buttons picked in the planner, and slowfire_show, act on the fire', async () => {
  const h = await hub();
  // Picking: what each kind of entity may do.
  const bad = await h.admin('/api/bridge', { method: 'PUT', body: { buttons: [{ entity: 'light.kitchen', action: 'log' }] } });
  assert.equal(bad.status, 400);
  assert.equal((await h.admin('/api/bridge', { method: 'PUT', body: { buttons: [{ entity: 'input_button.campfire_log', action: 'dance' }] } })).status, 400);
  const picked = await h.admin('/api/bridge', {
    method: 'PUT',
    body: {
      buttons: [
        { entity: 'event.white_button_action', actions: { single_press: 'log', multi_press: 'surprise', long_press_end: 'water', long_press: 'nothing' } },
        { entity: 'input_button.campfire_log', action: 'log' },
      ],
    },
  });
  assert.equal(picked.status, 200);
  assert.deepEqual(picked.json.buttons[0], { entity: 'event.white_button_action', actions: { single_press: 'log', multi_press: 'surprise', long_press_end: 'water' }, lastPressed: null });

  const changed = (entity, from, to, eventType) => ({
    type: 'event',
    event: { event_type: 'state_changed', data: { entity_id: entity, old_state: { state: from }, new_state: { state: to, attributes: eventType ? { event_type: eventType } : {} } } },
  });
  h.events.handle(changed('event.white_button_action', 't1', 't2', 'long_press_end')); // water
  h.events.handle(changed('event.white_button_action', 't2', 't3', 'long_press')); // nothing
  h.events.handle(changed('input_button.campfire_other', 't1', 't2')); // not picked
  h.events.handle(changed('input_button.campfire_log', 'unavailable', 't2')); // HA starting
  h.events.handle(changed('input_button.campfire_log', 'unknown', 't2')); // a log
  h.events.handle({ type: 'event', event: { event_type: 'slowfire_show', data: { name: 'plane' } } });
  h.events.handle({ type: 'event', event: { event_type: 'slowfire_show', data: { name: 'surprise' } } });

  const happened = (await h.tv('/fire?since=0', { key: h.key })).json.happened.map(({ kind, from, result, name }) => ({ kind, from, ...(result ? { result } : {}), ...(name ? { name } : {}) }));
  assert.deepEqual(happened, [
    { kind: 'water', from: 'button' },
    { kind: 'log', from: 'button', result: 'thrown' },
    { kind: 'show', from: 'automation', name: 'plane' },
    { kind: 'surprise', from: 'automation' },
  ]);
  const buttons = (await h.admin('/api/bridge')).json.buttons;
  assert.ok(buttons.every((b) => b.lastPressed), 'the planner sees when each was last pressed');
  const planned = (await h.admin('/api/fire')).json.happened;
  assert.equal(planned.length, 4, 'the planner sees the fire too');
  assert.equal(planned[0].source, 'event.white_button_action', '…and where each came from');
  assert.ok(!JSON.stringify((await h.tv('/fire?since=0', { key: h.key })).json).includes('source'), 'TVs are not told');
});

test('the websocket: signs in with the token, listens to the two events, and comes back after a drop', async () => {
  const sockets = [];
  class FakeSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.sent = [];
      this.readyState = 1;
      sockets.push(this);
    }
    send(text) {
      this.sent.push(JSON.parse(text));
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
    say(message) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
    }
  }
  const lines = [];
  const e = createHaEvents({ url: 'ws://supervisor/core/websocket', token: 'secret-token', buttons: () => [], act: () => {}, log: (l) => lines.push(l), Socket: FakeSocket, random: () => 0 });
  e.start();
  const s = sockets[0];
  assert.equal(s.url, 'ws://supervisor/core/websocket');
  s.say({ type: 'auth_required' });
  assert.deepEqual(s.sent[0], { type: 'auth', access_token: 'secret-token' });
  s.say({ type: 'auth_ok' });
  assert.equal(e.status(), 'connected');
  assert.deepEqual(s.sent.slice(1).map((m) => m.event_type), ['state_changed', 'slowfire_show', 'slowfire_message', 'slowfire_gift', 'slowfire_story']);
  s.say({ id: 2, type: 'result', success: false, error: { code: 'unauthorized' } });
  s.say({ id: 2, type: 'result', success: false, error: { code: 'unauthorized' } });
  assert.equal(lines.filter((l) => l.includes('slowfire_show')).length, 1, 'a refusal is said once');
  s.close();
  assert.equal(e.status(), 'down');
  await new Promise((r) => setTimeout(r, 2100)); // random() 0: after 2 s
  assert.equal(sockets.length, 2, 'connected again');
  assert.ok(!lines.some((l) => l.includes('secret-token')), 'the token is never logged');
  e.stop();
});

test('the websocket: a link gone quiet is given up (no sign-in, no pong), and a failing message is logged', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sockets = [];
    class FakeSocket extends EventTarget {
      constructor() {
        super();
        this.sent = [];
        this.readyState = 1;
        sockets.push(this);
      }
      send(text) {
        this.sent.push(JSON.parse(text));
      }
      close() {
        this.readyState = 3; // (a half-open link: no close event ever comes)
      }
      say(message) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
      }
    }
    const lines = [];
    const e = createHaEvents({
      url: 'ws://x',
      token: 't',
      buttons: () => [{ entity: 'input_button.b', action: 'log' }],
      act: () => {
        throw new Error('disk full');
      },
      log: (l) => lines.push(l),
      Socket: FakeSocket,
      random: () => 0.5,
    });
    e.start();
    mock.timers.tick(10_001); // never signed in
    assert.equal(sockets[0].readyState, 3, 'given up');
    assert.equal(e.status(), 'down');
    mock.timers.tick(6_001); // 2 + 8 × 0.5 s later: again
    assert.equal(sockets.length, 2);
    const s = sockets[1];
    s.say({ type: 'auth_required' });
    s.say({ type: 'auth_ok' });
    assert.equal(e.status(), 'connected');
    mock.timers.tick(30_001); // a ping…
    const ping = s.sent.find((m) => m.type === 'ping');
    assert.ok(ping && ping.id >= 3);
    s.say({ id: ping.id, type: 'pong' }); // …answered: still connected
    mock.timers.tick(10_001);
    assert.equal(e.status(), 'connected');
    mock.timers.tick(30_001); // the next ping, never answered
    mock.timers.tick(10_001);
    assert.equal(e.status(), 'down', 'no pong: given up');
    mock.timers.tick(6_001);
    const t = sockets[2];
    t.say({ type: 'auth_ok' });
    t.say({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: 'input_button.b', old_state: { state: 'a' }, new_state: { state: 'b' } } } });
    assert.ok(lines.some((l) => l.includes('disk full')), 'a failure while acting is logged, not swallowed');
    e.stop();
  } finally {
    mock.timers.reset();
  }
});
