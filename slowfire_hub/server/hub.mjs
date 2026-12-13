// The hub's two faces, as request handlers (server.mjs gives them their ports; the tests call
// them directly):
//
// - The panel (8099). Home Assistant shows it in its sidebar ("ingress") behind its own login,
//   so only people signed in to Home Assistant as admins reach it. Here TVs are approved and
//   removed, and the Home Assistant entities and buttons for the TVs are picked. (0.9.0: the
//   calendar is no longer here: it is made in the Slowfire Companion app and kept on each TV.)
// - The feed (8765), open on the home network. Anyone can ask whether this is a hub (/health) and
//   ask to pair (/pair). With its key a paired TV shares the one fire the hub keeps (/fire:
//   fire.mjs), and reads Home Assistant's weather (/weather.json: weather.mjs) and the entities
//   picked for it (/ha/state/…). Without a key nothing else is answered. A key that is wrong or
//   removed always gets 401, so the TV knows to pair again.
//
// Everything kept is in the data folder (HUB_DATA; /data in the add-on, in Home Assistant's
// backups): devices.json (the paired TVs: names, app versions, and the sha256 of each key, never
// the keys), bridge.json (the picked entities and buttons, the hub's name), fire.json (the fire)
// and ground.json (the ground log kept with Home Assistant's weather: weather.mjs). Files an
// older hub kept (plan.json, plan.previous.json, tv.json, app/) are left alone and never read.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { ROLES, Unreachable, fits, isEntity } from './bridge.mjs';
import { TV_KINDS, createFire } from './fire.mjs';
import { createGlow, glowOf } from './glow.mjs';
import { createTold, toldOf } from './told.mjs';
import { ACTIONS, BUTTON_DOMAINS } from './ha-events.mjs';
import { createPairing } from './pairing.mjs';
import { createWeather } from './weather.mjs';

export const API = 2; // the pairing contract's version, in /health
/**
 * Who may reach the panel: Home Assistant's ingress proxy (it lets only signed-in admins
 * through), and this machine itself (for working on the hub). Anything else on the add-ons'
 * network, another add-on say, is refused.
 */
export const PLANNER_FROM = ['172.30.32.2', '127.0.0.1', '::1'];
/** An address as plain text: "::ffff:172.30.32.2" is 172.30.32.2. */
export const addressOf = (request) => String(request.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
const POSTS_PER_SECOND = 5; // to the fire, per TV

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const send = (response, status, body, type = 'text/plain; charset=utf-8', more = {}) => {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...more });
  response.end(body);
};
const json = (response, status, value, more) => send(response, status, JSON.stringify(value), TYPES['.json'], more);

/** A request's JSON body (at most `max` bytes); undefined if it is not JSON. */
const body = (request, max) =>
  new Promise((resolve) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      text += chunk;
      if (text.length > max) {
        resolve(undefined);
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(undefined);
      }
    });
    request.on('error', () => resolve(undefined));
  });

const plainName = (text, max) =>
  String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .slice(0, max)
    .trim();

/**
 * A button for the fire, as the planner sends it: { entity, action } (pressed / turned on), or for
 * an event entity { entity, actions: { <event_type>: action } }. Returns the clean button, or
 * { problem }.
 */
function button(sent) {
  const entity = sent?.entity;
  if (!isEntity(entity) || !BUTTON_DOMAINS.includes(entity.split('.')[0])) {
    return { problem: `${String(entity).slice(0, 80)} cannot be a button (an input_button, button, event or binary_sensor).` };
  }
  if (entity.startsWith('event.')) {
    const actions = {};
    for (const [type, action] of Object.entries(sent.actions ?? {})) {
      if (!/^[a-z0-9_]{1,40}$/.test(type)) return { problem: `"${String(type).slice(0, 40)}" is not an event type.` };
      if (action === null || action === '' || action === 'nothing') continue;
      if (!ACTIONS.includes(action)) return { problem: `"${action}" is not something a button can do.` };
      actions[type] = action;
    }
    return { entity, actions };
  }
  if (!ACTIONS.includes(sent.action)) return { problem: `Choose what ${entity} does: log, surprise or water.` };
  return { entity, action: sent.action };
}

/**
 * @param {object} o
 * @param {string} o.data the data folder
 * @param {string} o.web the web folder (the panel's page)
 * @param {string} o.version the hub's version (config.yaml)
 * @param {object} o.bridge reading Home Assistant (bridge.mjs)
 * @param {(hub: { buttons: () => object[], act: Function }) => object} [o.listen] starts listening
 *   to Home Assistant (ha-events.mjs); returns { status(), lastPressed(entity) }
 * @param {() => string} [o.sensors] how the sensors in Home Assistant are doing (sensors.mjs):
 *   off, none (no broker), connecting or connected
 * @param {(happening: object) => void} [o.moment] each thing that happens to the fire (for Home
 *   Assistant's event entity: sensors.mjs)
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export function createHub({
  data,
  web,
  version,
  bridge,
  listen = () => ({ status: () => 'off', lastPressed: () => null }),
  sensors = () => 'off',
  moment = () => {},
  now = Date.now,
  log = (line) => console.log(`${new Date().toISOString()} ${line}`),
}) {
  mkdirSync(data, { recursive: true });
  const SETTINGS = join(data, 'bridge.json');
  const pairing = createPairing({ file: join(data, 'devices.json'), log });
  const fire = createFire({ file: join(data, 'fire.json'), now });
  const glow = createGlow({ now });
  const told = createTold({ kindOf: fire.kindOf, now });

  // The bridge's settings: which entity plays each role, the fire's buttons, the hub's name.
  // (A "pairedOnly" kept from 0.5.0–0.5.1 is ignored: the calendar always needs a key now.)
  let settings = { roles: {}, buttons: [], name: 'Home' };
  try {
    const saved = JSON.parse(readFileSync(SETTINGS, 'utf8'));
    for (const [role, entity] of Object.entries(saved.roles ?? {})) if (fits(role, entity)) settings.roles[role] = entity;
    settings.buttons = (Array.isArray(saved.buttons) ? saved.buttons : []).map(button).filter((b) => !b.problem);
    settings.name = plainName(saved.name, 30) || 'Home';
  } catch {
    // Defaults.
  }
  // Home Assistant's weather and the ground log, for TVs that chose it (/weather.json).
  const weather = createWeather({ bridge, role: () => settings.roles.weather ?? null, file: join(data, 'ground.json'), now, log });
  const saveSettings = () => {
    writeFileSync(SETTINGS + '.new', JSON.stringify(settings, null, 2) + '\n');
    renameSync(SETTINGS + '.new', SETTINGS);
  };

  /**
   * Home Assistant makes something happen (a button, an automation's event, or one of the hub's
   * own MQTT entities): the fire's log, surprise, water and shows, and the triggers (a message, a
   * gift, a story). Returns { happening } or { problem } (said in the log).
   */
  function happen(kind, from, { entity, name, text, part } = {}) {
    let h = null;
    let problem = null;
    if (TV_KINDS.includes(kind)) {
      h = fire.act(kind, { from, name, source: entity });
      if (!h) problem = 'A show needs a name (a word, a to z).';
    } else {
      const done = fire.trigger(kind, { from, name, text, part, source: entity });
      h = done.happening ?? null;
      problem = done.problem ?? null;
    }
    if (problem) {
      log(`not done: ${kind}, from ${entity ?? from}: ${problem}`);
      return { problem };
    }
    moment(h);
    // (A message's words are not logged: only that one came.)
    log(`the fire: ${kind}${h.result ? ` (${h.result})` : ''}${h.name ? ` "${h.name}"` : ''}${h.part ? ` (${h.part})` : ''}, from ${entity ?? from}`);
    return { happening: h };
  }
  const events = listen({ buttons: () => settings.buttons, act: happen });

  /** A file under web/ (or another folder), never outside it. */
  function file(response, path, root = web) {
    let wanted;
    try {
      wanted = normalize(join(root, decodeURIComponent(path)));
    } catch {
      return send(response, 400, 'No.');
    }
    if (wanted !== root && !wanted.startsWith(root + sep)) return send(response, 403, 'No.');
    try {
      send(response, 200, readFileSync(wanted), TYPES[extname(wanted)] ?? 'application/octet-stream');
    } catch {
      send(response, 404, 'Not found.');
    }
  }

  // ---- The panel (through Home Assistant only) ----
  async function planner(request, response) {
    if (!PLANNER_FROM.includes(addressOf(request))) return send(response, 403, 'Open the Slowfire Hub panel through Home Assistant.');
    // Home Assistant passes the page on under its own address; the path that reaches us is ours.
    const url = new URL(request.url ?? '/', 'http://hub');
    const path = url.pathname.replace(/\/{2,}/g, '/');
    const method = request.method;
    // Changes come as JSON only: a page elsewhere cannot send that to us without asking first,
    // and we never say yes (no CORS on this port).
    if ((method === 'PUT' || method === 'POST') && !/^application\/json\b/.test(request.headers['content-type'] ?? '')) {
      return json(response, 415, { problems: ['Send JSON.'] });
    }

    // TVs: waiting to pair (without their codes: the admin types the one on the TV), and paired.
    if (path === '/api/tvs' && method === 'GET') {
      return json(response, 200, { waiting: pairing.waiting(), devices: pairing.devices() });
    }
    if (path === '/api/tvs/approve' && method === 'POST') {
      const sent = await body(request, 1000);
      const answer = pairing.approve(sent?.code);
      if (answer.locked) {
        return json(response, 429, { problems: [`Too many wrong codes. Try again in ${Math.ceil(answer.locked / 60)} minute(s).`] });
      }
      if (answer.wrong) return json(response, 400, { problems: ['No TV is showing that code. Check the number on the TV.'] });
      return json(response, 200, answer.device);
    }
    if (path === '/api/tvs/deny' && method === 'POST') {
      const sent = await body(request, 1000);
      return pairing.deny(sent?.request) ? json(response, 200, {}) : json(response, 404, { problems: ['That request has gone.'] });
    }
    const tv = /^\/api\/tvs\/([A-Za-z0-9_-]{1,40})$/.exec(path);
    if (tv && method === 'PUT') {
      const sent = await body(request, 1000);
      const renamed = pairing.rename(tv[1], sent?.name);
      return renamed ? json(response, 200, renamed) : json(response, 400, { problems: ['Give the TV a name.'] });
    }
    if (tv && method === 'DELETE') {
      return pairing.remove(tv[1]) ? json(response, 200, {}) : json(response, 404, { problems: ['No such TV.'] });
    }

    // Home Assistant for the TVs: which entity plays each role; the fire's buttons; the hub's
    // name.
    const bridgeView = () => ({
      ...settings,
      buttons: settings.buttons.map((b) => ({ ...b, lastPressed: events.lastPressed(b.entity) })),
      available: bridge.available(),
      connection: events.status(),
      sensors: sensors(),
    });
    if (path === '/api/bridge' && method === 'GET') return json(response, 200, bridgeView());
    if (path === '/api/bridge' && method === 'PUT') {
      const sent = await body(request, 10_000);
      if (!sent || typeof sent !== 'object') return json(response, 400, { problems: ['That was not a setting.'] });
      const next = { roles: { ...settings.roles }, buttons: settings.buttons, name: settings.name };
      const problems = [];
      for (const [role, entity] of Object.entries(sent.roles ?? {})) {
        if (!Object.hasOwn(ROLES, role)) problems.push(`There is no role "${role}".`);
        else if (entity === null || entity === '') delete next.roles[role];
        else if (fits(role, entity)) next.roles[role] = entity;
        else problems.push(`${entity} cannot be the ${role}: it must be a ${ROLES[role]}.`);
      }
      if ('buttons' in sent) {
        if (!Array.isArray(sent.buttons) || sent.buttons.length > 20) problems.push('Up to 20 buttons.');
        else {
          next.buttons = sent.buttons.map(button);
          problems.push(...next.buttons.filter((b) => b.problem).map((b) => b.problem));
          if (new Set(next.buttons.map((b) => b.entity)).size < next.buttons.length) problems.push('A button is listed twice.');
        }
      }
      if ('name' in sent) next.name = plainName(sent.name, 30) || 'Home';
      if (problems.length) return json(response, 400, { problems });
      settings = next;
      saveSettings();
      return json(response, 200, bridgeView());
    }
    if (path === '/api/fire' && method === 'GET') return json(response, 200, fire.view(url.searchParams.get('since') ?? 0, true));
    if (path === '/api/ha/entities' && method === 'GET') {
      // For a role's picker (?role=weather), or for the fire's buttons (?buttons).
      const role = url.searchParams.get('role');
      const domains = url.searchParams.has('buttons') ? BUTTON_DOMAINS : Object.hasOwn(ROLES, role) ? [ROLES[role]] : null;
      if (!domains) return json(response, 404, { problems: ['No such role.'] });
      try {
        return json(response, 200, await bridge.entities(domains));
      } catch (error) {
        return json(response, 502, { problems: [error.message] });
      }
    }
    if (path === '/api/ha/state' && method === 'GET') {
      // The panel's test button: the state of an entity that could play the role.
      const role = url.searchParams.get('role');
      const entity = url.searchParams.get('entity');
      if (!fits(role, entity)) return json(response, 400, { problems: ['That entity cannot play that role.'] });
      try {
        return json(response, 200, await bridge.state(entity));
      } catch (error) {
        return json(response, 502, { problems: [error.message] });
      }
    }

    if (method !== 'GET') return send(response, 405, 'Not allowed.');
    if (path === '/' || path === '/index.html') return file(response, 'planner/index.html');
    if (path.startsWith('/planner/')) return file(response, path.slice(1));
    send(response, 404, 'Not found.');
  }

  // ---- The feed (TVs on the home network) ----
  const OPEN = { 'Access-Control-Allow-Origin': '*' };
  const PREFLIGHT = {
    ...OPEN,
    // (X-Slowfire-Build-Key: a TV from before 0.9.0 sends it with /plan.json. It is still allowed,
    // or the browser would refuse that ask; the hub reads it no more.)
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Slowfire-Build-Key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
  };
  const NO_KEY = { ...OPEN, 'WWW-Authenticate': 'Bearer' };

  // At most POSTS_PER_SECOND posts to the fire per TV.
  const posts = new Map(); // device id -> times (ms) in the last second
  const postAllowed = (id) => {
    const t = now();
    const recent = (posts.get(id) ?? []).filter((at) => t - at < 1000);
    if (recent.length >= POSTS_PER_SECOND) return false;
    recent.push(t);
    posts.set(id, recent);
    return true;
  };

  async function feed(request, response) {
    const method = request.method;
    // The TV's app runs from its own origin and sends its key in a header, so the browser asks
    // first (a "preflight").
    if (method === 'OPTIONS') return send(response, 204, '', undefined, PREFLIGHT);
    const url = new URL(request.url ?? '/', 'http://hub');
    const path = url.pathname;

    // Open: is this a hub; may I pair.
    if ((path === '/' || path === '/health') && method === 'GET') {
      return json(response, 200, { hub: 'slowfire', ok: true, version, api: API, name: settings.name }, OPEN);
    }
    if (path === '/pair' && method === 'POST') {
      const sent = await body(request, 2000);
      const answer = pairing.ask(sent ?? {}, addressOf(request));
      if (!answer) return json(response, 429, { problem: 'Three TVs are waiting to pair already. Try again in a few minutes.' }, OPEN);
      return json(response, 200, answer, OPEN);
    }
    const asked = /^\/pair\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (asked && method === 'GET') {
      const answer = pairing.poll(asked[1]);
      return answer ? json(response, 200, answer, OPEN) : json(response, 404, { problem: 'No such request.' }, OPEN);
    }

    // With a key. A key that is sent but not (or no longer) paired: 401, everywhere.
    let device = null;
    const auth = request.headers.authorization;
    if (auth !== undefined) {
      device = pairing.check(/^Bearer ([A-Za-z0-9_-]+)$/.exec(auth)?.[1]);
      if (!device) return json(response, 401, { problem: 'This TV is not paired (any more). Pair it again.' }, NO_KEY);
    }

    // A paired TV says which app it is as it asks (?app=…): the panel shows it, and when the TV
    // was last seen.
    if (device) pairing.seen(device, url.searchParams.get('app'));

    // The calendar left the hub in 0.9.0 (it is made in the Companion app and kept on each TV).
    // A TV from before that (0.43) still asks: it gets an empty calendar, so it goes on with its
    // own, without a fault.
    if (path === '/plan.json' && method === 'GET') {
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      return json(response, 200, { bookings: [] }, OPEN);
    }

    // The fire, for paired TVs: how it is, and what happened since the TV last asked.
    if (path === '/fire' && method === 'GET') {
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      // (A TV that sends how its fire looks, for lights in Home Assistant: glow.mjs.)
      glow.report(device.id, glowOf(url.searchParams));
      // (And what it did with Home Assistant's messages and story asks: told.mjs. Each counts once, never with words.)
      for (const { seq, result, about } of told.report(device.id, toldOf(url.searchParams))) moment({ kind: 'told', from: 'tv', seq, result, about, tv: device.name });
      return json(response, 200, fire.view(url.searchParams.get('since')), OPEN);
    }
    const toFire = /^\/fire\/([a-z]{1,20})$/.exec(path);
    if (toFire) {
      if (method !== 'POST') return send(response, 405, 'Not allowed.', undefined, OPEN);
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      const kind = toFire[1];
      if (!TV_KINDS.includes(kind)) return json(response, 404, { problem: `The fire knows no "${kind}".` }, OPEN);
      if (!postAllowed(device.id)) return json(response, 429, { problem: 'Too many at once.' }, OPEN);
      const sent = kind === 'show' ? await body(request, 1000) : undefined;
      const h = fire.act(kind, { from: 'tv', name: sent?.name, source: device.name });
      if (!h) return json(response, 400, { problem: 'A show needs a name (a word, a to z).' }, OPEN);
      moment(h);
      const { seq, result, seed, name } = h;
      return json(response, 200, { seq, kind, ...(result ? { result } : {}), ...(seed !== undefined ? { seed } : {}), ...(name ? { name } : {}) }, OPEN);
    }

    // Home Assistant's weather, for a paired TV that chose it: the forecast service's shape, and
    // with ?ground=1 the hub's ground log (contract-hub-pairing, "Home Assistant weather").
    if (path === '/weather.json') {
      if (method !== 'GET') return send(response, 405, 'Not allowed.', undefined, OPEN);
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      const { status, body: answer } = await weather.ask({ withGround: url.searchParams.get('ground') === '1' });
      return json(response, status, answer, OPEN);
    }

    // Home Assistant, for paired TVs only: the entity picked for a role, nothing else.
    const ha = /^\/ha\/state\/([a-z]{1,20})$/.exec(path);
    if (ha) {
      if (method !== 'GET') return send(response, 405, 'Not allowed.', undefined, OPEN);
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      const entity = Object.hasOwn(settings.roles, ha[1]) ? settings.roles[ha[1]] : null;
      if (!entity) return json(response, 404, { problem: `Nothing is picked for "${ha[1]}" in the Slowfire Hub panel.` }, OPEN);
      try {
        return json(response, 200, await bridge.state(entity), OPEN);
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        return json(response, 502, { problem: error.message }, OPEN);
      }
    }
    send(response, 404, 'Not found.', undefined, OPEN);
  }

  /** A handler that never leaves a request hanging when something unexpected throws. */
  const guard = (handler) => (request, response) =>
    handler(request, response).catch((error) => {
      log(`something went wrong: ${error.message}`);
      if (!response.headersSent) send(response, 500, 'Something went wrong.', undefined, OPEN);
      else response.end();
    });

  return { planner: guard(planner), feed: guard(feed), pairing, fire, glow, told, weather, happen, settings: () => settings };
}
