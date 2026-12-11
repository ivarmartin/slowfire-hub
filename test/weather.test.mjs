// Run with: node --test
// Home Assistant's weather for a paired TV (GET /weather.json; contract-hub-pairing, "Home
// Assistant weather", 11 Dec 2026), through the hub's real handlers, with a stand-in for Home
// Assistant (states, the hourly forecast service, the recorder's history) and a clock the tests move.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../slowfire_hub/server/bridge.mjs';
import { RULES } from '../slowfire_hub/server/ground.mjs';
import { createHub } from '../slowfire_hub/server/hub.mjs';
import { celsius, historyHours, hoursOf, metresPerSecond, millimetres, nowOf } from '../slowfire_hub/server/weather.mjs';

const WEB = fileURLToPath(new URL('../slowfire_hub/web', import.meta.url));
const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-11T14:20:00.456Z'); // (with milliseconds: `updated` is whole seconds)
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const temps = [];
const servers = [];
after(() => {
  servers.forEach((s) => s.close());
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const METRIC = { temperature_unit: '°C', wind_speed_unit: 'km/h', precipitation_unit: 'mm' };
const hourly = (from, count, temp, more = {}) =>
  Array.from({ length: count }, (_, i) => ({ datetime: new Date(from + i * HOUR).toISOString().replace('Z', '+00:00'), condition: 'snowy', temperature: temp, wind_speed: 18, cloud_coverage: 90, precipitation: 0.5, ...more }));

/** A stand-in for Home Assistant: weather entities, which give an hourly forecast, and history. */
function homeAssistant(clock) {
  const ha = {
    up: true,
    states: {
      'weather.forecast_home': { state: 'snowy', attributes: { ...METRIC, temperature: -3, wind_speed: 36, cloud_coverage: 88, attribution: 'Weather forecast from met.no', friendly_name: 'Home' } },
    },
    forecasts: { 'weather.forecast_home': () => hourly(Math.floor(clock.t / HOUR) * HOUR, 30, -2) },
    history: { 'weather.forecast_home': () => [] },
    calls: [],
  };
  ha.fetcher = async (url, options = {}) => {
    const u = new URL(url);
    ha.calls.push(`${options.method ?? 'GET'} ${u.pathname}`);
    if (!ha.up) throw new TypeError('fetch failed');
    const path = u.pathname.replace('/core/api', '');
    if (path === '/states') return Response.json(Object.entries(ha.states).map(([entity_id, s]) => ({ entity_id, ...s })));
    const one = /^\/states\/(.+)$/.exec(path);
    if (one) {
      const s = ha.states[decodeURIComponent(one[1])];
      return s ? Response.json({ entity_id: one[1], ...s, last_changed: iso(clock.t) }) : new Response('', { status: 404 });
    }
    if (path === '/services/weather/get_forecasts' && u.search === '?return_response') {
      const { entity_id, type } = JSON.parse(options.body);
      const make = ha.forecasts[entity_id];
      if (type !== 'hourly' || !make) return new Response('{"message":"Weather entity does not support hourly forecast"}', { status: 400 });
      return Response.json({ changed_states: [], service_response: { [entity_id]: { forecast: make() } } });
    }
    const period = /^\/history\/period\/(.+)$/.exec(path);
    if (period) {
      const make = ha.history[u.searchParams.get('filter_entity_id')];
      if (make === 'broken') return new Response('', { status: 500 });
      return Response.json(make ? [make(Date.parse(decodeURIComponent(period[1])))] : []);
    }
    return new Response('', { status: 404 });
  };
  return ha;
}

/** A hub with one paired TV, a stand-in Home Assistant and a clock. */
async function hub({ ha, clock, data, role = 'weather.forecast_home' } = {}) {
  clock ??= { t: T0 };
  ha ??= homeAssistant(clock);
  if (!data) {
    data = mkdtempSync(join(tmpdir(), 'slowfire-hub-weather-'));
    temps.push(data);
  }
  const lines = [];
  const bridge = createBridge({ base: 'http://supervisor/core/api', token: 'ha-token', fetcher: ha.fetcher, now: () => clock.t });
  const h = createHub({ data, web: WEB, version: '0.7.0', bridge, now: () => clock.t, log: (l) => lines.push(l) });
  const listen = (handler) =>
    new Promise((resolve) => {
      const s = createServer(handler).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`));
      servers.push(s);
    });
  const call = (base) => async (path, { method = 'GET', body, key } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, type: r.headers.get('content-type'), text, json: JSON.parse(text) };
  };
  const tv = call(await listen(h.feed));
  const admin = call(await listen(h.planner));
  const asked = await tv('/pair', { method: 'POST', body: { device: 'TV' } });
  await admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } });
  const key = (await tv(`/pair/${asked.json.request}`)).json.key;
  if (role) await admin('/api/bridge', { method: 'PUT', body: { roles: { weather: role } } });
  const weather = (query = '?ground=1') => tv(`/weather.json${query}`, { key });
  return { h, ha, clock, data, lines, tv, admin, key, weather };
}

test('units: turned to °C, m/s and mm; one the hub does not know is null, never a guess', () => {
  assert.equal(celsius(23, '°F'), -5);
  assert.equal(celsius(270.15, 'K'), -3);
  assert.equal(celsius(-2.04, '°C'), -2);
  assert.equal(celsius(-2, 'degrees'), null);
  assert.equal(celsius('n/a', '°C'), null);
  assert.equal(metresPerSecond(36, 'km/h'), 10);
  assert.equal(metresPerSecond(10, 'mph'), 4.5);
  assert.equal(metresPerSecond(10, 'Beaufort'), null);
  assert.equal(millimetres(0.1, 'in'), 2.54);
  assert.equal(millimetres(1, 'cm'), 10);
  assert.equal(millimetres(1, 'l'), null);
  assert.deepEqual(nowOf({ state: 'unavailable', attributes: { ...METRIC, temperature: 4 } }), { condition: null, temp: null, wind: null, cloud: null });
  assert.equal(nowOf({ state: 'Snowy <b>', attributes: METRIC }).condition, null, 'a word as Home Assistant has them, or nothing');
});

test('the forecast as hours: from this hour, whole UTC hours, at most 48, a past hour left out', () => {
  const list = [...hourly(T0 - 2 * HOUR, 60, -1), { datetime: 'soon', temperature: 3 }];
  list[3] = { ...list[3], datetime: '2026-12-11T16:00:00+01:00' }; // 15:00Z, given in another zone
  const hours = hoursOf(list, METRIC, T0);
  assert.equal(hours.length, 48);
  assert.equal(hours[0].t, '2026-12-11T14:00:00Z');
  assert.deepEqual(hours[0], { t: '2026-12-11T14:00:00Z', condition: 'snowy', temp: -1, cloud: 90, wind: 5, precip: 0.5 });
});

test('history as hours: the temperature each hour began with, from the first known one', () => {
  const at = (h) => iso(T0 - h * HOUR);
  const hours = historyHours(
    [
      { state: 'cloudy', attributes: { ...METRIC, temperature: -4 }, last_changed: at(5.5), last_updated: at(5.5) },
      { state: 'cloudy', attributes: { ...METRIC, temperature: -6 }, last_changed: at(5.5), last_updated: at(3.2) },
      { state: 'unavailable', attributes: {}, last_changed: at(2.2) },
    ],
    T0,
  );
  const temps = Object.entries(hours).map(([t, h]) => [iso(Number(t)).slice(11, 13), h.temp]);
  assert.deepEqual(temps, [['09', -4], ['10', -4], ['11', -4], ['12', -6]], 'from the first whole hour; nothing known after it became unavailable');
});

test('the answer: the contract shape, units turned, nothing of the place or of Home Assistant', async () => {
  const { weather, tv } = await hub();
  assert.equal((await tv('/weather.json?ground=1')).status, 401, 'a key, as /plan.json');
  const r = await weather('');
  assert.equal(r.status, 200);
  assert.match(r.type, /application\/json/);
  const a = r.json;
  assert.equal(a.v, 1);
  assert.equal(a.fed, 'none', 'without ?ground=1 no log is kept');
  assert.deepEqual(a.now, { condition: 'snowy', temp: -3, wind: 10, cloud: 88 });
  assert.equal(a.hours.length, 30);
  assert.deepEqual(a.hours[0], { t: '2026-12-11T14:00:00Z', condition: 'snowy', temp: -2, cloud: 90, wind: 5, precip: 0.5 });
  assert.equal(a.credit, 'Weather forecast from met.no');
  assert.equal(a.ground, undefined);
  assert.equal(a.updated, '2026-12-11T14:20:00Z');
  assert.doesNotMatch(r.text, /forecast_home|supervisor|lat|lon|Home"/, 'no entity, address or place');
});

test('no weather entity: 404 as JSON with a problem (an older hub answers plain text)', async () => {
  const clock = { t: T0 };
  const ha = homeAssistant(clock);
  ha.states = { 'light.kitchen': { state: 'on', attributes: {} } };
  const { weather, tv, key } = await hub({ ha, clock, role: null });
  const r = await weather();
  assert.equal(r.status, 404);
  assert.match(r.type, /application\/json/);
  assert.deepEqual(r.json, { problem: 'No weather is chosen in Home Assistant.' });
  assert.equal((await tv('/no-such-thing', { key }).catch(() => null)), null, 'an unknown path is plain "Not found." (not JSON)');
});

test('no role picked: the first weather entity that gives an hourly forecast; else one read from its state', async () => {
  const clock = { t: T0 };
  const ha = homeAssistant(clock);
  ha.states = {
    'weather.daily_only': { state: 'cloudy', attributes: { ...METRIC, temperature: 1 } },
    'weather.forecast_home': ha.states['weather.forecast_home'],
  };
  const picked = await hub({ ha, clock, role: null });
  const a = (await picked.weather()).json;
  assert.equal(a.now.temp, -3, 'the one with hours');
  assert.equal(a.fed, 'forecast');
  assert.ok(picked.lines.some((l) => /weather\.forecast_home \(hourly forecast\)/.test(l)));

  const clock2 = { t: T0 };
  const daily = homeAssistant(clock2);
  daily.states = { 'weather.daily_only': { state: 'cloudy', attributes: { ...METRIC, temperature: -1, precipitation: 0.4 } } };
  daily.forecasts = {};
  const d = await hub({ ha: daily, clock: clock2, role: null });
  const b = (await d.weather()).json;
  assert.deepEqual(b.hours, [], 'daily only: no hours');
  assert.equal(b.now.temp, -1);
  assert.equal(b.fed, 'state', 'the log is stepped from the present state');
  assert.equal(b.ground.at, '2026-12-11T14:00:00Z');
});

test('the log starts filled from 7 days of history: frost and ice at once, snow at 0', async () => {
  const clock = { t: T0 };
  const ha = homeAssistant(clock);
  ha.history['weather.forecast_home'] = (from) => [{ state: 'cloudy', attributes: { ...METRIC, temperature: -5 }, last_changed: iso(from), last_updated: iso(from) }];
  const { weather, lines } = await hub({ ha, clock });
  const a = (await weather()).json;
  assert.equal(a.fed, 'forecast');
  assert.equal(a.ground.at, '2026-12-11T14:00:00Z');
  assert.equal(a.ground.since, '2026-12-04T00:00:00Z');
  assert.equal(a.ground.rules, RULES);
  assert.equal(a.ground.snow, 0, 'the history has no amounts');
  assert.equal(a.ground.frost, 1);
  assert.equal(a.ground.ice, 1, 'a week at -5 °C froze the stream');
  assert.equal(a.ground.past.length, 24);
  assert.ok(lines.some((l) => /started from 169 hour\(s\) of Home Assistant's history/.test(l)));
});

test('with two days of history, the log starts two days back; with none or a broken one, this hour', async () => {
  const clock = { t: T0 };
  const ha = homeAssistant(clock);
  ha.history['weather.forecast_home'] = () => [{ state: 'cloudy', attributes: { ...METRIC, temperature: -1 }, last_changed: iso(T0 - 48 * HOUR - 600_000) }];
  assert.equal((await (await hub({ ha, clock })).weather()).json.ground.since, '2026-12-09T00:00:00Z');

  for (const history of [() => [], 'broken']) {
    const c = { t: T0 };
    const none = homeAssistant(c);
    none.history['weather.forecast_home'] = history;
    const h = await hub({ ha: none, clock: c });
    const a = (await h.weather()).json;
    assert.equal(a.ground.at, '2026-12-11T14:00:00Z', 'from the forecast\'s own hour');
    assert.equal(a.ground.since, '2026-12-11T00:00:00Z');
    assert.equal(a.ground.ice, 0);
  }
});

test('the log goes on while no TV asks, is kept across a restart, and is dropped after 7 days unasked', async () => {
  const first = await hub();
  await first.weather();
  first.clock.t = T0 + 3 * HOUR;
  await first.h.weather.tick();
  const again = await hub({ ha: first.ha, clock: first.clock, data: first.data });
  const a = (await again.weather()).json;
  assert.equal(a.ground.at, '2026-12-11T17:00:00Z', 'stepped while no TV asked, and read back after the restart');
  assert.ok(a.ground.snow > 1, 'three hours of 0.5 mm at -2 °C');
  assert.ok(existsSync(join(first.data, 'ground.json')));

  again.clock.t = T0 + 8 * 24 * HOUR;
  await again.h.weather.tick();
  assert.ok(!existsSync(join(first.data, 'ground.json')), 'dropped');
  assert.ok(again.lines.some((l) => /7 days: the log is dropped/.test(l)));
});

test('an ask is answered from memory: Home Assistant is read once a minute, not per TV', async () => {
  const { weather, ha, clock } = await hub();
  await weather();
  const before = ha.calls.length;
  for (let i = 0; i < 5; i++) await weather();
  clock.t += 30_000;
  await weather();
  assert.equal(ha.calls.length, before, 'nothing new within the minute');
  clock.t += 31_000;
  await weather();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(ha.calls.slice(before), ['GET /core/api/states/weather.forecast_home']);
});

test('the entity unavailable: 200, now all null, the old hours, the ground kept', async () => {
  const { weather, ha, clock } = await hub();
  await weather();
  ha.states['weather.forecast_home'] = { state: 'unavailable', attributes: { friendly_name: 'Home' } };
  ha.forecasts = {};
  clock.t += 2 * HOUR;
  await weather();
  await new Promise((r) => setTimeout(r, 50));
  const a = (await weather()).json;
  assert.deepEqual(a.now, { condition: null, temp: null, wind: null, cloud: null });
  assert.equal(a.hours[0].t, '2026-12-11T16:00:00Z', 'the hours kept, from this hour');
  assert.equal(a.updated, '2026-12-11T14:20:00Z', 'unchanged: they are old');
  assert.equal(a.ground.at, '2026-12-11T16:00:00Z');
  assert.equal(a.fed, 'forecast');
});

test('Home Assistant away: 502 when the hub has nothing yet; else the last answer, stale', async () => {
  const clock = { t: T0 };
  const ha = homeAssistant(clock);
  const h = await hub({ ha, clock });
  ha.up = false;
  const fresh = await hub({ ha, clock, role: null });
  const r = await fresh.weather();
  assert.equal(r.status, 502);
  assert.match(r.json.problem, /did not answer/);

  ha.up = true;
  await h.weather();
  ha.up = false;
  clock.t += 2 * 60_000;
  await h.weather();
  await new Promise((r2) => setTimeout(r2, 50));
  const a = (await h.weather()).json;
  assert.equal(a.stale, true);
  assert.equal(a.now.temp, -3);
  assert.ok(a.ground);
});
