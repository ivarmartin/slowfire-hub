// Run with: node --test
// Sensors in Home Assistant (server/sensors.mjs): what is published, kept in step, sent again
// when Home Assistant comes back, and taken away when a TV is removed.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AVAILABILITY, createSensors, entitiesOf, slug } from '../slowfire_hub/server/sensors.mjs';

const T0 = Date.parse('2026-12-12T20:00:30Z');
const temp = () => mkdtempSync(join(tmpdir(), 'slowfire-sensors-'));
const tv = (id, name, seenAgo, app = '0.44.0') => ({ id, name, created: '2026-12-01T00:00:00Z', lastSeen: seenAgo === null ? null : new Date(T0 - seenAgo).toISOString(), app });

/** An MQTT stand-in: the broker's retained messages, and everything published. */
function fakeMqtt() {
  const m = {
    up: true,
    retained: new Map(),
    sent: [],
    subscribed: [],
    connected: () => m.up,
    publish(topic, payload, { retain = false } = {}) {
      if (!m.up) return false;
      m.sent.push([topic, payload]);
      if (retain) payload === '' ? m.retained.delete(topic) : m.retained.set(topic, payload);
      return true;
    },
    subscribe: (t) => m.subscribed.push(t),
    start() {},
    stop() {
      m.up = false;
    },
  };
  return m;
}

test('names for entity ids: a–z, 0–9 and _', () => {
  assert.equal(slug('Vardagsrum TV'), 'vardagsrum_tv');
  assert.equal(slug('Kök – The Frame!'), 'kok_the_frame');
  assert.equal(slug('📺'), '');
});

test('the hub and each TV: their entities, devices and states', () => {
  const list = entitiesOf({
    version: '0.10.0',
    tvs: [tv('AbC-1_x', 'The Frame', 30_000), tv('zz', 'S95F', 120_000, null)],
    fire: { fuel: 0.666 },
    last: { kind: 'show', at: T0 - 5000, from: 'automation', name: 'aurora' },
    now: T0,
  });
  const by = Object.fromEntries(list.map((e) => [e.key, e]));
  assert.deepEqual(Object.keys(by), [
    'hub/fire', 'hub/last_happening', 'hub/tvs_paired', 'hub/moment', 'hub/log', 'hub/surprise', 'hub/water', 'hub/message', 'hub/tvs_online',
    'tv_AbC-1_x/online', 'tv_AbC-1_x/app_version', 'tv_AbC-1_x/glow', 'tv_AbC-1_x/scene', 'tv_AbC-1_x/message', 'tv_AbC-1_x/story', 'tv_AbC-1_x/last_seen',
    'tv_zz/online', 'tv_zz/app_version', 'tv_zz/glow', 'tv_zz/scene', 'tv_zz/message', 'tv_zz/story', 'tv_zz/last_seen',
  ]);
  // Lights: the moment is an event entity (no state); a TV that sends no glow has 0 and no scene.
  assert.equal(by['hub/moment'].component, 'event');
  assert.equal(by['hub/moment'].state, undefined);
  assert.equal(by['hub/moment'].config.state_topic, 'slowfire/hub/moment/event');
  assert.deepEqual(by['hub/moment'].config.event_types, ['log', 'surprise', 'water', 'show', 'message', 'gift', 'story', 'told']);
  assert.equal(by['tv_zz/message'].state, 'none', 'a TV that told nothing yet');
  assert.deepEqual(by['tv_zz/message'].config.options, ['none', 'asked', 'busy', 'off', 'cannot-draw', 'old']);
  assert.equal(by['tv_zz/story'].state, 'none');
  assert.equal(by['tv_zz/story'].config.options.length, 14, 'none and the thirteen story words');
  assert.equal(by['tv_zz/glow'].state, '0');
  assert.equal(by['tv_zz/scene'].state, 'none');
  assert.equal(by['tv_zz/glow'].config.state_class, undefined, 'no long-term statistics of the glow');
  assert.equal(by['hub/fire'].state, '67');
  assert.equal(by['hub/last_happening'].state, 'show');
  assert.deepEqual(by['hub/last_happening'].attributes, { at: new Date(T0 - 5000).toISOString(), from: 'automation', show: 'aurora' });
  assert.equal(by['hub/tvs_paired'].state, '2');
  assert.equal(by['hub/tvs_online'].state, '1');
  assert.equal(by['tv_AbC-1_x/online'].state, 'on');
  assert.equal(by['tv_zz/online'].state, 'off', 'two minutes quiet: offline');
  assert.equal(by['tv_zz/app_version'].state, 'unknown');
  assert.equal(by['tv_AbC-1_x/last_seen'].state, '2026-12-12T20:00:00.000Z', 'to the minute');

  const frame = by['tv_AbC-1_x/online'].config;
  assert.equal(frame.unique_id, 'slowfire_tv_AbC-1_x_online');
  assert.equal(frame.default_entity_id, 'binary_sensor.slowfire_the_frame_online');
  assert.equal(frame.state_topic, 'slowfire/tv_AbC-1_x/online/state');
  assert.equal(frame.availability_topic, AVAILABILITY);
  assert.deepEqual(frame.device, { identifiers: ['slowfire_tv_AbC-1_x'], name: 'The Frame', manufacturer: 'Slowfire', model: 'Slowfire TV app', sw_version: '0.44.0', via_device: 'slowfire_hub' });
  assert.equal(by['hub/fire'].config.device.sw_version, '0.10.0');

  // Nothing private: no keys, places or addresses; only what is listed here.
  const text = JSON.stringify(list);
  assert.ok(!/keyHash|lat|lon|address|\d+\.\d+\.\d+\.\d+/.test(text.replace(/"(sw_version|state)":"[^"]*"/g, '')));

  // Never seen; and nothing happened yet.
  const quiet = entitiesOf({ version: '1', tvs: [tv('a', 'TV', null)], fire: { fuel: 1 }, last: null, now: T0 });
  assert.equal(quiet.find((e) => e.key === 'tv_a/last_seen').state, 'None');
  assert.equal(quiet.find((e) => e.key === 'tv_a/online').state, 'off');
  assert.equal(quiet.find((e) => e.key === 'hub/last_happening').state, 'none');
});

function setup(state, file = join(temp(), 'sensors.json')) {
  const mqtt = fakeMqtt();
  const sensors = createSensors({ mqtt, file, snapshot: () => ({ ...state, now: T0 }) });
  return { mqtt, sensors, file };
}

test('on connect: availability, every config and state, retained; then only what changed', () => {
  const state = { version: '0.10.0', tvs: [tv('a1', 'The Frame', 1000)], fire: { fuel: 0.5 }, last: null };
  const { mqtt, sensors } = setup(state);
  sensors.start();
  sensors.connected();
  assert.equal(mqtt.retained.get(AVAILABILITY), 'online');
  assert.ok(mqtt.retained.has('homeassistant/sensor/slowfire_hub/fire/config'));
  assert.ok(mqtt.retained.has('homeassistant/binary_sensor/slowfire_tv_a1/online/config'));
  assert.equal(mqtt.retained.get('slowfire/hub/fire/state'), '50');
  assert.equal(mqtt.retained.get('slowfire/tv_a1/online/state'), 'on');
  assert.deepEqual(mqtt.subscribed, ['homeassistant/status', 'slowfire/hub/+/command']);

  mqtt.sent = [];
  sensors.sync();
  assert.deepEqual(mqtt.sent, [], 'nothing changed: nothing sent');

  state.fire = { fuel: 0.4 };
  state.tvs = [{ ...state.tvs[0], name: 'Living room' }];
  sensors.sync();
  const topics = mqtt.sent.map(([t]) => t);
  assert.ok(topics.includes('slowfire/hub/fire/state'));
  assert.ok(topics.includes('homeassistant/sensor/slowfire_tv_a1/app_version/config'), 'renamed: the device name changes');
  assert.equal(JSON.parse(mqtt.retained.get('homeassistant/sensor/slowfire_tv_a1/app_version/config')).device.name, 'Living room');
  assert.equal(JSON.parse(mqtt.retained.get('homeassistant/sensor/slowfire_tv_a1/app_version/config')).unique_id, 'slowfire_tv_a1_app_version', 'same unique id');
  sensors.stop();
});

test('Home Assistant back online: everything is sent again', () => {
  const state = { version: '1', tvs: [], fire: { fuel: 1 }, last: null };
  const { mqtt, sensors } = setup(state);
  sensors.connected();
  mqtt.sent = [];
  sensors.message('homeassistant/status', 'offline');
  assert.equal(mqtt.sent.length, 0);
  sensors.message('homeassistant/status', 'online');
  assert.ok(mqtt.sent.length >= 9, 'availability, 4 configs, 4 states (and attributes)');
});

test('a removed TV loses its entities, also when removed while the hub was off', () => {
  const dir = temp();
  const file = join(dir, 'sensors.json');
  const state = { version: '1', tvs: [tv('a1', 'A', 1000), tv('b2', 'B', 1000)], fire: { fuel: 1 }, last: null };
  const first = setup(state, file);
  first.sensors.connected();
  assert.ok(first.mqtt.retained.has('homeassistant/sensor/slowfire_tv_b2/last_seen/config'));

  state.tvs = [state.tvs[0]];
  first.sensors.sync();
  assert.ok(!first.mqtt.retained.has('homeassistant/sensor/slowfire_tv_b2/last_seen/config'));
  assert.ok(!first.mqtt.retained.has('slowfire/tv_b2/online/state'));
  assert.ok(first.mqtt.retained.has('homeassistant/sensor/slowfire_tv_a1/last_seen/config'));

  // The hub stops; A is removed meanwhile; it starts again with a broker that kept A's entities.
  first.sensors.stop();
  assert.equal(first.mqtt.retained.get(AVAILABILITY), 'offline');
  state.tvs = [];
  const mqtt = fakeMqtt();
  mqtt.retained = new Map(first.mqtt.retained);
  const second = createSensors({ mqtt, file, snapshot: () => ({ ...state, now: T0 }) });
  second.connected();
  assert.ok(![...mqtt.retained.keys()].some((t) => t.includes('tv_a1')), 'A is gone from the broker');
  assert.equal(mqtt.retained.get(AVAILABILITY), 'online');
});

test('not connected: nothing is sent, nothing is lost (it all goes on connect)', () => {
  const state = { version: '1', tvs: [], fire: { fuel: 1 }, last: null };
  const { mqtt, sensors } = setup(state);
  mqtt.up = false;
  sensors.sync();
  assert.equal(mqtt.sent.length, 0);
  mqtt.up = true;
  sensors.connected();
  assert.equal(mqtt.retained.get('slowfire/hub/tvs_paired/state'), '0');
});

test('glow and scene: in steps of 2 %, with the colour as Home Assistant takes it', () => {
  const list = entitiesOf({ version: '1', tvs: [{ ...tv('a', 'TV', 1000), glow: { glow: 0.637, scene: 'aurora', rgb: 'ff8800' } }], fire: { fuel: 1 }, last: null, now: T0 });
  const by = Object.fromEntries(list.map((e) => [e.key, e]));
  assert.equal(by['tv_a/glow'].state, '64');
  assert.deepEqual(by['tv_a/glow'].attributes, { rgb: [255, 136, 0] });
  assert.equal(by['tv_a/scene'].state, 'aurora');
  assert.equal(by['tv_a/glow'].config.default_entity_id, 'sensor.slowfire_tv_glow');
});

test('a moment: an event, not kept; only for what the fire knows, and only when connected', () => {
  const { mqtt, sensors } = setup({ version: '1', tvs: [], fire: { fuel: 1 }, last: null });
  sensors.connected();
  mqtt.sent = [];
  sensors.moment({ kind: 'show', from: 'automation', name: 'aurora', source: 'automation.x', seq: 4 });
  sensors.moment({ kind: 'log', from: 'tv', result: 'full' });
  sensors.moment({ kind: 'nonsense' });
  assert.deepEqual(mqtt.sent, [
    ['slowfire/hub/moment/event', JSON.stringify({ event_type: 'show', from: 'automation', show: 'aurora' })],
    ['slowfire/hub/moment/event', JSON.stringify({ event_type: 'log', from: 'tv', result: 'full' })],
  ]);
  assert.ok(!mqtt.retained.has('slowfire/hub/moment/event'), 'not retained');
  mqtt.up = false;
  sensors.moment({ kind: 'water', from: 'tv' });
  assert.equal(mqtt.sent.length, 2);
});

test('triggers: the fire\u2019s buttons and a message, as Home Assistant sends them; commands only, no state', () => {
  const done = [];
  const mqtt = fakeMqtt();
  const sensors = createSensors({ mqtt, file: join(temp(), 'sensors.json'), snapshot: () => ({ version: '1', tvs: [], fire: { fuel: 1 }, last: null, now: T0 }), command: (...a) => done.push(a) });
  sensors.connected();
  const log = JSON.parse(mqtt.retained.get('homeassistant/button/slowfire_hub/log/config'));
  assert.equal(log.command_topic, 'slowfire/hub/log/command');
  assert.equal(log.state_topic, undefined, 'a button has no state');
  assert.equal(log.default_entity_id, 'button.slowfire_log');
  const note = JSON.parse(mqtt.retained.get('homeassistant/notify/slowfire_hub/message/config'));
  assert.equal(note.command_topic, 'slowfire/hub/message/command');
  assert.equal(note.default_entity_id, 'notify.slowfire_message');

  sensors.message('slowfire/hub/water/command', 'PRESS');
  sensors.message('slowfire/hub/message/command', 'Dinner is ready');
  sensors.message('slowfire/hub/log/command', 'PRESS', true); // retained: an old command, not now
  sensors.message('slowfire/hub/fire/command', 'PRESS'); // not a button
  assert.deepEqual(done, [
    ['water', 'button', { entity: 'button.slowfire_water' }],
    ['message', 'automation', { entity: 'notify.slowfire_message', text: 'Dinner is ready' }],
  ]);
});

test('the last happening and the moment name a gift or a story, never a message\u2019s words', () => {
  const by = (last) => Object.fromEntries(entitiesOf({ version: '1', tvs: [], fire: { fuel: 1 }, last, now: T0 }).map((e) => [e.key, e]));
  assert.deepEqual(by({ kind: 'story', at: T0, from: 'automation', name: 'birthday', part: 'cake' })['hub/last_happening'].attributes, { at: new Date(T0).toISOString(), from: 'automation', story: 'birthday', part: 'cake' });
  assert.deepEqual(by({ kind: 'message', at: T0, from: 'automation' })['hub/last_happening'].attributes, { at: new Date(T0).toISOString(), from: 'automation' });
  const { mqtt, sensors } = setup({ version: '1', tvs: [], fire: { fuel: 1 }, last: null });
  sensors.connected();
  mqtt.sent = [];
  sensors.moment({ kind: 'message', from: 'automation', text: 'secret words' });
  sensors.moment({ kind: 'gift', from: 'automation', name: 'party' });
  assert.deepEqual(mqtt.sent.map(([, p]) => JSON.parse(p)), [{ event_type: 'message', from: 'automation' }, { event_type: 'gift', from: 'automation', gift: 'party' }]);
});
