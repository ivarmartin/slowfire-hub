// Listening to Home Assistant (the "hub pairing" contract, version 2): button presses and
// automations reach the fire through Home Assistant's websocket.
//
// The hub keeps one connection to ws://supervisor/core/websocket open (signed in with the token
// Home Assistant gives the add-on; never logged). It listens to:
// - state changes, and acts only on the buttons picked in the planner: an input_button or button
//   pressed, a binary_sensor turning on, or an event entity (a Zigbee remote, say) whose
//   event_type is mapped to an action. Changes from or to "unavailable" are ignored (Home
//   Assistant restarting is not a press);
// - the event slowfire_show ({ name }), fired by an automation: a show, or a log, a surprise or
//   water when the name says so.
// If the connection drops it tries again after 2 to 10 seconds (random). The hub calls no
// services: it only listens.

export const ACTIONS = ['log', 'surprise', 'water'];
/** The kinds of entity a button can be. */
export const BUTTON_DOMAINS = ['input_button', 'button', 'event', 'binary_sensor'];
const QUIET = ['unavailable', 'unknown'];

/**
 * What a state change of a picked button means: an action, or null.
 * @param {{ entity: string, action?: string, actions?: Record<string, string> }} button
 */
export function pressOf(button, oldState, newState) {
  if (!newState || QUIET.includes(newState.state)) return null;
  if (!oldState || oldState.state === 'unavailable') return null;
  const domain = button.entity.split('.')[0];
  if (domain === 'binary_sensor') {
    return oldState.state === 'off' && newState.state === 'on' ? (button.action ?? null) : null;
  }
  // input_button, button and event: the state is when it was last pressed. (From "unknown" is a
  // first press ever, which counts.)
  if (newState.state === oldState.state) return null;
  if (domain === 'event') return button.actions?.[newState.attributes?.event_type] ?? null;
  return button.action ?? null;
}

/**
 * @param {object} o
 * @param {string} o.url ws://supervisor/core/websocket
 * @param {string | undefined} o.token
 * @param {() => object[]} o.buttons the picked buttons
 * @param {(kind: string, from: string, detail: { entity?: string, name?: string }) => void} o.act
 */
export function createHaEvents({ url, token, buttons, act, log = () => {}, Socket = globalThis.WebSocket, random = Math.random }) {
  let socket = null;
  let state = token ? 'connecting' : 'off';
  let timer = null;
  let stopped = false;
  let warned = false;
  const pressed = new Map(); // entity -> when it was last pressed (for the planner)
  const refused = new Set(); // subscriptions Home Assistant refused (said once in the log)

  function handle(message) {
    if (Array.isArray(message)) return message.forEach(handle);
    if (message?.type === 'auth_required') return send({ type: 'auth', access_token: token });
    if (message?.type === 'auth_invalid') {
      log('Home Assistant did not accept the add-on\'s token');
      return socket?.close();
    }
    if (message?.type === 'auth_ok') {
      state = 'connected';
      warned = false;
      log('connected to Home Assistant');
      send({ id: 1, type: 'subscribe_events', event_type: 'state_changed' });
      send({ id: 2, type: 'subscribe_events', event_type: 'slowfire_show' });
      return;
    }
    if (message?.type === 'result' && message.success === false) {
      // (slowfire_show is a custom event: Home Assistant may let only admin users listen to it.
      // Buttons keep working without it.)
      if (refused.has(message.id)) return;
      refused.add(message.id);
      return log(
        `Home Assistant refused to tell the hub about ${message.id === 2 ? 'the slowfire_show event (automations cannot reach the fire; buttons still can)' : 'button presses'} (${message.error?.code ?? 'no reason given'})`,
      );
    }
    if (message?.type !== 'event') return;
    const event = message.event;
    if (event?.event_type === 'state_changed') {
      const id = event.data?.entity_id;
      const button = buttons().find((b) => b.entity === id);
      if (!button) return;
      const kind = pressOf(button, event.data.old_state, event.data.new_state);
      if (!kind) return;
      pressed.set(id, new Date().toISOString());
      act(kind, 'button', { entity: id });
    } else if (event?.event_type === 'slowfire_show') {
      const name = String(event.data?.name ?? '').trim().toLowerCase();
      if (ACTIONS.includes(name)) act(name, 'automation', {});
      else act('show', 'automation', { name });
    }
  }
  const send = (value) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify(value));
  };

  function connect() {
    timer = null;
    if (stopped || !token) return;
    state = 'connecting';
    try {
      socket = new Socket(url);
    } catch (error) {
      return retry(error.message);
    }
    socket.addEventListener('message', (e) => {
      try {
        handle(JSON.parse(typeof e.data === 'string' ? e.data : String(e.data)));
      } catch {
        // Not JSON: ignored.
      }
    });
    socket.addEventListener('close', () => retry());
    socket.addEventListener('error', () => {}); // (a close follows)
  }
  function retry(why) {
    socket = null;
    if (stopped) return;
    if (state === 'connected' || !warned) log(`Home Assistant is not reachable${why ? ` (${why})` : ''}; trying again in a few seconds`);
    warned = true;
    state = 'down';
    if (!timer) {
      timer = setTimeout(connect, 2000 + 8000 * random());
      timer.unref?.();
    }
  }

  return {
    start: connect,
    stop() {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    },
    /** off (no token), connecting, connected or down. */
    status: () => state,
    lastPressed: (entity) => pressed.get(entity) ?? null,
    /** For tests: as if Home Assistant had sent this. */
    handle,
  };
}
