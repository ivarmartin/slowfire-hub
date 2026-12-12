// Run with: node --test
// The whole hub (server/server.mjs, as the add-on starts it) with a broker: the hub's device and
// sensors arrive, retained, and the panel says so. (HUB_MQTT stands in for the Supervisor's
// Mosquitto service.)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeBroker } from './fake-broker.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(50);
  }
}
const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

test('the hub as started: its device and sensors reach the broker, and the panel shows it', async () => {
  const broker = await fakeBroker();
  const panel = await freePort();
  const feed = await freePort();
  const hub = spawn(process.execPath, ['slowfire_hub/server/server.mjs'], {
    env: { ...process.env, SUPERVISOR_TOKEN: '', HUB_DATA: mkdtempSync(join(tmpdir(), 'slowfire-hub-')), HUB_PLANNER_PORT: String(panel), HUB_FEED_PORT: String(feed), HUB_MQTT: `mqtt://addons:pw%2Fx@127.0.0.1:${broker.port}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  hub.stdout.on('data', (d) => (out += d));
  hub.stderr.on('data', (d) => (out += d));
  try {
    await until(() => broker.seen.retained.get('slowfire/hub/status') === 'online');
    assert.deepEqual(broker.seen.connects[0], { clientId: 'slowfire_hub', will: { topic: 'slowfire/hub/status', payload: 'offline', retain: true }, username: 'addons', password: 'pw/x' });
    await until(() => broker.seen.retained.has('slowfire/hub/tvs_paired/state'));
    const config = JSON.parse(broker.seen.retained.get('homeassistant/sensor/slowfire_hub/fire/config'));
    assert.equal(config.device.name, 'Slowfire Hub');
    assert.match(config.device.sw_version, /^\d+\.\d+\.\d+$/);
    assert.equal(broker.seen.retained.get('slowfire/hub/fire/state'), '100', 'a first start: a full fire');
    assert.equal(broker.seen.retained.get('slowfire/hub/tvs_paired/state'), '0');
    assert.deepEqual(broker.seen.subscribed, ['homeassistant/status', 'slowfire/hub/+/command']);
    // A press of the hub's own button in Home Assistant reaches the fire.
    broker.send('slowfire/hub/log/command', 'PRESS');
    await until(async () => (await (await fetch(`http://127.0.0.1:${panel}/api/fire?since=0`)).json()).happened.some((h) => h.kind === 'log' && h.from === 'button'));
    await until(() => broker.seen.published.some((m) => m.topic === 'slowfire/hub/moment/event' && JSON.parse(m.payload).event_type === 'log'));

    await until(async () => {
      const r = await fetch(`http://127.0.0.1:${panel}/api/bridge`).catch(() => null);
      return r?.ok && (await r.json()).sensors === 'connected';
    });
    assert.ok(!out.includes('pw/x'), 'the broker password is never logged');
    assert.match(out, /MQTT: connected to the broker/);
  } finally {
    hub.kill();
    await broker.close();
  }
});
