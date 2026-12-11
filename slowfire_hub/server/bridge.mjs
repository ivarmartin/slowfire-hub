// Reading Home Assistant for paired TVs (the "hub pairing" contract, version 2).
//
// A TV never holds a Home Assistant token. It may ask the hub, with its own key, for the state of
// a *role* (the weather, snow on the ground, frost) when the admin has picked an entity for it in
// the planner; without one the TV uses its own estimates. The hub only ever reads those entities
// (and listens to the buttons picked for the fire: ha-events.mjs). It reaches Home Assistant
// through the Supervisor (http://supervisor/core/api) with the token Home Assistant gives the
// add-on (SUPERVISOR_TOKEN), which is never logged and never sent to a TV. It calls one service,
// weather.get_forecasts, which only reads (the forecast of the weather entity, for weather.mjs),
// and reads the recorder's history of that entity once when the hub starts its ground log.

/** Each role, and the kind of entity (domain) that can play it. All optional. */
export const ROLES = {
  weather: 'weather',
  snow: 'input_boolean',
  frost: 'input_boolean',
};
export const isEntity = (id) => typeof id === 'string' && id.length <= 255 && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id);
/** Can this entity play this role? */
export const fits = (role, entity) => Object.hasOwn(ROLES, role) && isEntity(entity) && entity.startsWith(ROLES[role] + '.');

const TIMEOUT = 5000;
const CACHE = 10_000; // ms a state is reused (a TV asks about once a minute)

/** Home Assistant did not answer as hoped (the TV gets 502). */
export class Unreachable extends Error {}

export function createBridge({ base, token, fetcher = fetch, now = Date.now }) {
  const cache = new Map(); // entity -> { at, answer: Promise }

  async function call(path, { method = 'GET', body } = {}) {
    if (!token) throw new Unreachable('the add-on has no Home Assistant access');
    let response;
    try {
      response = await fetcher(base + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (error) {
      throw new Unreachable(`Home Assistant did not answer (${error.name === 'TimeoutError' ? 'timed out' : 'no connection'})`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Unreachable(`Home Assistant answered ${response.status}`);
    }
    return response;
  }

  return {
    available: () => Boolean(token),

    /** The state of one entity, as Home Assistant gives it (the parts a TV needs). */
    state(entity) {
      const t = now();
      const hit = cache.get(entity);
      if (hit && t - hit.at < CACHE) return hit.answer;
      const answer = call(`/states/${encodeURIComponent(entity)}`).then(async (r) => {
        // Anything but a state from Home Assistant is its failure (502), never the hub's.
        const body = await r.json().catch(() => null);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Unreachable('Home Assistant answered something that is not a state');
        const { state, attributes, last_changed } = body;
        return { state, attributes, last_changed };
      });
      answer.catch(() => cache.delete(entity)); // a failure is not kept
      cache.set(entity, { at: t, answer });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return answer;
    },

    /**
     * A weather entity's hourly forecast (weather.get_forecasts, which only reads), as Home
     * Assistant gives it: a list of { datetime, condition, temperature, … }. Unreachable when the
     * entity has no hourly forecast (Home Assistant answers an error) or the answer is not one.
     */
    async forecast(entity) {
      const r = await call('/services/weather/get_forecasts?return_response', { method: 'POST', body: { entity_id: entity, type: 'hourly' } });
      const body = await r.json().catch(() => null);
      const list = body?.service_response?.[entity]?.forecast;
      if (!Array.isArray(list)) throw new Unreachable('Home Assistant gave no hourly forecast');
      return list;
    },

    /**
     * The recorder's history of one entity from `from` to `to` (Date): its states, oldest first,
     * each { state, attributes, last_changed, last_updated }. Empty if the recorder keeps none.
     */
    async history(entity, from, to) {
      const query = `filter_entity_id=${encodeURIComponent(entity)}&end_time=${encodeURIComponent(to.toISOString())}`;
      const r = await call(`/history/period/${encodeURIComponent(from.toISOString())}?${query}`);
      const body = await r.json().catch(() => null);
      const list = Array.isArray(body) && Array.isArray(body[0]) ? body[0] : [];
      return list
        .filter((s) => s && typeof s === 'object')
        .map(({ state, attributes, last_changed, last_updated }) => ({ state, attributes: attributes ?? {}, last_changed, last_updated }));
    },

    /** For the planner's pickers: the entities of some domains, with names (and an event's types). */
    async entities(domains) {
      const all = await (await call('/states')).json().catch(() => {
        throw new Unreachable('Home Assistant answered something that is not a list of states');
      });
      return (Array.isArray(all) ? all : [])
        .filter((s) => typeof s?.entity_id === 'string' && domains.includes(s.entity_id.split('.')[0]))
        .map((s) => ({
          entity: s.entity_id,
          name: s.attributes?.friendly_name ?? s.entity_id,
          state: s.state,
          ...(Array.isArray(s.attributes?.event_types) ? { eventTypes: s.attributes.event_types.filter((t) => typeof t === 'string') } : {}),
        }))
        .sort((a, b) => a.entity.localeCompare(b.entity));
    },
  };
}
