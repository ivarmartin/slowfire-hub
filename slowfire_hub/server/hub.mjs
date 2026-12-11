// The hub's two faces, as request handlers (server.mjs gives them their ports; the tests call
// them directly):
//
// - The planner (8099). Home Assistant shows it in its sidebar ("ingress") behind its own login,
//   so only people signed in to Home Assistant as admins reach it. Here the calendar is changed,
//   TVs are approved and removed, and the Home Assistant entities for the TVs are picked.
// - The feed (8765), open on the home network. Anyone can ask whether this is a hub (/health) and
//   ask to pair (/pair). With its key a paired TV reads the calendar and story files, shares the
//   one fire the hub keeps (/fire: fire.mjs), and reads the Home Assistant entities picked for it
//   (/ha/state/…). Without a key nothing else is answered: the calendar holds names and
//   birthdays (0.5.2: always; the "Only paired TVs" switch is gone). A key that is wrong or
//   removed always gets 401, so the TV knows to pair again.
//
// Everything kept is in the data folder (HUB_DATA; /data in the add-on, in Home Assistant's
// backups): plan.json (and plan.previous.json), tv.json (what a TV last said), devices.json (the
// paired TVs: names and the sha256 of each key, never the keys), bridge.json (the picked
// entities and buttons, the hub's name), fire.json (the fire), ground.json (the ground log kept
// with Home Assistant's weather: weather.mjs), and app/ (the
// preview's app, left out of backups).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { clean, heldBack, planFor } from '../web/planner/plan.mjs'; // (shared with the planner page)
import { ROLES, Unreachable, fits, isEntity } from './bridge.mjs';
import { KINDS, createFire } from './fire.mjs';
import { ACTIONS, BUTTON_DOMAINS } from './ha-events.mjs';
import { createPairing } from './pairing.mjs';
import { createWeather } from './weather.mjs';

export const API = 2; // the pairing contract's version, in /health
/**
 * Who may reach the planner: Home Assistant's ingress proxy (it lets only signed-in admins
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
 * @param {string} o.web the web folder (planner, catalogue, story files)
 * @param {string} o.version the hub's version (config.yaml)
 * @param {object | null} o.updater the preview's app (builds.mjs), or null
 * @param {object} o.bridge reading Home Assistant (bridge.mjs)
 * @param {(hub: { buttons: () => object[], act: Function }) => object} [o.listen] starts listening
 *   to Home Assistant (ha-events.mjs); returns { status(), lastPressed(entity) }
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export function createHub({
  data,
  web,
  version,
  updater = null,
  bridge,
  listen = () => ({ status: () => 'off', lastPressed: () => null }),
  now = Date.now,
  log = (line) => console.log(`${new Date().toISOString()} ${line}`),
}) {
  mkdirSync(data, { recursive: true });
  const PLAN = join(data, 'plan.json');
  const SEEN = join(data, 'tv.json');
  const SETTINGS = join(data, 'bridge.json');
  const STORY_FILES = join(web, 'story-files.json');
  const catalogue = JSON.parse(readFileSync(join(web, 'stories.json'), 'utf8'));
  const pairing = createPairing({ file: join(data, 'devices.json'), log });
  const fire = createFire({ file: join(data, 'fire.json'), now });

  // What a TV said when it last asked for the calendar: its app version and the stories it knows
  // (so the planner can warn when a booking needs a newer app).
  let seen = null;
  try {
    seen = JSON.parse(readFileSync(SEEN, 'utf8'));
  } catch {
    // Not seen yet.
  }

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

  // Home Assistant's buttons and automations act on the fire.
  const events = listen({
    buttons: () => settings.buttons,
    act: (kind, from, { entity, name } = {}) => {
      const h = fire.act(kind, { from, name, source: entity });
      if (h) log(`the fire: ${kind}${h.result ? ` (${h.result})` : ''}${h.name ? ` "${h.name}"` : ''}, from ${entity ?? from}`);
    },
  });

  /** The calendar as saved; an empty one if there is none yet or the file is damaged. */
  function readPlan() {
    try {
      return clean(JSON.parse(readFileSync(PLAN, 'utf8')), catalogue).plan;
    } catch {
      return { bookings: [] };
    }
  }
  function savePlan(plan) {
    if (existsSync(PLAN)) renameSync(PLAN, join(data, 'plan.previous.json'));
    writeFileSync(PLAN, JSON.stringify(plan, null, 2) + '\n');
  }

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

  /**
   * The preview's app: the fetched build, only the files its manifest lists. With none fetched,
   * web/app/ (a local build, for working on the hub; never in the repository).
   */
  function appFile(response, path) {
    const app = updater?.current();
    if (!app) return file(response, `app/${path}`);
    if (path === 'version.json') return json(response, 200, { app: app.version });
    let name;
    try {
      name = decodeURIComponent(path);
    } catch {
      return send(response, 400, 'No.');
    }
    if (path === '' || path === 'index.html') name = app.manifest.entry;
    if (!app.manifest.files.has(name)) return send(response, 404, 'Not found.');
    file(response, name, app.dir);
  }

  // ---- The planner (through Home Assistant only) ----
  async function planner(request, response) {
    if (!PLANNER_FROM.includes(addressOf(request))) return send(response, 403, 'Open the planner through Home Assistant.');
    // Home Assistant passes the page on under its own address; the path that reaches us is ours.
    const url = new URL(request.url ?? '/', 'http://hub');
    const path = url.pathname.replace(/\/{2,}/g, '/');
    const method = request.method;
    // Changes come as JSON only: a page elsewhere cannot send that to us without asking first,
    // and we never say yes (no CORS on this port).
    if ((method === 'PUT' || method === 'POST') && !/^application\/json\b/.test(request.headers['content-type'] ?? '')) {
      return json(response, 415, { problems: ['Send JSON.'] });
    }

    if (path === '/api/plan' && method === 'GET') return json(response, 200, readPlan());
    if (path === '/api/tv' && method === 'GET') return json(response, 200, seen ?? {});
    if (path === '/api/plan' && method === 'PUT') {
      const sent = await body(request, 200_000); // a calendar is a few kilobytes
      if (sent === undefined) return json(response, 400, { problems: ['That was not a calendar.'] });
      const { plan, problems } = clean(sent, catalogue);
      // (holidays are the TV's own now: a booking of one is kept or removed, never added or changed)
      problems.push(...heldBack(plan, readPlan(), catalogue));
      if (problems.length) return json(response, 400, { problems });
      savePlan(plan);
      log(`calendar saved: ${plan.bookings.length} booking(s)`);
      return json(response, 200, plan);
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
      // The planner's test button: the state of an entity that could play the role.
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
    if (path === '/stories.json') return file(response, 'stories.json');
    if (path.startsWith('/planner/')) return file(response, path.slice(1));
    if (path.startsWith('/app/')) return appFile(response, path.slice('/app/'.length));
    send(response, 404, 'Not found.');
  }

  // ---- The feed (TVs on the home network) ----
  const OPEN = { 'Access-Control-Allow-Origin': '*' };
  const PREFLIGHT = {
    ...OPEN,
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

    if (path === '/plan.json' && method === 'GET') {
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      // The TV says which app it is and which stories it knows as it asks (?app=…&stories=…).
      const app = url.searchParams.get('app');
      if (device) pairing.seen(device, app);
      if (app && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(app)) {
        const stories = (url.searchParams.get('stories') ?? '')
          .split(',')
          .filter((id) => /^[a-z][a-z0-9-]{0,39}$/.test(id))
          .slice(0, 100);
        const changed = !seen || seen.app !== app || seen.stories?.join() !== stories.join();
        seen = { app, stories, at: new Date().toISOString() };
        if (changed) writeFileSync(SEEN, JSON.stringify(seen, null, 2) + '\n');
        // The TV may send its app version's build key (contract-hub-pairing): it is handed to
        // the updater and kept nowhere else. Never log it.
        updater?.want(app, request.headers['x-slowfire-build-key']); // (fetched in the background if new; this answer does not wait)
      }
      // A TV whose app books holidays itself gets the calendar without the ones kept for older
      // apps; an older app (or one that does not say) gets them as before, so keeps its Christmas.
      return json(response, 200, planFor(readPlan(), catalogue, app), OPEN);
    }
    if ((path === '/stories.json' || path === '/story-files.json') && method === 'GET') {
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      if (path === '/stories.json') return json(response, 200, catalogue, OPEN);
      try {
        return send(response, 200, readFileSync(STORY_FILES), TYPES['.json'], OPEN);
      } catch {
        return json(response, 200, [], OPEN);
      }
    }

    // The fire, for paired TVs: how it is, and what happened since the TV last asked.
    if (path === '/fire' && method === 'GET') {
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      return json(response, 200, fire.view(url.searchParams.get('since')), OPEN);
    }
    const toFire = /^\/fire\/([a-z]{1,20})$/.exec(path);
    if (toFire) {
      if (method !== 'POST') return send(response, 405, 'Not allowed.', undefined, OPEN);
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      const kind = toFire[1];
      if (!KINDS.includes(kind)) return json(response, 404, { problem: `The fire knows no "${kind}".` }, OPEN);
      if (!postAllowed(device.id)) return json(response, 429, { problem: 'Too many at once.' }, OPEN);
      const sent = kind === 'show' ? await body(request, 1000) : undefined;
      const h = fire.act(kind, { from: 'tv', name: sent?.name, source: device.name });
      if (!h) return json(response, 400, { problem: 'A show needs a name (a word, a to z).' }, OPEN);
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
      if (!entity) return json(response, 404, { problem: `Nothing is picked for "${ha[1]}" in the planner.` }, OPEN);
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

  return { planner: guard(planner), feed: guard(feed), pairing, fire, weather, settings: () => settings };
}
