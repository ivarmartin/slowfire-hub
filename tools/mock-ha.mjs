// A stand-in for Home Assistant (as the Supervisor offers it to the add-on), for trying pairing,
// the fire's buttons and the picked entities on this machine. No packages: its websocket is the
// bare minimum (text frames).
//   node tools/mock-ha.mjs [port]
// It prints how to start the hub against it. Entities: a weather, snow and frost switches, a
// Zigbee-like remote (event.white_button_action), an input_button and a door sensor.
// To press something, as a person would (PowerShell):
//   Invoke-RestMethod -Method Post http://localhost:8781/press/event.white_button_action?type=multi_press
//   Invoke-RestMethod -Method Post http://localhost:8781/press/input_button.campfire_log
//   Invoke-RestMethod -Method Post http://localhost:8781/show/plane      (the slowfire_show event)
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8781);
const token = randomBytes(12).toString('hex'); // only for this run
const at = () => new Date().toISOString();
const entity = (id, state, attributes) => ({ entity_id: id, state, attributes, last_changed: at(), last_updated: at() });
const states = new Map(
  [
    entity('sun.sun', 'above_horizon', { elevation: 12.4, friendly_name: 'Sun' }),
    entity('weather.forecast_home', 'cloudy', { temperature: -2, wind_speed: 14, cloud_coverage: 80, temperature_unit: '°C', wind_speed_unit: 'km/h', precipitation_unit: 'mm', attribution: 'A stand-in forecast', friendly_name: 'Forecast Home' }),
    entity('input_boolean.campfire_snow_on_ground', 'on', { friendly_name: 'Campfire snow on ground' }),
    entity('input_boolean.campfire_frost', 'off', { friendly_name: 'Campfire frost' }),
    entity('input_boolean.guest_mode', 'off', { friendly_name: 'Guest mode' }),
    entity('event.white_button_action', at(), { event_type: 'single_press', event_types: ['single_press', 'multi_press', 'long_press', 'long_press_end'], friendly_name: 'White button' }),
    entity('input_button.campfire_log', 'unknown', { friendly_name: 'Campfire log' }),
    entity('binary_sensor.front_door', 'off', { device_class: 'door', friendly_name: 'Front door' }),
    entity('light.kitchen', 'on', { friendly_name: 'Kitchen' }),
  ].map((e) => [e.entity_id, e]),
);

// ---- The websocket ----
const sockets = new Set();
function frame(text) {
  const data = Buffer.from(text);
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : data.length < 65536 ? Buffer.from([0x81, 126, data.length >> 8, data.length & 255]) : null;
  if (!head) throw new Error('too big for this stand-in');
  return Buffer.concat([head, data]);
}
function talk(socket) {
  const say = (value) => socket.write(frame(JSON.stringify(value)));
  const subscribed = new Map(); // id -> event type
  let buffer = Buffer.alloc(0);
  let signedIn = false;
  const client = { send: (event) => subscribed.forEach((type, id) => type === event.event_type && say({ id, type: 'event', event })) };
  say({ type: 'auth_required', ha_version: '2026.12.0' });
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 6) {
      const op = buffer[0] & 15;
      let len = buffer[1] & 127;
      let off = 2;
      if (len === 126) (len = buffer.readUInt16BE(2)), (off = 4);
      if (buffer.length < off + 4 + len) return;
      const mask = buffer.subarray(off, off + 4);
      const data = Buffer.from(buffer.subarray(off + 4, off + 4 + len).map((b, i) => b ^ mask[i % 4]));
      buffer = buffer.subarray(off + 4 + len);
      if (op === 8) return socket.end();
      if (op !== 1) continue;
      const m = JSON.parse(data.toString());
      if (m.type === 'auth') {
        signedIn = m.access_token === token;
        say({ type: signedIn ? 'auth_ok' : 'auth_invalid' });
        if (signedIn) sockets.add(client);
        else socket.end();
      } else if (signedIn && m.type === 'subscribe_events') {
        subscribed.set(m.id, m.event_type);
        say({ id: m.id, type: 'result', success: true, result: null });
        console.log(`  websocket: listening to ${m.event_type}`);
      }
    }
  });
  socket.on('close', () => sockets.delete(client));
  socket.on('error', () => sockets.delete(client));
}
const fire = (event_type, data) => sockets.forEach((c) => c.send({ event_type, data, origin: 'LOCAL', time_fired: at() }));
function change(id, update) {
  const old = states.get(id);
  const next = { ...old, ...update, attributes: { ...old.attributes, ...(update.attributes ?? {}) }, last_changed: at(), last_updated: at() };
  states.set(id, next);
  fire('state_changed', { entity_id: id, old_state: old, new_state: next });
}

// ---- The REST API, and the "press" helpers ----
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://ha');
  const path = url.pathname;
  const answer = (status, value) => {
    console.log(`${status} ${request.method} ${path}`);
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(value === undefined ? '' : JSON.stringify(value));
  };
  const press = /^\/press\/(.+)$/.exec(path);
  if (request.method === 'POST' && press) {
    const id = decodeURIComponent(press[1]);
    if (!states.has(id)) return answer(404, { message: 'No such entity' });
    if (id.startsWith('binary_sensor.')) {
      change(id, { state: 'on' });
      setTimeout(() => change(id, { state: 'off' }), 1000);
    } else change(id, { state: at(), attributes: id.startsWith('event.') ? { event_type: url.searchParams.get('type') ?? 'single_press' } : {} });
    return answer(200, { pressed: id });
  }
  const show = /^\/show\/(.+)$/.exec(path);
  if (request.method === 'POST' && show) {
    fire('slowfire_show', { name: decodeURIComponent(show[1]) });
    return answer(200, { fired: 'slowfire_show' });
  }
  if (request.headers.authorization !== `Bearer ${token}`) return answer(401, { message: 'Unauthorized' });
  if (request.method === 'GET' && path === '/core/api/states') return answer(200, [...states.values()]);
  const one = /^\/core\/api\/states\/(.+)$/.exec(path);
  if (request.method === 'GET' && one) {
    const e = states.get(decodeURIComponent(one[1]));
    return e ? answer(200, e) : answer(404, { message: 'Entity not found.' });
  }
  // The weather's hourly forecast (weather.get_forecasts) and the recorder's history: a cold,
  // snowy day, and a week at -4 °C behind it.
  if (request.method === 'POST' && path === '/core/api/services/weather/get_forecasts' && url.search === '?return_response') {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const forecast = Array.from({ length: 48 }, (_, i) => ({
      datetime: new Date(hour + i * 3_600_000).toISOString(),
      condition: i < 6 ? 'snowy' : 'cloudy',
      temperature: -3 + Math.sin(i / 4),
      wind_speed: 12,
      cloud_coverage: 85,
      precipitation: i < 6 ? 0.6 : 0,
    }));
    return answer(200, { changed_states: [], service_response: { 'weather.forecast_home': { forecast } } });
  }
  const period = /^\/core\/api\/history\/period\/(.+)$/.exec(path);
  if (request.method === 'GET' && period) {
    if (url.searchParams.get('filter_entity_id') !== 'weather.forecast_home') return answer(200, []);
    const from = decodeURIComponent(period[1]);
    return answer(200, [[{ entity_id: 'weather.forecast_home', state: 'cloudy', attributes: { temperature: -4, temperature_unit: '°C' }, last_changed: from, last_updated: from }]]);
  }
  answer(404, { message: 'Not found' });
});
server.on('upgrade', (request, socket) => {
  if (new URL(request.url ?? '/', 'http://ha').pathname !== '/core/websocket') return socket.destroy();
  const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  talk(socket);
});
server.listen(port, () => {
  console.log(`Mock Home Assistant on http://localhost:${port}/core/api and ws://localhost:${port}/core/websocket`);
  console.log('Start the hub against it (PowerShell):');
  console.log(
    `  $env:HUB_HA_API = "http://localhost:${port}/core/api"; $env:HUB_HA_WS = "ws://localhost:${port}/core/websocket"; $env:SUPERVISOR_TOKEN = "${token}"; $env:HUB_DATA = "$PWD\\data"; node slowfire_hub/server/server.mjs`,
  );
});
