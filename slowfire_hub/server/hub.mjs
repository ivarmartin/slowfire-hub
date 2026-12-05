// The hub's two faces, as request handlers (server.mjs gives them their ports; the tests call
// them directly):
//
// - The planner (8099). Home Assistant shows it in its sidebar ("ingress") behind its own login,
//   so only people signed in to Home Assistant as admins reach it. Here the calendar is changed,
//   TVs are approved and removed, and the Home Assistant entities for the TVs are picked.
// - The feed (8765), open on the home network. Anyone can ask whether this is a hub (/health) and
//   ask to pair (/pair). With its key a paired TV reads the calendar and story files, and reads or
//   presses the Home Assistant entities picked for it (/ha/…). Until "Only paired TVs" is
//   switched on in the planner, the calendar and story files stay open without a key, as before
//   0.5.0. A key that is wrong or removed always gets 401, so the TV knows to pair again.
//
// Everything kept is in the data folder (HUB_DATA; /data in the add-on, in Home Assistant's
// backups): plan.json (and plan.previous.json), tv.json (what a TV last said), devices.json (the
// paired TVs: names and the sha256 of each key, never the keys), bridge.json (the picked
// entities, "Only paired TVs", the hub's name), and app/ (the preview's app, left out of backups).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { clean } from '../web/planner/plan.mjs'; // (shared with the planner page)
import { BUTTONS, ROLES, Unreachable, fits } from './bridge.mjs';
import { createPairing } from './pairing.mjs';

export const API = 1; // the pairing contract's version, in /health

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
 * @param {object} o
 * @param {string} o.data the data folder
 * @param {string} o.web the web folder (planner, catalogue, story files)
 * @param {string} o.version the hub's version (config.yaml)
 * @param {object | null} o.updater the preview's app (builds.mjs), or null
 * @param {object} o.bridge Home Assistant (bridge.mjs)
 * @param {(line: string) => void} [o.log]
 */
export function createHub({ data, web, version, updater = null, bridge, log = (line) => console.log(`${new Date().toISOString()} ${line}`) }) {
  mkdirSync(data, { recursive: true });
  const PLAN = join(data, 'plan.json');
  const SEEN = join(data, 'tv.json');
  const SETTINGS = join(data, 'bridge.json');
  const STORY_FILES = join(web, 'story-files.json');
  const catalogue = JSON.parse(readFileSync(join(web, 'stories.json'), 'utf8'));
  const pairing = createPairing({ file: join(data, 'devices.json'), log });

  // What a TV said when it last asked for the calendar: its app version and the stories it knows
  // (so the planner can warn when a booking needs a newer app).
  let seen = null;
  try {
    seen = JSON.parse(readFileSync(SEEN, 'utf8'));
  } catch {
    // Not seen yet.
  }

  // The bridge's settings: which entity plays each role, "Only paired TVs", the hub's name.
  let settings = { roles: {}, pairedOnly: false, name: 'Home' };
  try {
    const saved = JSON.parse(readFileSync(SETTINGS, 'utf8'));
    for (const [role, entity] of Object.entries(saved.roles ?? {})) if (fits(role, entity)) settings.roles[role] = entity;
    settings.pairedOnly = saved.pairedOnly === true;
    settings.name = plainName(saved.name, 30) || 'Home';
  } catch {
    // Defaults.
  }
  const saveSettings = () => {
    writeFileSync(SETTINGS + '.new', JSON.stringify(settings, null, 2) + '\n');
    renameSync(SETTINGS + '.new', SETTINGS);
  };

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
      if (problems.length) return json(response, 400, { problems });
      savePlan(plan);
      log(`calendar saved: ${plan.bookings.length} booking(s)`);
      return json(response, 200, plan);
    }

    // TVs: waiting to pair (without their codes: the admin types the one on the TV), and paired.
    if (path === '/api/tvs' && method === 'GET') {
      return json(response, 200, { waiting: pairing.waiting(), devices: pairing.devices(), pairedOnly: settings.pairedOnly });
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

    // Home Assistant for the TVs: which entity plays each role; "Only paired TVs"; the hub's name.
    if (path === '/api/bridge' && method === 'GET') {
      return json(response, 200, { ...settings, available: bridge.available() });
    }
    if (path === '/api/bridge' && method === 'PUT') {
      const sent = await body(request, 10_000);
      if (!sent || typeof sent !== 'object') return json(response, 400, { problems: ['That was not a setting.'] });
      const next = { roles: { ...settings.roles }, pairedOnly: settings.pairedOnly, name: settings.name };
      const problems = [];
      for (const [role, entity] of Object.entries(sent.roles ?? {})) {
        if (!Object.hasOwn(ROLES, role)) problems.push(`There is no role "${role}".`);
        else if (entity === null || entity === '') delete next.roles[role];
        else if (fits(role, entity)) next.roles[role] = entity;
        else problems.push(`${entity} cannot be the ${role}: it must be a ${ROLES[role]}.`);
      }
      if ('pairedOnly' in sent) next.pairedOnly = sent.pairedOnly === true;
      if ('name' in sent) next.name = plainName(sent.name, 30) || 'Home';
      if (problems.length) return json(response, 400, { problems });
      settings = next;
      saveSettings();
      return json(response, 200, { ...settings, available: bridge.available() });
    }
    if (path === '/api/ha/entities' && method === 'GET') {
      const role = url.searchParams.get('role');
      if (!Object.hasOwn(ROLES, role)) return json(response, 404, { problems: ['No such role.'] });
      try {
        return json(response, 200, await bridge.entities(ROLES[role]));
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
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
  };
  const NO_KEY = { ...OPEN, 'WWW-Authenticate': 'Bearer' };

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
      const answer = pairing.ask(sent ?? {});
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
    const calendarOpen = device || !settings.pairedOnly;

    if (path === '/plan.json' && method === 'GET') {
      if (!calendarOpen) return json(response, 401, { problem: 'Only paired TVs may read the calendar.' }, NO_KEY);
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
        updater?.want(app); // (fetched in the background if new; this answer does not wait)
      }
      return json(response, 200, readPlan(), OPEN);
    }
    if ((path === '/stories.json' || path === '/story-files.json') && method === 'GET') {
      if (!calendarOpen) return json(response, 401, { problem: 'Only paired TVs may read the stories.' }, NO_KEY);
      if (path === '/stories.json') return json(response, 200, catalogue, OPEN);
      try {
        return send(response, 200, readFileSync(STORY_FILES), TYPES['.json'], OPEN);
      } catch {
        return json(response, 200, [], OPEN);
      }
    }

    // Home Assistant, for paired TVs only: the entity picked for a role, nothing else.
    const ha = /^\/ha\/(state|press)\/([a-z]{1,20})$/.exec(path);
    if (ha) {
      const [, action, role] = ha;
      if ((action === 'state' && method !== 'GET') || (action === 'press' && method !== 'POST')) {
        return send(response, 405, 'Not allowed.', undefined, OPEN);
      }
      if (!device) return json(response, 401, { problem: 'Pair this TV first.' }, NO_KEY);
      const entity = settings.roles[role];
      if (!entity || (action === 'press' && !BUTTONS.includes(role))) {
        return json(response, 404, { problem: `Nothing is picked for "${role}" in the planner.` }, OPEN);
      }
      try {
        if (action === 'state') return json(response, 200, await bridge.state(entity), OPEN);
        if (!(await bridge.press(entity))) return json(response, 429, { problem: 'Pressed a moment ago.' }, OPEN);
        return send(response, 204, '', undefined, OPEN);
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

  return { planner: guard(planner), feed: guard(feed), pairing, settings: () => settings };
}
