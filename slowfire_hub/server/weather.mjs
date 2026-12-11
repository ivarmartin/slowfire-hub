// Home Assistant's weather for paired TVs (contract-hub-pairing.md, "Home Assistant weather",
// 11 Dec 2026): GET /weather.json, in our weather service's forecast shape, so the TV reads it
// as it reads the service.
//
// - The entity: the weather role's if one is picked in the planner, else the first weather.*
//   that gives an hourly forecast (else the first weather.* there is, read from its present
//   state only).
// - The answer is always made from what the hub has in memory: a TV's ask never waits for Home
//   Assistant (except the very first, when there is nothing yet). The hub reads the entity's
//   state about once a minute and its hourly forecast about every 15 minutes, while TVs ask.
// - The ground log (snow lying, frost, the stream's ice), with slowfire's own rules (ground.mjs,
//   a checked copy of src/ground.ts): kept while some TV has asked with ?ground=1 in the last 7
//   days, stepped every hour also while every TV is off. When it starts, it is filled from the
//   recorder's history of the last 7 days (the temperature: frost and ice are right from the
//   first answer; snow starts at 0, as the history has no amounts). Kept in data/ground.json.
//
// Units are the hub's to turn: °C, m/s, mm in the hour, cloud in %. A unit it does not know
// gives null, never a guess. Nothing of the place, the entity or Home Assistant is ever sent.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Unreachable } from './bridge.mjs';
import { HOUR, KEEP_HOURS, RULES, emptyLog, groundOut, learn, readLog } from './ground.mjs';

const MINUTE = 60_000;
const DAY = 24 * HOUR;
/** How long a TV's ?ground=1 keeps the log going after its last ask. */
export const KEEP_ASKED = 7 * DAY;
/** How long after any ask the hub keeps reading Home Assistant (a TV asks about once a minute). */
const BUSY = 10 * MINUTE;
const STATE_EVERY = MINUTE;
const FORECAST_EVERY = 15 * MINUTE;
/** How often an entity read from its state alone is tried for a forecast again, and an unset role looked for. */
const PICK_EVERY = HOUR;
const MOST_HOURS = 48;
const CANDIDATES = 5; // weather.* entities tried for an hourly forecast, at most

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const hourOf = (ms) => Math.floor(ms / HOUR) * HOUR;
const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;
const number = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const gone = (state) => state === 'unavailable' || state === 'unknown';

// ---- Units (as the entity says them: temperature_unit, wind_speed_unit, precipitation_unit) ----
export function celsius(value, unit) {
  const n = number(value);
  if (n === null) return null;
  if (unit === '°C') return round(n, 1);
  if (unit === '°F') return round(((n - 32) * 5) / 9, 1);
  if (unit === 'K') return round(n - 273.15, 1);
  return null;
}
const SPEEDS = { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, kn: 0.514444, 'ft/s': 0.3048 };
export function metresPerSecond(value, unit) {
  const n = number(value);
  return n === null || !Object.hasOwn(SPEEDS, unit) ? null : round(n * SPEEDS[unit], 1);
}
const DEPTHS = { mm: 1, cm: 10, in: 25.4 };
export function millimetres(value, unit) {
  const n = number(value);
  return n === null || !Object.hasOwn(DEPTHS, unit) ? null : round(Math.max(0, n * DEPTHS[unit]), 2);
}
const percent = (value) => {
  const n = number(value);
  return n === null ? null : Math.round(Math.min(100, Math.max(0, n)));
};
/** Home Assistant's word for the sky, as it gives it (sunny, snowy, …); null if it is none. */
const word = (value) => (typeof value === 'string' && /^[a-z][a-z-]{0,29}$/.test(value) && !gone(value) ? value : null);

/** The present weather from the entity's state. All null while it is unavailable or unknown. */
export function nowOf(entityState) {
  const a = entityState?.attributes ?? {};
  if (!entityState || gone(entityState.state)) return { condition: null, temp: null, wind: null, cloud: null };
  return {
    condition: word(entityState.state),
    temp: celsius(a.temperature, a.temperature_unit),
    wind: metresPerSecond(a.wind_speed, a.wind_speed_unit),
    cloud: percent(a.cloud_coverage),
  };
}

/** Home Assistant's hourly forecast as the contract's hours: from this hour, whole UTC hours, at most 48. */
export function hoursOf(list, attributes, at) {
  const units = attributes ?? {};
  const from = hourOf(at);
  const byHour = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const t = Date.parse(f?.datetime);
    if (!Number.isFinite(t) || hourOf(t) < from || byHour.has(hourOf(t))) continue;
    byHour.set(hourOf(t), {
      t: iso(hourOf(t)),
      condition: word(f.condition),
      temp: celsius(f.temperature, units.temperature_unit),
      cloud: percent(f.cloud_coverage),
      wind: metresPerSecond(f.wind_speed, units.wind_speed_unit),
      precip: millimetres(f.precipitation, units.precipitation_unit),
    });
  }
  return [...byHour.keys()].sort((a, b) => a - b).slice(0, MOST_HOURS).map((k) => byHour.get(k));
}

/**
 * The recorder's history as hours for the log: each whole hour from the first known temperature
 * up to `at`, with the temperature the entity had as that hour began (precip unknown: null).
 */
export function historyHours(states, at) {
  const points = (Array.isArray(states) ? states : [])
    .map((s) => ({
      t: Date.parse(s.last_updated ?? s.last_changed),
      temp: gone(s.state) ? null : celsius(s.attributes?.temperature, s.attributes?.temperature_unit),
    }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  const hours = {};
  if (!points.length) return hours;
  let i = 0;
  let temp = null;
  for (let h = hourOf(points[0].t) + (points[0].t % HOUR ? HOUR : 0); h <= hourOf(at); h += HOUR) {
    while (i < points.length && points[i].t <= h) temp = points[i++].temp;
    if (temp !== null) hours[String(h)] = { temp, precip: null };
  }
  return hours;
}

/** A new log from the history's hours, stepped up to `at`; an empty log if there are none. */
export function seeded(hours, at) {
  const keys = Object.keys(hours).map(Number).sort((a, b) => a - b);
  const first = keys.find((k) => hours[String(k)].temp !== null && k >= hourOf(at) - KEEP_HOURS * HOUR);
  if (first === undefined) return emptyLog();
  const kept = {};
  for (const k of keys) if (k >= first) kept[String(k)] = hours[String(k)];
  const start = { ground: { at: first, snow: 0, frost: kept[String(first)].temp < 0 ? 1 : 0, ice: 0 }, hours: kept, since: first };
  return learn(start, null, at);
}

/**
 * @param {object} o
 * @param {object} o.bridge reading Home Assistant (bridge.mjs)
 * @param {() => string | null} o.role the entity picked for the weather role, if any
 * @param {string} o.file where the ground log is kept (data/ground.json)
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export function createWeather({ bridge, role, file, now = Date.now, log = () => {} }) {
  // What is read from Home Assistant (memory only).
  let entity = null; // the entity read
  let pickedFor = undefined; // the role's entity when it was picked (a change picks again)
  let pickedAt = -Infinity;
  let fed = 'state'; // 'forecast' when the entity gives hourly forecasts
  let present = null; // nowOf(state), once read
  let presentAt = null;
  let units = {}; // the entity's attributes when last read (its units)
  let credit = null;
  let stale = false;
  let problem = null; // why Home Assistant could not be read, when it could not
  let hours = [];
  let hoursAt = -Infinity;
  let updated = null;
  let lastAsk = null;

  // The ground log (kept in `file`).
  let asked = null; // ms of the last ?ground=1
  let ground = emptyLog();
  let filled = false; // filled from the history (once a log starts)
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8'));
    asked = Number.isFinite(kept.asked) ? kept.asked : null;
    ground = readLog(JSON.stringify(kept.log ?? null));
    filled = kept.filled === true;
  } catch {
    // None yet.
  }
  let savedAt = ground.ground?.at ?? null;
  const save = () => {
    writeFileSync(file + '.new', JSON.stringify({ asked, filled, log: ground }) + '\n');
    renameSync(file + '.new', file);
    savedAt = ground.ground?.at ?? null;
  };
  const drop = () => {
    asked = null;
    ground = emptyLog();
    filled = false;
    rmSync(file, { force: true });
    savedAt = null;
  };

  /** Which entity to read, and whether it gives an hourly forecast. */
  async function pick(t) {
    const picked = role();
    pickedFor = picked;
    pickedAt = t;
    let candidates;
    if (picked) candidates = [picked];
    else {
      const all = await bridge.entities(['weather']);
      candidates = [...all.filter((e) => !gone(e.state)), ...all.filter((e) => gone(e.state))].map((e) => e.entity);
    }
    for (const candidate of candidates.slice(0, CANDIDATES)) {
      try {
        const list = await bridge.forecast(candidate);
        if (entity !== candidate || fed !== 'forecast') log(`weather: reading ${candidate} (hourly forecast)`);
        entity = candidate;
        fed = 'forecast';
        return list;
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
      }
    }
    const fallback = candidates[0] ?? null;
    if (fallback && (entity !== fallback || fed !== 'state')) log(`weather: reading ${fallback} (no hourly forecast: its present state only)`);
    if (!fallback && entity) log('weather: no weather entity in Home Assistant');
    entity = fallback;
    fed = 'state';
    return null;
  }

  function takeHours(list, attributes, t) {
    const next = hoursOf(list, attributes, t);
    if (JSON.stringify(next) !== JSON.stringify(hours)) updated = Math.floor(t / 1000) * 1000; // (whole seconds)
    hours = next;
    hoursAt = t;
  }

  /** The log, up to this hour: started (and filled from the history) if it has to be. */
  async function step(t, attributes) {
    if (!ground.ground && !filled && entity) {
      filled = true;
      try {
        const history = await bridge.history(entity, new Date(hourOf(t) - KEEP_HOURS * HOUR), new Date(t));
        const from = historyHours(history, t);
        ground = seeded(from, t);
        const count = Object.keys(from).length;
        log(`weather: ground log started${count ? ` from ${count} hour(s) of Home Assistant's history` : ' (no history in Home Assistant)'}`);
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        log(`weather: ground log started without history (${error.message})`);
      }
    }
    if (fed === 'forecast' && hours.length) {
      ground = learn(ground, { hours: hours.map((h) => ({ t: h.t, temp: h.temp, precip: h.precip })) }, t);
    } else {
      const a = attributes ?? {};
      const temp = present ? present.temp : null;
      const sample = temp === null ? [] : [{ t: iso(hourOf(t)), temp, precip: millimetres(a.precipitation, a.precipitation_unit) }];
      ground = learn(ground, { hours: sample }, t);
    }
    if ((ground.ground?.at ?? null) !== savedAt) save();
  }

  let running = null;
  /** Read what is due from Home Assistant and step the log. Called each minute and on each ask. */
  function tick() {
    if (running) return running;
    running = (async () => {
      const t = now();
      const wanted = asked !== null && t - asked < KEEP_ASKED;
      if (asked !== null && !wanted) {
        log('weather: no TV has asked for the ground in 7 days: the log is dropped');
        drop();
      }
      const busy = lastAsk !== null && t - lastAsk < BUSY;
      if (!wanted && !busy) return;
      // While TVs ask, Home Assistant is read each minute (and its forecast each 15); while they
      // are all off, once an hour, for the log.
      const due = (at, every) => at === null || (busy ? t - at >= every : hourOf(at) < hourOf(t));
      let fresh = null;
      try {
        const picked = role();
        if (pickedFor !== picked || ((fed === 'state' || !entity) && t - pickedAt >= PICK_EVERY)) fresh = await pick(t);
        problem = null;
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        problem = error.message;
        if (!entity) return;
      }
      if (!entity) return;
      let attributes = null; // read this time
      if (due(presentAt, STATE_EVERY) || fresh) {
        try {
          const state = await bridge.state(entity);
          attributes = state.attributes ?? {};
          units = attributes;
          present = nowOf(state);
          presentAt = t;
          credit = typeof attributes.attribution === 'string' ? attributes.attribution.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || null : null;
          stale = false;
        } catch (error) {
          if (!(error instanceof Unreachable)) throw error;
          stale = present !== null;
          problem = error.message;
        }
      }
      if (fed === 'forecast') {
        if (fresh) takeHours(fresh, units, t);
        else if (due(hoursAt === -Infinity ? null : hoursAt, FORECAST_EVERY)) {
          try {
            takeHours(await bridge.forecast(entity), units, t);
          } catch (error) {
            if (!(error instanceof Unreachable)) throw error;
            hoursAt = t; // tried: again in 15 minutes; the hours kept meanwhile
          }
        }
      }
      if (wanted) await step(t, units);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /**
   * A TV asks (GET /weather.json). Returns { status, body }. With `withGround`, the ground log
   * is kept going (started if there is none) and its ground sent.
   */
  async function ask({ withGround }) {
    const t = now();
    lastAsk = t;
    if (withGround) {
      if (asked === null || t - asked >= KEEP_ASKED) {
        drop();
        asked = t;
        save();
      } else if (t - asked >= HOUR) {
        asked = t;
        save();
      } else asked = t;
    }
    if (present === null && !problem) await tick(); // the very first: nothing to answer from yet
    else
      tick().catch((error) => {
        log(`weather: ${error.message}`);
      });
    if (!entity) {
      if (problem) return { status: 502, body: { problem } };
      return { status: 404, body: { problem: 'No weather is chosen in Home Assistant.' } };
    }
    if (present === null) return { status: 502, body: { problem: problem ?? 'Home Assistant has not answered yet.' } };
    const from = hourOf(t);
    const out = groundOut(ground, RULES);
    return {
      status: 200,
      body: {
        v: 1,
        updated: iso(updated ?? hourOf(presentAt)),
        fed: ground.ground ? fed : 'none',
        now: present,
        hours: fed === 'forecast' ? hours.filter((h) => Date.parse(h.t) >= from) : [],
        ...(withGround && out ? { ground: out } : {}),
        ...(credit ? { credit } : {}),
        ...(stale ? { stale: true } : {}),
      },
    };
  }

  let timer = null;
  return {
    ask,
    tick,
    /** Each minute, whatever the TVs do (the log goes on while they are off). */
    start() {
      timer ??= setInterval(() => tick().catch((error) => log(`weather: ${error.message}`)), MINUTE);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    /** For the planner: what is read, and the log. */
    view: () => ({ entity, fed: ground.ground ? fed : 'none', logging: asked !== null, since: ground.since ?? null, problem }),
  };
}
