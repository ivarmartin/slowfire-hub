// The Slowfire hub: one small Node program, no packages. What it does is in hub.mjs; here it
// gets its settings and its two ports:
// - 8099, the panel, through Home Assistant's sidebar ("ingress"), for admins.
// - 8765, the feed, on the home network: TVs pair, and (once paired) share the hub's fire and read
//   Home Assistant's weather and the entities picked for them.
//
// Home Assistant itself is reached through the Supervisor, with the token Home Assistant gives the
// add-on (homeassistant_api in config.yaml): reading the picked entities (bridge.mjs), and
// listening for the fire's buttons and the slowfire_show event (ha-events.mjs). The one service it
// calls only reads: the weather's hourly forecast (weather.mjs).
//
// For working on the hub without Home Assistant: HUB_DATA (the data folder), HUB_PLANNER_PORT,
// HUB_FEED_PORT, HUB_HA_API and HUB_HA_WS (stand-ins for http://supervisor/core/api and ws://supervisor/core/websocket; the
// token in SUPERVISOR_TOKEN).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createBridge } from './bridge.mjs';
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

const token = process.env.SUPERVISOR_TOKEN;
const bridge = createBridge({ base: process.env.HUB_HA_API ?? 'http://supervisor/core/api', token });
if (!token) console.log('No Home Assistant access (no SUPERVISOR_TOKEN): paired TVs cannot reach Home Assistant.');

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const hub = createHub({
  data: DATA,
  web: WEB,
  version,
  bridge,
  log,
  listen: ({ buttons, act }) => {
    const events = createHaEvents({ url: process.env.HUB_HA_WS ?? 'ws://supervisor/core/websocket', token, buttons, act, log });
    events.start();
    return events;
  },
});
hub.weather.start(); // (reads Home Assistant only while a TV asks, or keeps a ground log)
createServer(hub.planner).listen(PLANNER_PORT, () => console.log(`Slowfire Hub ${version}. Panel on port ${PLANNER_PORT}`));
createServer(hub.feed).listen(FEED_PORT, () => console.log(`Feed for TVs on port ${FEED_PORT}`));

// Stop at once when Home Assistant stops the app (as the only program in its container, Node
// would otherwise ignore the request and be killed after a wait).
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
