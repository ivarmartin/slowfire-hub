// The Slowfire hub: one small Node program, no packages. What it does is in hub.mjs; here it
// gets its settings and its two ports:
// - 8099, the planner, through Home Assistant's sidebar ("ingress"), for admins.
// - 8765, the feed, on the home network: TVs pair, read the calendar and story files, and (once
//   paired) share the hub's fire and read the Home Assistant entities picked for them.
//
// The planner's preview is the Slowfire app itself, at app/. The hub fetches it from
// builds.slowfire.tv (the version the TV reports, else the newest) and checks its signature and
// every file before serving it: see builds.mjs.
//
// Home Assistant itself is reached through the Supervisor, with the token Home Assistant gives the
// add-on (homeassistant_api in config.yaml): reading the picked entities (bridge.mjs), and
// listening for the fire's buttons and the slowfire_show event (ha-events.mjs). It calls no
// services.
//
// For working on the hub without Home Assistant: HUB_DATA (the data folder), HUB_PLANNER_PORT,
// HUB_FEED_PORT, HUB_BUILDS and HUB_BUILDS_KEY (a test builds server and its key), HUB_HA_API and
// HUB_HA_WS (stand-ins for http://supervisor/core/api and ws://supervisor/core/websocket; the
// token in SUPERVISOR_TOKEN).
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridge } from './bridge.mjs';
import { BASE, createUpdater } from './builds.mjs';
import { createHaEvents } from './ha-events.mjs';
import { createHub } from './hub.mjs';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const DATA = process.env.HUB_DATA ?? fileURLToPath(new URL('../../data', import.meta.url));
const PLANNER_PORT = Number(process.env.HUB_PLANNER_PORT ?? 8099);
const FEED_PORT = Number(process.env.HUB_FEED_PORT ?? 8765);
// The hub's version, from config.yaml (copied next to the server in the add-on).
let version = 'unknown';
try {
  version = /^version:\s*"?([^"\s]+)"?/m.exec(readFileSync(new URL('../config.yaml', import.meta.url), 'utf8'))?.[1] ?? version;
} catch {
  // (stays unknown)
}

let seen = null;
try {
  seen = JSON.parse(readFileSync(join(DATA, 'tv.json'), 'utf8'));
} catch {
  // Not seen yet.
}

// The preview's app.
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

const token = process.env.SUPERVISOR_TOKEN;
const bridge = createBridge({ base: process.env.HUB_HA_API ?? 'http://supervisor/core/api', token });
if (!token) console.log('No Home Assistant access (no SUPERVISOR_TOKEN): paired TVs cannot reach Home Assistant.');

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const hub = createHub({
  data: DATA,
  web: WEB,
  version,
  updater,
  bridge,
  log,
  listen: ({ buttons, act }) => {
    const events = createHaEvents({ url: process.env.HUB_HA_WS ?? 'ws://supervisor/core/websocket', token, buttons, act, log });
    events.start();
    return events;
  },
});
hub.weather.start(); // (reads Home Assistant only while a TV asks, or keeps a ground log)
createServer(hub.planner).listen(PLANNER_PORT, () => console.log(`Slowfire Hub ${version}. Planner on port ${PLANNER_PORT}`));
createServer(hub.feed).listen(FEED_PORT, () => console.log(`Feed for TVs on port ${FEED_PORT}`));

// Stop at once when Home Assistant stops the app (as the only program in its container, Node
// would otherwise ignore the request and be killed after a wait).
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
