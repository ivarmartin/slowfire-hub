// The hub's bridge to Home Assistant, for paired TVs (the "hub pairing" contract, version 1).
//
// A TV never holds a Home Assistant token. It asks the hub, with its own key, for the state of a
// *role* (the fuel, the weather…) or to press a role's button. The admin picks, in the planner,
// which entity plays each role; the hub only ever reads or presses those. It reaches Home
// Assistant through the Supervisor (http://supervisor/core/api) with the token Home Assistant
// gives the add-on (SUPERVISOR_TOKEN). The token is never logged and never sent to a TV.

/** Each role, and the kind of entity (domain) that can play it. Buttons can be pressed. */
export const ROLES = {
  sun: 'sun',
  weather: 'weather',
  fuel: 'input_number',
  snow: 'input_boolean',
  frost: 'input_boolean',
  show: 'input_text',
  log: 'input_button',
  event: 'input_button',
  water: 'input_button',
};
export const BUTTONS = ['log', 'event', 'water'];
export const isEntity = (id) => typeof id === 'string' && id.length <= 255 && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id);
/** Can this entity play this role? */
export const fits = (role, entity) => Object.hasOwn(ROLES, role) && isEntity(entity) && entity.startsWith(ROLES[role] + '.');

const TIMEOUT = 5000;
const CACHE = 1000; // ms a state is reused (the TV asks for the fuel once a second)
const PRESS_GAP = 1000; // ms between presses of one button

/** Home Assistant did not answer as hoped (the TV gets 502). */
export class Unreachable extends Error {}

export function createBridge({ base, token, fetcher = fetch, now = Date.now }) {
  const cache = new Map(); // entity -> { at, answer: Promise }
  const pressed = new Map(); // entity -> when

  async function call(path, options = {}) {
    if (!token) throw new Unreachable('the add-on has no Home Assistant access');
    let response;
    try {
      response = await fetcher(base + path, {
        ...options,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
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
      const answer = call(`/states/${encodeURIComponent(entity)}`)
        .then((r) => r.json())
        .then(({ state, attributes, last_changed }) => ({ state, attributes, last_changed }));
      answer.catch(() => cache.delete(entity)); // a failure is not kept
      cache.set(entity, { at: t, answer });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return answer;
    },

    /** Press a button. false: pressed less than a second ago (the TV gets 429). */
    async press(entity) {
      const t = now();
      if (t - (pressed.get(entity) ?? -Infinity) < PRESS_GAP) return false;
      pressed.set(entity, t);
      const r = await call('/services/input_button/press', { method: 'POST', body: JSON.stringify({ entity_id: entity }) });
      await r.body?.cancel().catch(() => {});
      return true;
    },

    /** For the planner's pickers: the entities of one domain, with their names. */
    async entities(domain) {
      const all = await (await call('/states')).json();
      return (Array.isArray(all) ? all : [])
        .filter((s) => typeof s?.entity_id === 'string' && s.entity_id.startsWith(domain + '.'))
        .map((s) => ({ entity: s.entity_id, name: s.attributes?.friendly_name ?? s.entity_id, state: s.state }))
        .sort((a, b) => a.entity.localeCompare(b.entity));
    },
  };
}
