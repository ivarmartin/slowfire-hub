// The planner's second view, "TVs & the fire": pairing TVs, the Home Assistant entities they may
// read, and the fire the hub keeps for all of them (its fuel, and the buttons that feed it).
// Plain browser code, no packages. It talks to the hub's planner API (api/tvs, api/bridge,
// api/fire, api/ha/…); planner.js keeps the calendar.

const $ = (id) => document.getElementById(id);
const ACTIONS = { log: 'a log', surprise: 'a surprise', water: 'water' };
const ROLES = [
  ['weather', 'Weather'],
  ['snow', 'Snow on the ground'],
  ['frost', 'Frost'],
];

let tvs = { waiting: [], devices: [], pairedOnly: false };
let bridge = { roles: {}, buttons: [], pairedOnly: false, name: 'Home', available: false, connection: 'off' };
let buttonEntities = null; // what Home Assistant has that can be a button (fetched once a view)
const roleEntities = {}; // role -> [{ entity, name, state }]

// ---- Small things ----
async function call(path, method = 'GET', body) {
  const response = await fetch(path, {
    method,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((answer.problems ?? [answer.problem ?? 'The hub did not take that.']).join(' '));
  return answer;
}
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') e.className = value;
    else if (key.startsWith('on')) e.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) e[key] = value;
  }
  e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
/** "just now", "2 minutes ago", "3 days ago". */
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 45) return 'just now';
  if (s < 5400) return `${Math.max(1, Math.round(s / 60))} minute${Math.round(s / 60) === 1 ? '' : 's'} ago`;
  if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function say(text, bad = false) {
  $('saved').textContent = text;
  $('saved').classList.toggle('bad', bad);
}
/** Ask a yes/no question in the planner's dialog. Resolves true for yes. */
function ask(title, text, yes) {
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  const dialog = $('ask');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
}
/** Again after a while, never on a fixed beat. */
function every(ms, job) {
  const next = () => setTimeout(async () => {
    try {
      await job();
    } catch {
      // (the next round tries again)
    }
    next();
  }, ms * (0.8 + 0.4 * Math.random()));
  next();
}

// ---- The two views ----
const onFire = () => !$('fire-view').hidden;
function show(fire) {
  $('calendar-view').hidden = fire;
  $('fire-view').hidden = !fire;
  $('add-label').hidden = fire;
  $('to-calendar').classList.toggle('on', !fire);
  $('to-fire').classList.toggle('on', fire);
  history.replaceState(null, '', fire ? '#tvs' : location.pathname + location.search);
  if (fire) {
    buttonEntities = null;
    refreshAll();
  }
}
$('to-calendar').addEventListener('click', () => show(false));
$('to-fire').addEventListener('click', () => show(true));

// ---- TVs ----
async function loadTvs() {
  tvs = await call('api/tvs');
  const n = tvs.waiting.length;
  $('waiting-badge').hidden = !n;
  $('waiting-badge').textContent = n;
  if (onFire()) drawTvs();
}
function drawTvs() {
  $('waiting').replaceChildren(
    ...tvs.waiting.map((w) =>
      el(
        'li',
        {},
        el('div', { class: 'grow' }, el('b', { textContent: w.device }), ' is waiting for its code', el('div', { class: 'meta', textContent: `${w.app ? `Slowfire ${w.app} · ` : ''}asked ${ago(w.asked)}` })),
        el('button', {
          type: 'button',
          class: 'danger',
          textContent: 'Deny',
          onclick: async () => {
            await call('api/tvs/deny', 'POST', { request: w.request }).catch((e) => say(e.message, true));
            loadTvs();
          },
        }),
      ),
    ),
  );
  // (The name field being typed in is left alone.)
  if (document.activeElement?.closest?.('#paired')) return;
  $('paired').replaceChildren(
    ...tvs.devices.map((d) =>
      el(
        'li',
        {},
        el(
          'div',
          { class: 'grow' },
          el('input', {
            type: 'text',
            value: d.name,
            maxLength: 40,
            ariaLabel: 'Name',
            onchange: async (e) => {
              try {
                await call(`api/tvs/${d.id}`, 'PUT', { name: e.target.value });
                say(`Renamed: ${e.target.value.trim()}.`);
              } catch (error) {
                say(error.message, true);
              }
              loadTvs();
            },
          }),
          el('div', { class: 'meta', textContent: [d.app ? `Slowfire ${d.app}` : null, d.lastSeen ? `seen ${ago(d.lastSeen)}` : 'not seen yet', `paired ${day(d.created)}`].filter(Boolean).join(' · ') }),
        ),
        el('button', {
          type: 'button',
          class: 'danger',
          textContent: 'Remove',
          onclick: async () => {
            if (!(await ask(`Remove ${d.name}?`, 'Its key stops working at once. To use the hub again, it must pair again.', 'Remove'))) return;
            await call(`api/tvs/${d.id}`, 'DELETE').catch((e) => say(e.message, true));
            say(`${d.name} removed.`);
            loadTvs();
          },
        }),
      ),
    ),
  );
  $('none-paired').hidden = tvs.devices.length > 0;
  $('paired-only').checked = tvs.pairedOnly;
  $('paired-suggest').hidden = !tvs.devices.length || tvs.pairedOnly;
}
$('pair-code').addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
  $('pair-message').textContent = '';
});
$('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('pair-code').value;
  if (code.length !== 4) {
    $('pair-message').textContent = 'The code has four digits.';
    $('pair-message').classList.add('bad');
    return;
  }
  try {
    const device = await call('api/tvs/approve', 'POST', { code });
    $('pair-code').value = '';
    $('pair-message').textContent = `Paired: ${device.name}. The TV follows in a few seconds.`;
    $('pair-message').classList.remove('bad');
  } catch (error) {
    $('pair-message').textContent = error.message;
    $('pair-message').classList.add('bad');
  }
  loadTvs();
});
$('paired-only').addEventListener('change', async (e) => {
  try {
    await saveBridge({ pairedOnly: e.target.checked });
    say(e.target.checked ? 'Only paired TVs may read the calendar now.' : 'Anything at home may read the calendar again.');
  } catch (error) {
    say(error.message, true);
  }
  loadTvs();
});
$('hub-name').addEventListener('change', async (e) => {
  try {
    await saveBridge({ name: e.target.value });
    say(`This hub is called ${bridge.name}.`);
  } catch (error) {
    say(error.message, true);
  }
});

// ---- Home Assistant and the buttons (api/bridge) ----
async function saveBridge(change) {
  bridge = await call('api/bridge', 'PUT', change);
  drawBridge();
}
async function loadBridge() {
  bridge = await call('api/bridge');
  if (onFire()) drawBridge();
}
const CONNECTION = {
  connected: ['✓ connected', 'ok'],
  connecting: ['connecting…', ''],
  down: ['not reachable', 'bad'],
  off: ['no access (see the add-on\'s log)', 'bad'],
};
function drawBridge() {
  const [text, kind] = CONNECTION[bridge.connection] ?? CONNECTION.off;
  $('ha-state').textContent = text;
  $('ha-state').className = `state ${kind}`;
  if (document.activeElement !== $('hub-name')) $('hub-name').value = bridge.name;
  drawRoles();
  drawButtons();
}

function drawRoles() {
  if (document.activeElement?.closest?.('#roles')) return;
  const rows = [];
  for (const [role, label] of ROLES) {
    const picked = bridge.roles[role] ?? '';
    const known = roleEntities[role] ?? [];
    const select = el(
      'select',
      {
        ariaLabel: label,
        onchange: async (e) => {
          try {
            await saveBridge({ roles: { [role]: e.target.value || null } });
            say(e.target.value ? `${label}: ${e.target.value}.` : `${label}: none (the TVs use their own).`);
          } catch (error) {
            say(error.message, true);
          }
        },
      },
      el('option', { value: '', textContent: 'none' }),
      ...known.map((x) => el('option', { value: x.entity, textContent: `${x.name} (${x.entity})`, selected: x.entity === picked })),
      // (picked, but not in Home Assistant's list right now)
      picked && !known.some((x) => x.entity === picked) ? el('option', { value: picked, textContent: picked, selected: true }) : null,
    );
    const result = el('span', { class: 'result', hidden: true });
    const test = el('button', {
      type: 'button',
      textContent: 'Test',
      disabled: !picked,
      onclick: async () => {
        result.hidden = false;
        result.className = 'result';
        result.textContent = 'asking…';
        try {
          const state = await call(`api/ha/state?role=${role}&entity=${encodeURIComponent(picked)}`);
          result.className = 'result ok';
          result.textContent = describe(state);
        } catch (error) {
          result.className = 'result bad';
          result.textContent = error.message;
        }
      },
    });
    rows.push(el('span', { textContent: label }), select, test, result);
  }
  $('roles').replaceChildren(...rows);
}
/** A state in a few words: "cloudy, −2 °C", "on". */
function describe({ state, attributes = {} }) {
  const t = attributes.temperature;
  return t !== undefined ? `${state}, ${String(t).replace('-', '−')} ${attributes.temperature_unit ?? '°C'}` : String(state);
}
async function loadRoleEntities() {
  await Promise.all(
    ROLES.map(async ([role]) => {
      try {
        roleEntities[role] = await call(`api/ha/entities?role=${role}`);
      } catch {
        roleEntities[role] = [];
      }
    }),
  );
}

// The fire's buttons: each with what its presses do.
const nameOfEntity = (entity) => buttonEntities?.find((x) => x.entity === entity)?.name ?? entity;
function drawButtons() {
  if (document.activeElement?.closest?.('#buttons')) return;
  $('buttons').replaceChildren(...bridge.buttons.map((b, i) => buttonCard(b, i)));
  const taken = new Set(bridge.buttons.map((b) => b.entity));
  const free = (buttonEntities ?? []).filter((x) => !taken.has(x.entity));
  $('add-button-entity').replaceChildren(
    el('option', {
      value: '',
      textContent:
        buttonEntities === null
          ? 'Add a button… (asking Home Assistant)'
          : free.length
            ? 'Add a button…'
            : buttonEntities.length
              ? 'Every button Home Assistant has is added'
              : 'No buttons found in Home Assistant',
    }),
    ...free.map((x) => el('option', { value: x.entity, textContent: `${x.name} (${x.entity})` })),
  );
}
function buttonCard(b, index) {
  const pick = (current, onPick) =>
    el(
      'select',
      { onchange: (e) => onPick(e.target.value) },
      ...Object.entries({ nothing: 'nothing', ...ACTIONS }).map(([value, text]) => el('option', { value, textContent: text, selected: (current ?? 'nothing') === value })),
    );
  const update = async (changed) => {
    const buttons = bridge.buttons.map(({ lastPressed, ...x }, i) => (i === index ? changed : x));
    try {
      await saveBridge({ buttons });
      say(`${nameOfEntity(b.entity)}: saved.`);
    } catch (error) {
      say(error.message, true);
      loadBridge();
    }
  };
  const { lastPressed, ...plain } = b;
  let rows;
  if (b.entity.startsWith('event.')) {
    // Every kind of press the remote knows, and any mapped before.
    const types = [...new Set([...(buttonEntities?.find((x) => x.entity === b.entity)?.eventTypes ?? []), ...Object.keys(b.actions ?? {})])];
    rows = types.flatMap((type) => [
      el('span', { textContent: type }),
      pick(b.actions?.[type], (action) => {
        const actions = { ...plain.actions };
        if (action === 'nothing') delete actions[type];
        else actions[type] = action;
        update({ entity: b.entity, actions });
      }),
    ]);
  } else {
    rows = [
      el('span', { textContent: b.entity.startsWith('binary_sensor.') ? 'turns on' : 'pressed' }),
      pick(b.action, (action) => (action === 'nothing' ? null : update({ entity: b.entity, action }))),
    ];
  }
  return el(
    'div',
    { class: 'btn' },
    el(
      'div',
      { class: 'head' },
      el('b', { textContent: nameOfEntity(b.entity) }),
      el('span', { class: `pressed${lastPressed ? '' : ' never'}`, textContent: lastPressed ? `last pressed ${ago(lastPressed)}` : 'not pressed since the hub started' }),
      el('button', {
        type: 'button',
        class: 'danger',
        textContent: 'Remove',
        onclick: async () => {
          const buttons = bridge.buttons.filter((_, i) => i !== index).map(({ lastPressed, ...x }) => x);
          await saveBridge({ buttons }).catch((e) => say(e.message, true));
          say(`${nameOfEntity(b.entity)} no longer feeds the fire.`);
        },
      }),
    ),
    el('span', { class: 'ent', textContent: b.entity }),
    el('div', { class: 'map' }, ...rows),
  );
}
$('add-button').addEventListener('click', async () => {
  const entity = $('add-button-entity').value;
  if (!entity) return;
  const types = buttonEntities?.find((x) => x.entity === entity)?.eventTypes ?? [];
  // A start that can be changed: a remote's first kind of press throws a log; anything else too.
  const added = entity.startsWith('event.') ? { entity, actions: types.length ? { [types[0]]: 'log' } : {} } : { entity, action: 'log' };
  try {
    await saveBridge({ buttons: [...bridge.buttons.map(({ lastPressed, ...x }) => x), added] });
    say(`${nameOfEntity(entity)} added: choose what its presses do.`);
  } catch (error) {
    say(error.message, true);
  }
});

// ---- The fire ----
const KIND = { log: 'a log', surprise: 'a surprise', water: 'water', show: 'a show' };
async function loadFire() {
  const fire = await call('api/fire');
  const percent = Math.round(fire.fuel * 100);
  $('fuel-text').textContent = `${percent}%`;
  $('fuel-bar').style.width = `${percent}%`;
  const last = fire.happened.slice(-2).reverse();
  $('recent').textContent = last.length
    ? 'Last: ' +
      last
        .map((h) => {
          const who = h.from === 'button' ? `the ${nameOfEntity(h.source ?? '')}` : h.from === 'tv' ? (h.source ?? 'a TV') : 'an automation';
          return `${h.kind === 'show' ? `the show “${h.name}”` : KIND[h.kind]} from ${who}${h.result ? ` (${h.result})` : ''} ${ago(new Date(h.at).toISOString())}`;
        })
        .join(' · ')
    : 'Nothing has happened at the fire in the last ten minutes.';
}

async function refreshAll() {
  await Promise.all([
    loadTvs(),
    loadBridge(),
    loadFire(),
    loadRoleEntities(),
    call('api/ha/entities?buttons')
      .then((list) => (buttonEntities = list))
      .catch(() => (buttonEntities = [])),
  ]).catch(() => say('The hub did not answer. Reload the page.', true));
  drawTvs();
  drawBridge();
  loadFire();
}

// Waiting TVs show as a badge on the button, also from the calendar; the rest while it is open.
every(4000, async () => {
  if (onFire() || !document.hidden) await loadTvs();
});
every(3000, async () => {
  if (onFire() && !document.hidden) await loadFire();
});
every(8000, async () => {
  if (onFire() && !document.hidden) await loadBridge();
});
loadTvs().catch(() => {});
if (location.hash === '#tvs') show(true);
