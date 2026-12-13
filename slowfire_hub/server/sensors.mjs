// Sensors in Home Assistant (round one): the hub and each paired TV as devices, through MQTT
// discovery on Home Assistant's own broker (the Mosquitto add-on).
//
// Home Assistant makes devices only for an integration or for MQTT discovery, and the hub is an
// add-on, so: MQTT. Everything the hub sends is retained, so the broker gives it to Home
// Assistant again after a restart of either; and when Home Assistant says it is back
// (homeassistant/status "online") the hub sends it all again. The hub's availability topic has a
// last will ("offline"), so its entities show unavailable when the hub stops, and come back when it
// does.
//
// Entity names and ids stay the same once shipped (Martin, 12 Dec): automations use them.
// - The hub ("Slowfire Hub"): Fire (fuel, %), Last happening (log, surprise, water or show; what,
//   when, from where in its attributes, never a TV's or entity's own name), Paired TVs, TVs online.
// - Each TV (its name from the panel): Online (seen in the last 90 seconds), App version, Last
//   seen. Its unique ids come from the hub's id for the TV, so renaming it keeps them.
// Lights (step two): each TV's Glow (%, in steps of 2, with its light's colour) and Scene, once its
// Slowfire sends them (glow.mjs); and the hub's Moment, an event entity that fires for everything
// that happens to the fire. The hub drives no light itself: blueprints do, as automations of
// your own. (The glow can change every second: it has no state_class, so Home Assistant keeps no
// long-term statistics of it; DOCS says how to keep it out of the history too.)
// No booking text, place, address or key ever goes in an entity. (Booking texts would reopen the
// question of encrypting the TV–phone link: Martin, 12 Dec.)
//
// The TVs published are kept in sensors.json (the data folder), so a TV removed while the hub was
// off still loses its entities when it starts again.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { WORDS } from './told.mjs';

export const PREFIX = 'homeassistant';
export const BASE = 'slowfire';
export const AVAILABILITY = `${BASE}/hub/status`;
export const ONLINE_MS = 90_000;
const TICK_MS = 1000; // (only what changed is sent; the glow moves, the rest seldom)
const HUB = 'hub';

/** A part of an entity id: a–z, 0–9 and _, from a name (empty when nothing is left). */
export const slug = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

/** The kinds of moment the event entity knows (the fire's happenings, for now). */
export const MOMENTS = ['log', 'surprise', 'water', 'show', 'message', 'gift', 'story'];
/** What the Moment fires for: the fire's happenings, and a TV telling what it did with a message. */
export const EVENT_TYPES = [...MOMENTS, 'told'];
/** A TV's Message sensor: what it last did with a message from Home Assistant (told.mjs). */
export const TOLD_STATES = ['none', ...WORDS.message];
/** A TV's Story sensor: what it last answered a story ask from Home Assistant (docs/story-moments.md). */
export const STORY_STATES = ['none', ...WORDS.story];
/** A happening's names for Home Assistant: { show }, { gift } or { story, part? } (never a message's words). */
const namesOf = (h) => ({ ...(h.name ? { [h.kind]: h.name } : {}), ...(h.part ? { part: h.part } : {}) });
/** The hub's MQTT entities that do something (they have a command topic, no state). */
const COMMANDS = ['button', 'notify'];
/** What the hub's buttons do. */
export const PRESSES = ['log', 'surprise', 'water'];
/** "ff8800" as [255, 136, 0], the shape light.turn_on takes for rgb_color. */
const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** A TV's node in topics: its id, which is base64url (MQTT and Home Assistant accept - and _). */
const node = (id) => `tv_${id}`;

/**
 * Everything that should be in Home Assistant now: [{ key, component, config, state, attributes? }],
 * from what the hub knows. `key` is the entity's topic part: <node>/<object>.
 * @param {{ version: string, tvs: { id: string, name: string, lastSeen: string | null, app: string | null }[], fire: { fuel: number }, last: object | null, now: number }} o
 */
export function entitiesOf({ version, tvs, fire, last, now }) {
  const hubDevice = { identifiers: ['slowfire_hub'], name: 'Slowfire Hub', manufacturer: 'Slowfire', model: 'Hub (Home Assistant add-on)', sw_version: version };
  const online = (tv) => Boolean(tv.lastSeen) && now - Date.parse(tv.lastSeen) < ONLINE_MS && now >= Date.parse(tv.lastSeen) - 60_000;
  const list = [];
  const add = (nodeId, object, component, device, config, state, attributes) => {
    const key = `${nodeId}/${object}`;
    list.push({
      key,
      component,
      state,
      attributes,
      config: {
        ...config,
        unique_id: `slowfire_${nodeId}_${object}`,
        ...(COMMANDS.includes(component) ? { command_topic: `${BASE}/${key}/command` } : { state_topic: `${BASE}/${key}/${component === 'event' ? 'event' : 'state'}` }),
        ...(attributes !== undefined ? { json_attributes_topic: `${BASE}/${key}/attributes` } : {}),
        availability_topic: AVAILABILITY,
        device,
      },
    });
  };

  add(HUB, 'fire', 'sensor', hubDevice, { name: 'Fire', default_entity_id: 'sensor.slowfire_fire', unit_of_measurement: '%', state_class: 'measurement', icon: 'mdi:campfire' }, String(Math.round(Math.min(1, Math.max(0, fire.fuel)) * 100)));
  add(
    HUB,
    'last_happening',
    'sensor',
    hubDevice,
    { name: 'Last happening', default_entity_id: 'sensor.slowfire_last_happening', device_class: 'enum', options: ['none', ...MOMENTS], icon: 'mdi:fire-alert' },
    last?.kind ?? 'none',
    last ? { at: new Date(last.at).toISOString(), from: last.from, ...(last.result ? { result: last.result } : {}), ...namesOf(last) } : {},
  );
  add(HUB, 'tvs_paired', 'sensor', hubDevice, { name: 'Paired TVs', default_entity_id: 'sensor.slowfire_tvs_paired', state_class: 'measurement', icon: 'mdi:television' }, String(tvs.length));
  add(HUB, 'moment', 'event', hubDevice, { name: 'Moment', default_entity_id: 'event.slowfire_moment', event_types: [...EVENT_TYPES], icon: 'mdi:fire' }, undefined);
  // Triggers (step three): the fire's three buttons, and a message through notify.send_message.
  const ICONS = { log: 'mdi:pine-tree-fire', surprise: 'mdi:star-shooting', water: 'mdi:water' };
  const NAMES = { log: 'Log on the fire', surprise: 'Surprise', water: 'Water on the fire' };
  for (const kind of PRESSES) add(HUB, kind, 'button', hubDevice, { name: NAMES[kind], default_entity_id: `button.slowfire_${kind}`, icon: ICONS[kind] }, undefined);
  add(HUB, 'message', 'notify', hubDevice, { name: 'Message', default_entity_id: 'notify.slowfire_message', icon: 'mdi:message-text' }, undefined);
  add(HUB, 'tvs_online', 'sensor', hubDevice, { name: 'TVs online', default_entity_id: 'sensor.slowfire_tvs_online', state_class: 'measurement', icon: 'mdi:television-play' }, String(tvs.filter(online).length));

  for (const tv of tvs) {
    const nodeId = node(tv.id);
    const name = slug(tv.name) || 'tv';
    const device = { identifiers: [`slowfire_${nodeId}`], name: tv.name, manufacturer: 'Slowfire', model: 'Slowfire TV app', ...(tv.app ? { sw_version: tv.app } : {}), via_device: 'slowfire_hub' };
    add(nodeId, 'online', 'binary_sensor', device, { name: 'Online', default_entity_id: `binary_sensor.slowfire_${name}_online`, device_class: 'connectivity', payload_on: 'on', payload_off: 'off' }, online(tv) ? 'on' : 'off');
    add(nodeId, 'app_version', 'sensor', device, { name: 'App version', default_entity_id: `sensor.slowfire_${name}_app_version`, entity_category: 'diagnostic', icon: 'mdi:package-variant' }, tv.app ?? 'unknown');
    // (To the minute: a TV asks every few seconds, and Home Assistant need not hear each one.)
    const seen = tv.lastSeen ? new Date(Math.floor(Date.parse(tv.lastSeen) / 60_000) * 60_000).toISOString() : 'None';
    const look = tv.glow ?? null;
    add(
      nodeId,
      'glow',
      'sensor',
      device,
      { name: 'Glow', default_entity_id: `sensor.slowfire_${name}_glow`, unit_of_measurement: '%', icon: 'mdi:lightbulb-on-outline' },
      String(look ? Math.round(look.glow * 50) * 2 : 0),
      { rgb: look?.rgb ? rgbOf(look.rgb) : null },
    );
    add(nodeId, 'scene', 'sensor', device, { name: 'Scene', default_entity_id: `sensor.slowfire_${name}_scene`, icon: 'mdi:image-filter-hdr' }, look?.scene ?? 'none', { rgb: look?.rgb ? rgbOf(look.rgb) : null });
    add(
      nodeId,
      'message',
      'sensor',
      device,
      { name: 'Message', default_entity_id: `sensor.slowfire_${name}_message`, device_class: 'enum', options: TOLD_STATES, icon: 'mdi:message-badge' },
      tv.told?.result ?? 'none',
      tv.told ? { at: new Date(tv.told.at).toISOString() } : {},
    );
    add(
      nodeId,
      'story',
      'sensor',
      device,
      { name: 'Story', default_entity_id: `sensor.slowfire_${name}_story`, device_class: 'enum', options: STORY_STATES, icon: 'mdi:book-open-variant' },
      tv.story?.result ?? 'none',
      tv.story ? { at: new Date(tv.story.at).toISOString() } : {},
    );
    add(nodeId, 'last_seen', 'sensor', device, { name: 'Last seen', default_entity_id: `sensor.slowfire_${name}_last_seen`, device_class: 'timestamp', entity_category: 'diagnostic' }, seen);
  }
  return list;
}

export const configTopic = (e) => `${PREFIX}/${e.component}/slowfire_${e.key}/config`;

/**
 * Keeps Home Assistant's entities in step with the hub.
 * @param {object} o
 * @param {{ start(): void, stop(): void, connected(): boolean, publish(topic: string, payload: string, o?: { retain?: boolean }): boolean, subscribe(topic: string): void }} o.mqtt
 * @param {() => Parameters<typeof entitiesOf>[0]} o.snapshot what the hub knows now
 * @param {string} o.file sensors.json
 */
export function createSensors({ mqtt, snapshot, file, command = () => ({}), log = () => {} }) {
  let published = new Map(); // config topic -> config JSON, as sent since the last connect
  let states = new Map(); // state topic -> payload, as sent since the last connect
  let known = { tvs: [] }; // TV ids whose entities may be in Home Assistant
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(saved?.tvs)) known.tvs = saved.tvs.filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id));
  } catch {
    // None yet.
  }
  const save = () => {
    writeFileSync(file + '.new', JSON.stringify(known) + '\n');
    renameSync(file + '.new', file);
  };
  let timer = null;

  /** Send what changed (everything, after a connect or Home Assistant's return). */
  function sync() {
    if (!mqtt.connected()) return;
    const now = snapshot();
    const entities = entitiesOf(now);
    if (states.get(AVAILABILITY) !== 'online') {
      mqtt.publish(AVAILABILITY, 'online', { retain: true });
      states.set(AVAILABILITY, 'online');
    }
    for (const e of entities) {
      const topic = configTopic(e);
      const config = JSON.stringify(e.config);
      if (published.get(topic) !== config) {
        mqtt.publish(topic, config, { retain: true });
        published.set(topic, config);
      }
      const put = (t, payload) => {
        if (states.get(t) === payload) return;
        mqtt.publish(t, payload, { retain: true });
        states.set(t, payload);
      };
      if (e.state !== undefined) put(e.config.state_topic, e.state);
      if (e.config.json_attributes_topic) put(e.config.json_attributes_topic, JSON.stringify(e.attributes));
    }
    // TVs no longer paired: their entities go (an empty retained config removes them), and so
    // does what the broker kept for them.
    const ids = now.tvs.map((tv) => tv.id);
    const gone = known.tvs.filter((id) => !ids.includes(id));
    for (const id of gone) {
      for (const e of entitiesOf({ ...now, tvs: [{ id, name: 'gone', lastSeen: null, app: null }] }).filter((x) => x.key.startsWith(`${node(id)}/`))) {
        mqtt.publish(configTopic(e), '', { retain: true });
        for (const t of [e.config.state_topic, e.config.json_attributes_topic].filter(Boolean)) {
          mqtt.publish(t, '', { retain: true });
          states.delete(t);
        }
        published.delete(configTopic(e));
      }
      log(`Home Assistant: the entities of a removed TV are gone`);
    }
    if (gone.length || ids.some((id) => !known.tvs.includes(id))) {
      known = { tvs: ids };
      save();
    }
  }

  function fresh() {
    published = new Map();
    states = new Map();
    sync();
  }

  return {
    start() {
      mqtt.subscribe(`${PREFIX}/status`); // (kept by the client, and made again on every connect)
      mqtt.subscribe(`${BASE}/${HUB}/+/command`);
      mqtt.start();
      clearInterval(timer);
      timer = setInterval(sync, TICK_MS);
      timer.unref?.(); // (the hub's servers keep it running; this alone does not)
    },
    /** Says the hub is offline (the last will is only for a dropped link), then stops. */
    stop() {
      clearInterval(timer);
      if (mqtt.connected()) mqtt.publish(AVAILABILITY, 'offline', { retain: true });
      mqtt.stop();
    },
    // For createMqtt's onConnect and onMessage.
    connected: () => fresh(),
    message(topic, payload, retained = false) {
      // The hub's buttons and its message (never a retained one: a command is for now only).
      const commanded = new RegExp(`^${BASE}/${HUB}/([a-z]+)/command$`).exec(topic);
      if (commanded && !retained) {
        const what = commanded[1];
        if (PRESSES.includes(what)) command(what, 'button', { entity: `button.slowfire_${what}` });
        else if (what === 'message') command('message', 'automation', { entity: 'notify.slowfire_message', text: payload });
        return;
      }
      if (topic === `${PREFIX}/status` && payload === 'online') fresh();
    },
    sync,
    /** Something happened to the fire: Home Assistant's Moment fires (not kept: an event). */
    moment(h) {
      if (!h || !EVENT_TYPES.includes(h.kind) || !mqtt.connected()) return;
      const payload = { event_type: h.kind, from: h.from, ...(h.result ? { result: h.result } : {}), ...namesOf(h), ...(h.kind === 'told' ? { about: h.about, tv: String(h.tv ?? '') } : {}) };
      mqtt.publish(`${BASE}/${HUB}/moment/event`, JSON.stringify(payload));
    },
  };
}
