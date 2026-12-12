// Run with: node --test
// The hub's MQTT client (server/mqtt.mjs) against a small broker made here, which reads packets
// with its own code (not the client's), so a mistake in one is not hidden by the same mistake in
// the other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectPacket, createMqtt, publishPacket, split } from '../slowfire_hub/server/mqtt.mjs';
import { fakeBroker } from './fake-broker.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

test('CONNECT is the bytes MQTT 3.1.1 asks for', () => {
  const bytes = connectPacket({ clientId: 'c', username: 'u', password: 'p', will: { topic: 't', payload: 'x', retain: true }, keepalive: 60 });
  assert.deepEqual(
    [...bytes],
    [0x10, 25, 0, 4, 0x4d, 0x51, 0x54, 0x54, 4, 0x80 | 0x40 | 0x20 | 0x04 | 0x02, 0, 60, 0, 1, 0x63, 0, 1, 0x74, 0, 1, 0x78, 0, 1, 0x75, 0, 1, 0x70],
  );
  // No user: no user or password flags.
  assert.equal(connectPacket({ clientId: 'c' })[9], 0x02);
});

test('a long PUBLISH gets a two-byte length; packets split from a stream, in pieces', () => {
  const big = publishPacket('a/b', 'x'.repeat(200), true);
  assert.equal(big[0], 0x31);
  assert.deepEqual([big[1], big[2]], [(205 % 128) | 128, 1]);
  const two = Buffer.concat([big, publishPacket('c', 'd')]);
  const first = split(two.subarray(0, 100));
  assert.equal(first.packets.length, 0);
  const all = split(two);
  assert.equal(all.packets.length, 2);
  assert.equal(all.rest.length, 0);
  assert.throws(() => split(Buffer.from([0x30, 0xff, 0xff, 0xff, 0xff, 0x01])), /malformed/);
  assert.throws(() => split(Buffer.from([0x30, 0xff, 0xff, 0x7f]), 1000), /too large/);
});

test('connects with its login and will, subscribes, publishes, hears messages, and says goodbye', async () => {
  const broker = await fakeBroker();
  const heard = [];
  let connects = 0;
  const lines = [];
  const mqtt = createMqtt({
    broker: async () => ({ host: '127.0.0.1', port: broker.port, username: 'addons', password: 'secret-pw' }),
    clientId: 'slowfire_hub',
    will: { topic: 'slowfire/hub/status', payload: 'offline', retain: true },
    onConnect: () => connects++,
    onMessage: (topic, payload) => heard.push([topic, payload]),
    log: (line) => lines.push(line),
  });
  assert.equal(mqtt.publish('x', 'y'), false, 'not connected yet: dropped');
  mqtt.subscribe('homeassistant/status');
  mqtt.start();
  await until(() => mqtt.connected());
  assert.equal(connects, 1);
  assert.deepEqual(broker.seen.connects[0], { clientId: 'slowfire_hub', will: { topic: 'slowfire/hub/status', payload: 'offline', retain: true }, username: 'addons', password: 'secret-pw' });
  await until(() => broker.seen.subscribed.length === 1);
  assert.deepEqual(broker.seen.subscribed, ['homeassistant/status']);
  assert.equal(mqtt.publish('slowfire/hub/status', 'online', { retain: true }), true);
  await until(() => broker.seen.published.length === 1);
  assert.deepEqual(broker.seen.published[0], { topic: 'slowfire/hub/status', payload: 'online', retain: true });
  broker.send('homeassistant/status', 'online');
  await until(() => heard.length === 1);
  assert.deepEqual(heard[0], ['homeassistant/status', 'online']);
  mqtt.publish('slowfire/hub/status', 'offline', { retain: true });
  mqtt.stop();
  await until(() => broker.seen.disconnects === 1);
  assert.equal(broker.seen.retained.get('slowfire/hub/status'), 'offline', 'the goodbye went out before the link closed');
  assert.ok(!lines.join('\n').includes('secret-pw'), 'the password is never logged');
  await broker.close();
});

test('a dropped link is made again, and the subscriptions with it', async () => {
  const broker = await fakeBroker();
  let connects = 0;
  const mqtt = createMqtt({
    broker: async () => ({ host: '127.0.0.1', port: broker.port }),
    clientId: 'slowfire_hub',
    onConnect: () => connects++,
    random: () => 0, // after 2 seconds
  });
  mqtt.subscribe('homeassistant/status');
  mqtt.start();
  await until(() => mqtt.connected());
  broker.drop();
  await until(() => !mqtt.connected());
  await until(() => connects === 2, 5000);
  await until(() => broker.seen.subscribed.length === 2);
  mqtt.stop();
  await broker.close();
});

test('a refused login is logged and tried again later; no broker at all waits longer', async () => {
  const broker = await fakeBroker({ refuse: true });
  const lines = [];
  const mqtt = createMqtt({ broker: async () => ({ host: '127.0.0.1', port: broker.port, username: 'u', password: 'p' }), clientId: 'c', log: (l) => lines.push(l), random: () => 0 });
  mqtt.start();
  await until(() => lines.some((l) => l.includes('not allowed')));
  assert.equal(mqtt.connected(), false);
  mqtt.stop();
  await broker.close();

  let asked = 0;
  const none = createMqtt({ broker: async () => (asked++, null), clientId: 'c', random: () => 0 });
  none.start();
  await until(() => asked === 1);
  await wait(2500);
  assert.equal(asked, 1, 'no broker: not asked again within seconds');
  assert.equal(none.found(), false);
  assert.equal(none.status(), 'waiting');
  none.stop();
  assert.equal(none.status(), 'off');
});
