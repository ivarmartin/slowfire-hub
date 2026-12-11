// Copied from slowfire's src/story/calendar.mjs by `pnpm hub`: change it there, never here.
// sha256 5fa3a33c40c696a5e64918f2ab49411a248810d0d2c97c95d159e34112a65633 (of everything below this line)
// The calendar's rules: a list of bookings, each one story placed on a day. Plain functions (no
// files, no network, no page) so they can be tested and shared: the hub's planner and server use
// them (the hub keeps a copy, web/planner/plan.mjs, which `pnpm hub` writes from this file: change
// it here, never there), and the TV's own calendar and the Companion app will. Plain JavaScript,
// as old as the TVs' Chrome 69 runs (no ?. or ??, no flatMap, no Object.fromEntries), so the hub
// runs it in Node without a build and the TV as it is. Its types: calendar.d.mts.
//
// A booking: { id, story, day: "2026-12-11", settings: { … }, off?: true }, the same shape the
// app reads (plan.ts). A story, as the hub's catalogue lists it: { title, buildDays, revealHour,
// tidyDays, settings: [fields], repeat?, lasts?, zone?, bookedBy?, when? }.

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** `value`, or `fallback` when it is undefined or null. */
const or = (value, fallback) => (value === undefined || value === null ? fallback : value);

/** "2026-12-11" as a date at local midnight, or null if it is not a real date. */
export function dateOf(day) {
  const match = DAY.exec(String(or(day, '')));
  if (!match) return null;
  const [year, month, date] = match.slice(1).map(Number);
  const at = new Date(year, month - 1, date);
  return at.getMonth() === month - 1 && at.getDate() === date ? at : null;
}

/** A date as "2026-12-11". */
export function dayOf(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The day `count` days after (or before) `day`. */
export function shift(day, count) {
  const at = dateOf(day);
  if (!at) return day;
  return dayOf(new Date(at.getFullYear(), at.getMonth(), at.getDate() + count));
}

/**
 * How many days longer than one this booking's show goes on: for a story whose length the
 * booking sets (`lasts` names its number setting, e.g. "days": the get well gift), that number
 * less one; otherwise 0.
 */
export function extraDays(booking, story) {
  if (!story.lasts) return 0;
  const setting = or(story.settings, []).find((s) => s.key === story.lasts);
  const given = booking.settings ? booking.settings[story.lasts] : undefined;
  const days = Number(or(given, or(setting ? setting.default : undefined, 1)));
  return Number.isFinite(days) ? Math.max(0, Math.round(days) - 1) : 0;
}

/** The first and last day a booking shows anything, given its story from the catalogue. */
export function span(booking, story) {
  return {
    first: shift(booking.day, -story.buildDays),
    last: shift(booking.day, story.tidyDays + extraDays(booking, story)),
  };
}

/**
 * Every time a booking comes round between `from` and `to` (days like "2026-12-01"): once, or
 * every year for a yearly story (from its first year on). Each: { day, years } (years since the
 * first, which yearly numbers like an age count up by).
 */
export function occurrences(booking, story, from, to) {
  if (story.repeat !== 'yearly') return [{ day: booking.day, years: 0 }];
  const first = dateOf(booking.day);
  if (!first) return [];
  const list = [];
  for (let year = first.getFullYear(); year <= Number(to.slice(0, 4)) + 1; year++) {
    const day = `${year}${booking.day.slice(4)}`;
    const { first: starts, last } = span({ ...booking, day }, story);
    if (last >= from && starts <= to) list.push({ day, years: year - first.getFullYear() });
  }
  return list;
}

/** The ground a booking takes (a zone name), its story's zone with "{setting}" filled in. */
export function zoneOf(booking, story) {
  return String(or(story.zone, '')).replace(/\{(\w+)\}/g, (_, key) =>
    String(or(booking.settings ? booking.settings[key] : undefined, '')),
  );
}

/**
 * The most letters a text setting takes: its story's `max` (the banner's 28, which the TV cuts
 * at too), never more than 40.
 */
export const textMax = (field) =>
  Number.isInteger(field.max) && field.max > 0 ? Math.min(40, field.max) : 40;

// What a text setting may hold (the coordinator, 11 Dec 2026, with the hub's yes: a phone's
// keyboard brings emoji and line breaks, and the cloth draws neither): letters, digits,
// punctuation and spaces, and the plain keyboard signs $ + < = > ^ ` | ~. Anything else is
// dropped: emoji, other signs, control and zero-width characters. A mark (an accent) is kept only
// on a letter kept just before it; an emoji's variation selectors never.
const KEEP = /[\p{L}\p{N}\p{P}$+<=>^`|~ ]/u;
const MARK = /\p{M}/u;
const LETTER = /\p{L}/u;
const SELECTOR = /[︀-️\u{E0100}-\u{E01EF}]/u;
const UNSEEN = /[\p{C}\p{M}]/u;

/**
 * A text setting cleaned: every run of white space (line breaks, tabs) one space, only what
 * KEEP allows, counted and cut by letters as they are seen (code points, never half an emoji) at
 * `most`. Returns { text, dropped, long }: `dropped`, the signs left out (each once); `long`, it
 * was longer than `most`. Everything that takes or draws a text (the hub's planner, the TV's
 * cloth: party-props.ts bannerWords, the Companion app) cleans it with this, so none disagree.
 */
export function cleanText(text, most) {
  const letters = Array.from(
    String(text === undefined || text === null ? '' : text)
      .normalize('NFC')
      .replace(/\s+/g, ' '),
  );
  const kept = [];
  const dropped = [];
  let last = '';
  for (const letter of letters) {
    const mark = MARK.test(letter);
    const ok = SELECTOR.test(letter) ? false : mark ? LETTER.test(last) : KEEP.test(letter);
    if (ok) kept.push(letter);
    else if (!dropped.includes(letter)) dropped.push(letter);
    if (!mark) last = ok ? letter : '';
    else if (!ok) last = '';
  }
  const whole = Array.from(kept.join('').replace(/ {2,}/g, ' ').trim());
  return { text: whole.slice(0, most).join('').trim(), dropped, long: whole.length > most };
}

/** The signs `dropped` as a sentence can show them: those that can be seen, and a word for the rest. */
function shownSigns(dropped) {
  const seen = dropped.filter((sign) => !UNSEEN.test(sign));
  const unseen = dropped.length - seen.length;
  const word = unseen === 1 ? 'an unseen sign' : 'unseen signs';
  return seen.join(' ') + (unseen ? `${seen.length ? ' and ' : ''}${word}` : '');
}

/**
 * What is wrong with a text as cleanText found it, as sentences to show (none when all is well):
 * the one sentence for it everywhere, the hub's bookings (clean, with "Booking <n>: " before
 * each) and the TV's message banner from a phone alike.
 */
export function textProblems(label, cleaned, most) {
  const problems = [];
  if (cleaned.dropped.length)
    problems.push(`${label} has signs the banner cannot draw: ${shownSigns(cleaned.dropped)}.`);
  if (cleaned.long) problems.push(`${label} is longer than ${most} letters.`);
  return problems;
}

// ---- The catalogue: what can be booked, worked out from the story files ----
// The hub gets it from `pnpm hub`; the TV and the Companion app work it out the same way from the
// story files they have, so all three warn and clean alike.

/** A timeline moment like "-5d 08:00" as whole days and the hour: { days: -5, hours: 8 }. */
function offsetOf(text) {
  const m = /^\s*(-?\d+)d(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(text));
  return m ? { days: Number(m[1]), hours: Number(or(m[2], 0)) } : { days: 0, hours: 0 };
}

/**
 * A story file's entry in the catalogue: how many days it reaches before and after its day
 * (from its timeline), the hour of its show, and what a booking of it fills in.
 */
export function catalogueOf(file) {
  const t = file.timeline;
  return {
    title: file.title,
    summary: file.summary,
    buildDays: Math.max(0, -offsetOf(or(t.build, t.show).from).days),
    revealHour: offsetOf(t.show.from).hours,
    tidyDays: Math.max(0, offsetOf(or(t.tidy, t.show).to).days),
    settings: file.settings,
    ...(file.repeat ? { repeat: file.repeat } : {}),
    // (a day that moves with the year, and an end date of its own: format.ts; the planner's bar
    // is still drawn from the booked day, its latest start)
    ...(file.starts ? { starts: file.starts } : {}),
    ...(file.ends ? { ends: file.ends } : {}),
    ...(file.lasts ? { lasts: file.lasts } : {}),
    zone: file.zone,
    file: true,
  };
}

/**
 * The catalogue of these story files, with the holidays the TV books itself marked
 * (`bookedBy: "tv"`, and their day each year, `when`; `held: true` for one held back until its
 * review) from the TV's holiday list (holiday-list.ts: [{ id, story, when, held }]). `base` is any catalogue to start from.
 */
export function catalogueFrom(files, holidays, base) {
  const stories = {};
  const start = base && base.stories ? base.stories : {};
  for (const id of Object.keys(start)) stories[id] = start[id];
  for (const file of files) stories[file.id] = catalogueOf(file);
  for (const holiday of holidays) {
    const story = stories[holiday.id];
    if (!holiday.story || !story) continue;
    stories[holiday.id] = {
      ...story,
      bookedBy: 'tv',
      ...(holiday.when ? { when: holiday.when } : {}),
      // (held back until someone who keeps it has seen it: shown as coming, booked by nobody)
      ...(holiday.held ? { held: true } : {}),
    };
  }
  return { ...(base || {}), stories };
}

/** Zones that share ground (the app's zones.ts: "across" covers most of "left"). */
const SHARE = { across: ['left'], left: ['across'] };
/**
 * Other bookings that want the same ground at the same time as `booking` (any year, for yearly
 * ones), within `from`…`to`: [{ other, day }].
 */
export function clashes(booking, plan, catalogue, from, to) {
  const story = catalogue.stories[booking.story];
  if (!story || booking.off || byTv(story)) return [];
  const mine = zoneOf(booking, story);
  if (!mine) return [];
  const found = [];
  // (the holidays on their usual days, as the TV books them, in place of any booking of them kept
  // for an older app: the TV may have one switched off, but it is safer to warn)
  const others = plan.bookings
    .filter((b) => !byTv(catalogue.stories[b.story]))
    .concat(tvHolidays(catalogue, from, to));
  for (const other of others) {
    if (other.id === booking.id || other.off) continue;
    const listed = catalogue.stories[other.story];
    if (!listed) continue;
    const theirs = other.tv ? { ...listed, repeat: undefined } : listed;
    const zone = zoneOf(other, theirs);
    if (zone !== mine && !or(SHARE[mine], []).includes(zone)) continue;
    for (const a of occurrences(booking, story, from, to)) {
      const one = span({ ...booking, day: a.day }, story);
      for (const b of occurrences(other, theirs, from, to)) {
        const two = span({ ...other, day: b.day }, theirs);
        if (one.first <= two.last && two.first <= one.last) found.push({ other, day: a.day });
      }
    }
  }
  return found;
}

/** Is the booking under way on `today` ("2026-12-08")? Moving such a one un-builds or skips things. */
export function underWay(booking, story, today) {
  if (booking.off) return false;
  const { first, last } = span(booking, story);
  return today >= first && today <= last;
}

/**
 * Make a clean calendar out of whatever was sent, by the catalogue of stories. Returns
 * { plan, problems }: `problems` lists what was wrong, and if it is not empty nothing should be
 * saved. Unknown settings are dropped; missing ones get the catalogue's default.
 */
export function clean(raw, catalogue) {
  const problems = [];
  const list = raw && Array.isArray(raw.bookings) ? raw.bookings : null;
  if (!list) return { plan: { bookings: [] }, problems: ['The calendar has no list of bookings.'] };
  if (list.length > 200) problems.push('More than 200 bookings.');
  const seen = new Set();
  const bookings = [];
  list.forEach((item, index) => {
    const where = `Booking ${index + 1}`;
    if (!item || typeof item !== 'object') {
      problems.push(`${where} is not a booking.`);
      return;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id))
      problems.push(`${where}: its id must be lower-case letters, digits and dashes.`);
    else if (seen.has(id)) problems.push(`${where}: the id "${id}" is used twice.`);
    seen.add(id);
    const story = catalogue.stories[item.story];
    if (!story) {
      problems.push(`${where}: there is no story called "${item.story}".`);
      return;
    }
    if (!dateOf(item.day)) problems.push(`${where}: "${item.day}" is not a date like 2026-12-11.`);
    const settings = {};
    for (const field of story.settings) {
      const given = or(item.settings ? item.settings[field.key] : undefined, field.default);
      if (field.type === 'number') {
        const number = Math.round(Number(given));
        if (!Number.isFinite(number)) problems.push(`${where}: ${field.label} must be a number.`);
        settings[field.key] = Math.min(
          or(field.max, 999),
          Math.max(or(field.min, 0), Number.isFinite(number) ? number : field.default),
        );
      } else if (field.type === 'choice') {
        settings[field.key] = field.choices.includes(given) ? given : field.default;
      } else {
        // (what is wrong is said, so nothing is saved; and the text is still cleaned into `plan`,
        // which is all the hub reads a saved calendar by: an old one is read, never refused)
        const most = textMax(field);
        const cleaned = cleanText(given, most);
        for (const problem of textProblems(field.label, cleaned, most)) problems.push(`${where}: ${problem}`);
        // (nothing left once cleaned, of a text that was not empty: the field's default)
        const { text, dropped } = cleaned;
        settings[field.key] = text || !dropped.length ? text : cleanText(field.default, most).text;
      }
    }
    bookings.push({
      id,
      story: item.story,
      day: item.day,
      settings,
      ...(item.off === true ? { off: true } : {}),
    });
  });
  return { plan: { bookings }, problems };
}

// ---- Holidays: the TV's own (Martin, 9 Dec 2026: "the tv rules all. No booking holidays in ha") ----
// From Slowfire 0.41.0 the TV books holidays itself, from toggles in its own menu. The catalogue
// marks those stories `bookedBy: "tv"` (pnpm hub, from holiday-list.ts) with their day each year
// (`when`). The hub's planner no longer offers them; a booking made before is kept, as it was,
// for TVs on an older app only (they still need it for Christmas), until a later hub drops it.

/** The first app that books holidays itself. */
export const TV_BOOKS_FROM = [0, 41, 0];

/** Is this story one the TV books by itself? */
export const byTv = (story) => Boolean(story) && story.bookedBy === 'tv';

/**
 * Does an app of this version book holidays itself? A version like "0.41.0"; anything else (no
 * version, an older app's own way of saying it, nonsense) counts as an older app, which keeps
 * what it had.
 */
export function booksHolidays(app) {
  const match = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(or(app, '')));
  if (!match) return false;
  const [a, b, c] = match.slice(1).map(Number);
  const [x, y, z] = TV_BOOKS_FROM;
  return a !== x ? a > x : b !== y ? b > y : c >= z;
}

/**
 * The calendar for a TV running `app`: as it is for an older app; without the bookings of
 * stories the TV books itself for one that books them (it would pass them over anyway).
 */
export function planFor(plan, catalogue, app) {
  if (!booksHolidays(app)) return plan;
  return { ...plan, bookings: plan.bookings.filter((b) => !byTv(catalogue.stories[b.story])) };
}

/**
 * What a saved calendar may not become: a booking of a story the TV books itself can be kept
 * (exactly as it was) or removed, never added or changed. Returns a list of problems.
 */
export function heldBack(next, saved, catalogue) {
  const problems = [];
  const before = new Map(saved.bookings.map((b) => [b.id, JSON.stringify(b)]));
  for (const booking of next.bookings) {
    const story = catalogue.stories[booking.story];
    if (!byTv(story)) continue;
    const was = before.get(booking.id);
    if (was === undefined)
      problems.push(
        `${story.title} is booked by the TV itself now (in its own menu): it cannot be added here.`,
      );
    else if (was !== JSON.stringify(booking))
      problems.push(`${story.title} is kept only for TVs on an older app: it can be removed, not changed.`);
  }
  return problems;
}

/** The `nth` such weekday (0 Sunday) of a month (1 the first, -1 the last), or null. */
function nthWeekday(year, month, weekday, nth) {
  const days = new Date(year, month, 0).getDate();
  if (nth > 0) {
    const day = 1 + ((weekday - new Date(year, month - 1, 1).getDay() + 7) % 7) + (nth - 1) * 7;
    return day <= days ? day : null;
  }
  const day = days - ((new Date(year, month - 1, days).getDay() - weekday + 7) % 7) + (nth + 1) * 7;
  return day >= 1 ? day : null;
}
/** Easter Sunday (Western) in a year: [month, day]. */
function easter(year) {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100;
  const d = Math.floor(b / 4),
    e = b % 4,
    f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4),
    k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
}
/** Easter Sunday (Eastern churches) in our calendar: [month, day]. */
function orthodoxEaster(year) {
  const a = year % 4,
    b = year % 7,
    c = year % 19;
  const d = (19 * c + 15) % 30,
    e = (2 * a + 4 * b - d + 34) % 7;
  const apart = Math.floor(year / 100) - Math.floor(year / 400) - 2;
  const date = new Date(year, Math.floor((d + e + 114) / 31) - 1, ((d + e + 114) % 31) + 1 + apart);
  return [date.getMonth() + 1, date.getDate()];
}
/** The day Advent's things come out: the first Advent Sunday if before 1 December, else 1 December. */
function adventStart(year) {
  const date = new Date(year, 11, 25 - (new Date(year, 11, 25).getDay() || 7) - 21);
  return date.getMonth() === 10 ? dayOf(date) : `${year}-12-01`;
}
/**
 * A holiday's day in `year` by its rule (dates.ts's dayOfRule, the same rules; a test holds them
 * alike), or null: no such day that year, or a rule this copy does not know.
 */
export function holidayDay(when, year) {
  if (!when) return null;
  const at = (month, day) => (day ? dayOf(new Date(year, month - 1, day)) : null);
  switch (when.rule) {
    case 'fixed':
      return dateOf(`${year}-${String(when.month).padStart(2, '0')}-${String(when.day).padStart(2, '0')}`)
        ? at(when.month, when.day)
        : null;
    case 'weekday':
      return at(when.month, nthWeekday(year, when.month, when.weekday, when.nth));
    case 'from': {
      const first = new Date(year, when.month - 1, when.day);
      return dayOf(new Date(year, when.month - 1, when.day + ((when.weekday - first.getDay() + 7) % 7)));
    }
    case 'easter': {
      const [month, day] = when.orthodox ? orthodoxEaster(year) : easter(year);
      return dayOf(new Date(year, month - 1, day + or(when.offset, 0)));
    }
    case 'table': {
      const day = when.days ? when.days[String(year)] : undefined;
      // (`offset`: that many days after the table's day, dates.ts: Lantern night)
      return day && dateOf(day) ? shift(day, or(when.shift, 0) + or(when.offset, 0)) : null;
    }
    case 'advent':
      return adventStart(year);
    default:
      return null;
  }
}

/**
 * The holidays the TV books itself, on their usual days between `from` and `to`, as bookings
 * of their own ({ id: "tv-christmas-2030", story, day, settings: {}, tv: true }): for the
 * planner's warnings. The TV may have any of them switched off; the planner cannot know.
 */
export function tvHolidays(catalogue, from, to) {
  const list = [];
  for (const id of Object.keys(catalogue.stories)) {
    const story = catalogue.stories[id];
    // (not one held back until its review: no TV shows it, so it is in nobody's way)
    if (!byTv(story) || !story.when || story.held) continue;
    for (let year = Number(from.slice(0, 4)) - 1; year <= Number(to.slice(0, 4)) + 1; year++) {
      const day = holidayDay(story.when, year);
      if (!day) continue;
      const booking = { id: `tv-${id}-${year}`, story: id, day, settings: {}, tv: true };
      const { first, last } = span(booking, { ...story, repeat: undefined });
      if (last >= from && first <= to) list.push(booking);
    }
  }
  return list;
}
