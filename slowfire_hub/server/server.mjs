// The Slowfire hub: one small Node program, no packages.
//
// It listens on two ports:
// - 8099, the planner. Home Assistant shows it in its sidebar ("ingress") behind its own login,
//   so only people signed in to Home Assistant as admins reach it. Here the calendar can be
//   changed (PUT api/plan).
// - 8765, the feed. The TV reads the calendar from it (GET /plan.json) and the story files
//   (GET /story-files.json). Read-only: nothing can be changed through this port, and it holds no
//   secrets. (Asking for the calendar, the TV says its app version and the stories it knows; the
//   hub only keeps the latest of that, for the planner's warnings: GET api/tv on the planner.)
//
// The planner's preview is the Slowfire app itself, at app/. The hub fetches it from
// builds.slowfire.tv (the version the TV reports, else the newest) and checks its signature and
// every file before serving it: see builds.mjs. That is the only thing the hub fetches.
//
// The calendar is one file, plan.json, in the data folder (HUB_DATA; /data in the add-on, which
// Home Assistant keeps between updates and includes in its backups). Every save first keeps the
// previous version as plan.previous.json.
import { createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean } from '../web/planner/plan.mjs'; // (shared with the planner page)
import { BASE, createUpdater } from './builds.mjs';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const DATA = process.env.HUB_DATA ?? fileURLToPath(new URL('../../data', import.meta.url));
const PLAN = join(DATA, 'plan.json');
const PLANNER_PORT = Number(process.env.HUB_PLANNER_PORT ?? 8099);
const FEED_PORT = Number(process.env.HUB_FEED_PORT ?? 8765);
const catalogue = JSON.parse(readFileSync(join(WEB, 'stories.json'), 'utf8'));
// Story files (from Slowfire's stories/ folder, copied in by its `pnpm hub`): the TV loads them,
// so new stories need no reinstall of the TV app.
const STORY_FILES = join(WEB, 'story-files.json');
// What the TV said when it last asked for the calendar: its app version and the stories it
// knows (so the planner can warn when a booking needs a newer app). Kept in the data folder.
const SEEN = join(DATA, 'tv.json');
let seen = null;
try {
  seen = JSON.parse(readFileSync(SEEN, 'utf8'));
} catch {
  // Not seen yet.
}

mkdirSync(DATA, { recursive: true });

// The preview's app. (HUB_BUILDS and HUB_BUILDS_KEY point it at a local test server and its key.)
let updater = null;
try {
  const publicKey = createPublicKey(
    readFileSync(process.env.HUB_BUILDS_KEY ?? fileURLToPath(new URL('builds.pub', import.meta.url))),
  );
  updater = createUpdater({ base: process.env.HUB_BUILDS ?? BASE, dir: join(DATA, 'app'), publicKey });
  updater.start(seen?.app); // in the background: the planner and the feed start at once
} catch (error) {
  console.log(`The preview is off: the key for checking builds could not be read (${error.message}).`);
}
/** The calendar as saved; an empty one if there is none yet or the file is damaged. */
function readPlan() {
  try {
    return clean(JSON.parse(readFileSync(PLAN, 'utf8')), catalogue).plan;
  } catch {
    return { bookings: [] };
  }
}
function savePlan(plan) {
  if (existsSync(PLAN)) renameSync(PLAN, join(DATA, 'plan.previous.json'));
  writeFileSync(PLAN, JSON.stringify(plan, null, 2) + '\n');
}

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
const json = (response, status, value, more) =>
  send(response, status, JSON.stringify(value), TYPES['.json'], more);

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

/** A file under web/ (or another folder), never outside it. */
function file(response, path, root = WEB) {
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

// ---- The planner (through Home Assistant only) ----
const planner = createServer((request, response) => {
  // Home Assistant passes the page on under its own address; the path that reaches us is ours.
  const path = new URL(request.url ?? '/', 'http://hub').pathname.replace(/\/{2,}/g, '/');
  if (path === '/api/plan' && request.method === 'GET') return json(response, 200, readPlan());
  if (path === '/api/tv' && request.method === 'GET') return json(response, 200, seen ?? {});
  if (path === '/api/plan' && request.method === 'PUT') {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 200000) request.destroy(); // a calendar is a few kilobytes
    });
    request.on('end', () => {
      let sent;
      try {
        sent = JSON.parse(body);
      } catch {
        return json(response, 400, { problems: ['That was not a calendar.'] });
      }
      const { plan, problems } = clean(sent, catalogue);
      if (problems.length) return json(response, 400, { problems });
      savePlan(plan);
      console.log(`${new Date().toISOString()} calendar saved: ${plan.bookings.length} booking(s)`);
      json(response, 200, plan);
    });
    return;
  }
  if (request.method !== 'GET') return send(response, 405, 'Not allowed.');
  if (path === '/' || path === '/index.html') return file(response, 'planner/index.html');
  if (path === '/stories.json') return file(response, 'stories.json');
  if (path.startsWith('/planner/')) return file(response, path.slice(1));
  if (path.startsWith('/app/')) return appFile(response, path.slice('/app/'.length));
  send(response, 404, 'Not found.');
});

// ---- The feed (the TV, and anything else at home that wants to know) ----
const OPEN = { 'Access-Control-Allow-Origin': '*' };
const feed = createServer((request, response) => {
  if (request.method !== 'GET') return send(response, 405, 'Read-only.', undefined, OPEN);
  const url = new URL(request.url ?? '/', 'http://hub');
  const path = url.pathname;
  if (path === '/plan.json') {
    // The TV says which app it is and which stories it knows as it asks (?app=…&stories=…).
    const app = url.searchParams.get('app');
    if (app && /^\d+\.\d+\.\d+$/.test(app)) {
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
  if (path === '/stories.json') return json(response, 200, catalogue, OPEN);
  if (path === '/story-files.json') {
    try {
      return send(response, 200, readFileSync(STORY_FILES), TYPES['.json'], OPEN);
    } catch {
      return json(response, 200, [], OPEN);
    }
  }
  if (path === '/' || path === '/health') return json(response, 200, { hub: 'slowfire', ok: true }, OPEN);
  send(response, 404, 'Not found.', undefined, OPEN);
});

planner.listen(PLANNER_PORT, () => console.log(`Planner on port ${PLANNER_PORT}`));
feed.listen(FEED_PORT, () => console.log(`Calendar feed on port ${FEED_PORT} (read-only)`));

// Stop at once when Home Assistant stops the app (as the only program in its container, Node
// would otherwise ignore the request and be killed after a wait).
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
