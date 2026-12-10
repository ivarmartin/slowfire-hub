// The planner page: stories as bars on a timeline of days. Drag a bar to move its story, click
// it to change it, and see any of its days in the preview (the app itself, set to that moment).
// Every change is saved at once to the hub (api/plan), where the TV reads it within a minute.
// No packages: plain browser code. plan.mjs (the day arithmetic and the checks) is shared with
// the server.
import { byTv, clashes, dateOf, dayOf, extraDays, occurrences, shift, span, textMax, underWay, zoneOf } from './plan.mjs';

const $ = (id) => document.getElementById(id);
const COLUMN = 42; // px per day (planner.css: --col)
const BEFORE = 14; // days shown before today
const DAYS = 400; // days shown in all: a year and a bit, so every holiday is on it
let tv = null; // what the TV last said: its app version and the stories it knows (api/tv)

let catalogue = { stories: {} };
let plan = { bookings: [] };
let chosen = null; // the id of the booking being looked at
let previewDay = null; // which of its days the preview shows
// The weather in the preview: one kind of sky, and any of the extras. These are the app's own
// address settings (Slowfire's README has the table of looks).
const SKIES = {
  Clear: {},
  'Some cloud': { weather: 'partlycloudy', cloud: '0.45' },
  Overcast: { weather: 'cloudy', cloud: '1' },
  'Light rain': { weather: 'rainy' },
  'Heavy rain': { weather: 'pouring' },
  Snowing: { weather: 'snowy' },
  Fog: { weather: 'fog' },
};
const EXTRAS = {
  Windy: { wind: '45' },
  'Snow on the ground': { snow: '1' },
  Frost: { frost: '1' },
};
let sky = 'Clear';
const extras = new Set();
// How fast the preview's clock runs once set (an hour of the day passes in…).
const SPEEDS = { Still: 0, 'Real time': 1, 'An hour a minute': 60, 'An hour in 6 s': 600, 'An hour in 2 s': 1800 };
let speed = 'Still';
// The moon: where the real one will be, or one staged low ahead (Slowfire's ?moon).
const MOONS = { 'The real moon': {}, Full: { moon: '1' }, Half: { moon: '0.5' }, Crescent: { moon: '0.15', waning: '1' }, None: { moon: '0' } };
let moon = 'The real moon';
let showCast = false;
/** What the fox folk would wear in the weather chosen. */
const outfitFor = () =>
  /rain/i.test(sky) ? 'rain' : extras.has('Snow on the ground') ? 'ski' : sky === 'Snowing' ? 'winter' : 'autumn';
const today = dayOf(new Date());
const firstDay = shift(today, -BEFORE);
const column = (day) => Math.round((dateOf(day) - dateOf(firstDay)) / 86400000);
const storyOf = (booking) => catalogue.stories[booking.story];
const nameOf = (booking) => {
  const story = storyOf(booking);
  const extra = booking.settings.name ? `: ${booking.settings.name}` : '';
  return `${story ? story.title : booking.story}${extra}`;
};
/** A holiday booked here before the TV booked them itself: kept, as it was, for older TV apps. */
const kept = (booking) => byTv(storyOf(booking));
const KEPT_NOTE =
  'From Slowfire 0.41 your TV books the holidays itself (in its own menu). This booking stays only for a TV on an older app; it can be removed, not changed.';
const pretty = (day) =>
  dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

// ---- Talking to the hub ----
function say(text, bad = false) {
  $('saved').textContent = text;
  $('saved').classList.toggle('bad', bad);
}
async function load() {
  catalogue = await (await fetch('stories.json')).json();
  plan = await (await fetch('api/plan')).json();
  try {
    tv = await (await fetch('api/tv')).json();
  } catch {
    tv = null;
  }
}
const lastDay = shift(firstDay, DAYS - 1);
/** Save the calendar. If the hub refuses it, say why and take back what the hub has. */
async function save(what) {
  say('Saving…');
  try {
    const response = await fetch('api/plan', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(plan),
    });
    const answer = await response.json();
    if (!response.ok) {
      say(`Not saved: ${(answer.problems ?? ['unknown problem']).join(' ')}`, true);
      plan = await (await fetch('api/plan')).json();
    } else {
      plan = answer;
      say(`${what} Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}; the TV follows within a minute.`);
    }
  } catch {
    say('Not saved: the hub did not answer.', true);
  }
  draw();
}

/** Ask a yes/no question in a dialog. Resolves true for yes. */
function ask(title, text, yes) {
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  const dialog = $('ask');
  dialog.returnValue = 'no';
  dialog.showModal();
  $('ask-no').focus();
  return new Promise((done) => dialog.addEventListener('close', () => done(dialog.returnValue === 'yes'), { once: true }));
}
/**
 * May this booking be moved (or changed in a way that moves what is built)? A story that is
 * under way, now or at its new place, is asked about twice: the scene follows the calendar
 * exactly, so things already built can go back to half-built, or days be skipped.
 */
async function mayMove(booking, toDay) {
  const story = storyOf(booking);
  const moved = { ...booking, day: toDay };
  if (!underWay(booking, story, today) && !underWay(moved, story, today)) return true;
  const first = await ask(
    `${nameOf(booking)} is already under way`,
    `Moving it to ${pretty(toDay)} changes what stands in the meadow today: the scene always shows exactly what the calendar says, so things already built can go back to half-built, or days of building be skipped.`,
    'Move it anyway',
  );
  if (!first) return false;
  return ask(
    'Are you sure?',
    `Anyone watching the TV will see the change within a minute. ${nameOf(booking)} would then run ${pretty(span(moved, story).first)} to ${pretty(span(moved, story).last)}.`,
    `Yes, move to ${pretty(toDay)}`,
  );
}

// ---- The timeline ----
function drawDays() {
  const days = $('days');
  days.style.setProperty('--count', DAYS);
  $('rows').style.setProperty('--count', DAYS);
  days.replaceChildren();
  for (let i = 0; i < DAYS; i++) {
    const day = shift(firstDay, i);
    const date = dateOf(day);
    const cell = document.createElement('div');
    cell.className = 'd';
    if (date.getDay() === 0 || date.getDay() === 6) cell.classList.add('weekend');
    if (day === today) cell.classList.add('today');
    const month = date.getDate() === 1 || i === 0 ? date.toLocaleDateString(undefined, { month: 'short' }) : '';
    cell.innerHTML = `<span class="m">${month}</span><b>${date.getDate()}</b>${date.toLocaleDateString(undefined, { weekday: 'narrow' })}`;
    days.append(cell);
  }
}
function drawRows() {
  const rows = $('rows');
  rows.replaceChildren();
  for (let i = 0; i < DAYS; i++) {
    const date = dateOf(shift(firstDay, i));
    if (date.getDay() !== 0 && date.getDay() !== 6) continue;
    const shade = document.createElement('div');
    shade.className = 'shade weekend';
    shade.style.left = `${i * COLUMN}px`;
    rows.append(shade);
  }
  const now = document.createElement('div');
  now.className = 'now';
  now.style.left = `${(BEFORE + (new Date().getHours() + new Date().getMinutes() / 60) / 24) * COLUMN}px`;
  rows.append(now);
  if (!plan.bookings.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Nothing is planned yet. Add a story above; it lands a week from today and can be dragged from there.';
    rows.append(empty);
  }
  for (const booking of plan.bookings) {
    const story = storyOf(booking);
    if (!story) continue;
    const row = document.createElement('div');
    row.className = 'row';
    // A bar for each time it comes round on the timeline (every year, for a yearly story).
    for (const { day, years } of occurrences(booking, story, firstDay, lastDay)) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.classList.toggle('chosen', booking.id === chosen);
      bar.classList.toggle('off', booking.off === true);
      bar.classList.toggle('kept', kept(booking));
      bar.classList.toggle('clash', clashes(booking, plan, catalogue, firstDay, lastDay).length > 0);
      const { first } = span({ ...booking, day }, story);
      bar.style.left = `${column(first) * COLUMN + 2}px`;
      const more = extraDays(booking, story); // (a story as long as the booking says: the get well gift)
      bar.style.width = `${(story.buildDays + 1 + more + story.tidyDays) * COLUMN - 4}px`;
      bar.title = kept(booking)
        ? `${nameOf(booking)}: kept for older TV apps (the TV books it itself from 0.41)`
        : `${nameOf(booking)}: from ${pretty(first)}, the day is ${pretty(day)}${story.repeat === 'yearly' ? ' (every year)' : ''}`;
      for (const [kind, days] of [['build', story.buildDays], ['big', 1 + more], ['tidy', story.tidyDays]]) {
        const part = document.createElement('div');
        part.className = kind;
        part.style.flex = `${days} 0 0`;
        bar.append(part);
      }
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = kept(booking) ? `${nameOf(booking)} (older TVs only)` : nameOf(booking) + countedUp(booking, story, years);
      bar.append(label);
      drag(bar, booking);
      row.append(bar);
    }
    rows.append(row);
  }
}
/** For a yearly story: its numbers that count up each year (an age), as they are that year. */
function countedUp(booking, story, years) {
  const counted = (story.settings ?? []).filter((s) => s.yearly && s.type === 'number');
  if (!years || !counted.length) return story.repeat === 'yearly' && years ? ` (year ${years + 1})` : '';
  return counted.map((s) => ` · ${s.label}: ${Number(booking.settings[s.key] ?? s.default) + years}`).join('');
}
/** Month buttons over the timeline: a click scrolls to the month's first day. */
function drawMonths() {
  const nav = $('months');
  nav.replaceChildren();
  for (let i = 0; i < DAYS; i++) {
    const date = dateOf(shift(firstDay, i));
    if (date.getDate() !== 1 && i !== 0) continue;
    const chip = Object.assign(document.createElement('button'), {
      type: 'button',
      textContent: date.toLocaleDateString(undefined, { month: 'short', year: i === 0 || date.getMonth() === 0 ? 'numeric' : undefined }),
    });
    chip.addEventListener('click', () => $('scroller').scrollTo({ left: Math.max(0, i * COLUMN - 20), behavior: 'smooth' }));
    nav.append(chip);
  }
}
/** Dragging a bar sideways moves its story by whole days; a click without moving chooses it. */
function drag(bar, booking) {
  bar.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    bar.setPointerCapture(down.pointerId);
    const from = parseFloat(bar.style.left);
    let by = 0;
    const move = (event) => {
      by = Math.round((event.clientX - down.clientX) / COLUMN);
      bar.classList.toggle('dragging', by !== 0);
      bar.style.left = `${from + by * COLUMN}px`;
    };
    const up = async () => {
      bar.removeEventListener('pointermove', move);
      bar.classList.remove('dragging');
      if (by === 0) return choose(booking.id);
      if (kept(booking)) return draw(); // (kept as it was: not moved)
      const toDay = shift(booking.day, by);
      if (await mayMove(booking, toDay)) {
        booking.day = toDay;
        chosen = booking.id;
        previewDay = null;
        await save(`${nameOf(booking)} moved to ${pretty(toDay)}.`);
      } else draw();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up, { once: true });
    bar.addEventListener('pointercancel', () => draw(), { once: true });
  });
}

/**
 * What to warn about for a booking: another story wanting the same ground at the same time, and
 * a story the TV cannot play yet (it learns story files from the hub within ten minutes; a story
 * in the app's own code needs a newer app installed).
 */
function warningsFor(booking, story) {
  const list = [];
  const seen = new Set();
  for (const { other, day } of clashes(booking, plan, catalogue, firstDay, lastDay)) {
    if (seen.has(other.id)) continue;
    seen.add(other.id);
    list.push(
      other.tv
        ? `Shares its ground (${zoneOf(booking, story)}) with the TV's own ${nameOf(other)} around ${pretty(day)}, if the TV has it switched on: both would build in the same place. Move this one, or choose another place for it.`
        : `Shares its ground (${zoneOf(booking, story)}) with ${nameOf(other)} around ${pretty(day)}: both would build in the same place. Move one of them, or choose another place for it.`,
    );
  }
  if (tv?.stories && !tv.stories.includes(booking.story))
    list.push(
      story.file
        ? `The TV has not loaded this story yet (it was last heard from ${tvWhen()}). It picks up new stories from the hub within ten minutes while it is on.`
        : `The TV's app (${tv.app}) does not have this story: it needs a newer Slowfire installed on the TV.`,
    );
  return list;
}
const tvWhen = () => (tv?.at ? new Date(tv.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

// ---- The chosen story: its settings ----
function field(labelText, input) {
  const label = document.createElement('label');
  label.append(Object.assign(document.createElement('span'), { textContent: labelText }), input);
  return label;
}
function drawDetails() {
  const box = $('details');
  box.replaceChildren();
  const booking = plan.bookings.find((b) => b.id === chosen);
  if (!booking) {
    box.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Click a story on the timeline to change it and to preview its days.' }));
    return;
  }
  const story = storyOf(booking);
  const days = span(booking, story);
  box.append(
    Object.assign(document.createElement('h2'), { textContent: nameOf(booking) }),
    Object.assign(document.createElement('p'), { className: 'summary', textContent: story.summary }),
  );
  if (kept(booking)) {
    box.append(Object.assign(document.createElement('p'), { className: 'spanned', textContent: KEPT_NOTE }));
    box.append(removeButton(booking));
    return;
  }
  for (const text of warningsFor(booking, story))
    box.append(Object.assign(document.createElement('p'), { className: 'warning', textContent: text }));
  if (story.repeat === 'yearly')
    box.append(
      Object.assign(document.createElement('p'), {
        className: 'spanned',
        textContent: 'It comes round every year on this date (from this year on); numbers like an age count up by themselves.',
      }),
    );
  const day = Object.assign(document.createElement('input'), { type: 'date', value: booking.day });
  day.addEventListener('change', async () => {
    if (!dateOf(day.value) || day.value === booking.day) return;
    if (await mayMove(booking, day.value)) {
      booking.day = day.value;
      previewDay = null;
      await save(`${nameOf(booking)} moved to ${pretty(booking.day)}.`);
    } else draw();
  });
  box.append(field('The big day', day));
  box.append(
    Object.assign(document.createElement('p'), {
      className: 'spanned',
      textContent: `Building starts ${pretty(days.first)}. Everything is revealed at ${String(story.revealHour).padStart(2, '0')}:00 on ${pretty(booking.day)}. Cleared away by the end of ${pretty(days.last)}.`,
    }),
  );
  for (const setting of story.settings) {
    let input;
    if (setting.type === 'choice') {
      input = document.createElement('select');
      for (const choice of setting.choices) input.append(new Option(choice, choice, false, booking.settings[setting.key] === choice));
    } else {
      input = Object.assign(document.createElement('input'), {
        type: setting.type === 'number' ? 'number' : 'text',
        value: booking.settings[setting.key] ?? setting.default,
      });
      if (setting.type === 'number') Object.assign(input, { min: setting.min ?? 0, max: setting.max ?? 999 });
      else input.maxLength = textMax(setting);
    }
    input.addEventListener('change', () => {
      booking.settings[setting.key] = setting.type === 'number' ? Number(input.value) : input.value;
      void save(`${setting.label} changed.`);
    });
    box.append(field(setting.label, input));
  }
  const off = Object.assign(document.createElement('input'), { type: 'checkbox', checked: booking.off !== true });
  off.addEventListener('change', () => {
    booking.off = !off.checked;
    void save(off.checked ? 'Switched on.' : 'Switched off: it stays in the plan but nothing shows.');
  });
  const check = document.createElement('label');
  check.className = 'check';
  check.append(off, 'Show it on the TV');
  box.append(check);
  box.append(removeButton(booking));
}
function removeButton(booking) {
  const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'danger', textContent: 'Remove from the calendar' });
  remove.addEventListener('click', async () => {
    const sure = await ask(
      `Remove ${nameOf(booking)}?`,
      kept(booking)
        ? 'It disappears from the calendar, and from a TV on an older app. A TV on Slowfire 0.41 or newer keeps its own holidays. This cannot be undone here.'
        : 'It disappears from the calendar and from the TV. This cannot be undone here.',
      'Remove it',
    );
    if (!sure) return;
    plan.bookings = plan.bookings.filter((b) => b !== booking);
    chosen = null;
    await save('Removed.');
  });
  return remove;
}

// ---- The preview: the app itself, set to a moment ----
let playing = false;
const hourText = (hour) => `${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`;
function drawPreview() {
  const chips = $('chips');
  chips.replaceChildren();
  const booking = plan.bookings.find((b) => b.id === chosen);
  // With nothing chosen: today, with whatever is planned.
  const story = booking ? storyOf(booking) : null;
  const days = booking ? span(booking, story) : { first: today, last: today };
  if (!previewDay || previewDay < days.first || previewDay > days.last) previewDay = booking ? booking.day : today;
  for (let day = days.first; day <= days.last; day = shift(day, 1)) {
    const chip = Object.assign(document.createElement('button'), {
      type: 'button',
      textContent: dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
    });
    chip.classList.toggle('on', day === previewDay);
    chip.classList.toggle('big', booking && day === booking.day);
    chip.addEventListener('click', () => {
      previewDay = day;
      playing = false;
      drawPreview();
    });
    chips.append(chip);
  }
  const hour = Number($('hour').value);
  $('hour-text').textContent = hourText(hour);
  $('play').textContent = playing ? 'Stop' : 'Play the day';
  // The app takes the whole calendar and the moment in its address. Playing runs an hour of
  // the story for every two seconds.
  const query = new URLSearchParams({
    plan: JSON.stringify(plan),
    at: `${previewDay}T${hourText(playing ? 7 : hour)}`,
    rate: playing ? '1800' : String(SPEEDS[speed]),
    birds: 'synthetic',
    ...SKIES[sky],
    ...Object.assign({}, ...[...extras].map((name) => EXTRAS[name])),
    ...MOONS[moon],
    // The fox folk side by side behind the fire, dressed for the weather chosen.
    ...(showCast ? { outfits: Array(7).fill(outfitFor()).join(','), doing: 'stand' } : {}),
  });
  const address = `app/index.html?${query}`;
  if ($('screen').dataset.address !== address) {
    $('screen').dataset.address = address;
    $('screen').src = address;
  }
}
/** The weather buttons: one sky at a time; the extras each on or off. */
function drawWeather() {
  const skies = $('sky');
  skies.replaceChildren();
  for (const name of Object.keys(SKIES)) {
    const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
    chip.classList.toggle('on', name === sky);
    chip.addEventListener('click', () => {
      sky = name;
      drawWeather();
      drawPreview();
    });
    skies.append(chip);
  }
  const more = $('extras');
  more.replaceChildren();
  for (const name of Object.keys(EXTRAS)) {
    const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: name, className: 'toggle' });
    chip.classList.toggle('on', extras.has(name));
    chip.addEventListener('click', () => {
      if (extras.has(name)) extras.delete(name);
      else extras.add(name);
      drawWeather();
      drawPreview();
    });
    more.append(chip);
  }
  const chips = (id, names, current, pick) => {
    const box = $(id);
    box.replaceChildren();
    for (const name of names) {
      const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
      chip.classList.toggle('on', name === current);
      chip.addEventListener('click', () => {
        pick(name);
        drawWeather();
        drawPreview();
      });
      box.append(chip);
    }
  };
  chips('speeds', Object.keys(SPEEDS), speed, (name) => {
    speed = name;
    playing = false;
  });
  chips('moon', Object.keys(MOONS), moon, (name) => (moon = name));
  $('cast').classList.toggle('on', showCast);
}
drawWeather();
$('cast').addEventListener('click', () => {
  showCast = !showCast;
  drawWeather();
  drawPreview();
});

// When the preview has loaded: its list of events to play (marked: those that would come by
// themselves at this moment), and any story files it could not load.
$('screen').addEventListener('load', () => {
  const app = $('screen').contentWindow?.__fire;
  const box = $('events');
  box.replaceChildren();
  if (!app?.events) return;
  for (const { kind, fits } of app.events()) {
    const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: kind });
    chip.classList.toggle('fits', fits);
    chip.title = fits ? 'Would come by itself at this moment' : 'Would not come by itself now (it plays anyway)';
    chip.addEventListener('click', () => $('screen').contentWindow?.__fire?.event(kind));
    box.append(chip);
  }
  const problems = app.storyProblems?.() ?? [];
  $('problems').hidden = !problems.length;
  $('problems').textContent = problems.map(([file, list]) => `${file} could not be loaded: ${list.join('; ')}.`).join(' ');
});

let waiting = 0;
$('hour').addEventListener('input', () => {
  $('hour-text').textContent = hourText(Number($('hour').value));
  playing = false;
  clearTimeout(waiting);
  waiting = setTimeout(drawPreview, 300); // (the picture is redrawn when the slider rests)
});
$('play').addEventListener('click', () => {
  playing = !playing;
  drawPreview();
});

function choose(id) {
  chosen = chosen === id ? null : id;
  previewDay = null;
  draw();
}
function draw() {
  drawRows();
  drawDetails();
  drawPreview();
}

$('add').addEventListener('click', async () => {
  const kind = $('add-story').value;
  const story = catalogue.stories[kind];
  if (!story) return;
  // A new story lands with its building starting tomorrow at the earliest, so nothing is
  // already under way; it can be dragged from there.
  let id = `${kind}-${dayOf(new Date()).replace(/-/g, '')}`;
  for (let n = 2; plan.bookings.some((b) => b.id === id); n++) id = `${kind}-${dayOf(new Date()).replace(/-/g, '')}-${n}`;
  const settings = {};
  for (const setting of story.settings) settings[setting.key] = setting.default;
  plan.bookings.push({ id, story: kind, day: shift(today, story.buildDays + 2), settings });
  chosen = id;
  previewDay = null;
  await save(`${story.title} added.`);
});

try {
  await load();
  // (not the holidays: the TV books those itself, from its own menu)
  for (const [kind, story] of Object.entries(catalogue.stories)) if (!byTv(story)) $('add-story').append(new Option(story.title, kind));
  drawMonths();
  drawDays();
  draw();
  $('scroller').scrollLeft = 0;
  say(plan.bookings.length ? '' : 'Nothing planned yet.');
  // The app for the preview is not part of this repository: the hub fetches it from
  // builds.slowfire.tv. Until it has one, the preview says so instead of showing an empty frame.
  const app = await fetch('app/version.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  $('preview-controls').hidden = !app;
  $('no-preview').hidden = !!app;
  // (When the TV runs a version that is not published, the preview shows the newest instead.)
  const other = tv?.app && app?.app && tv.app !== app.app ? ` (the TV runs ${tv.app})` : '';
  $('app-version').textContent = app?.app ? `Slowfire ${app.app}${other}` : '';
} catch {
  say('The hub did not answer. Reload the page.', true);
}
