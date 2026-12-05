// The calendar: a list of bookings, each one story placed on a day. Plain functions (no files,
// no network) so they can be tested: checking what the planner sends before it is saved, and
// the day arithmetic the planner and the server share.
//
// A booking: { id, story, day: "2026-12-11", settings: { … }, off?: true }
// The same shape the Slowfire app reads (its src/story/plan.ts).

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2026-12-11" as a date at local midnight, or null if it is not a real date. */
export function dateOf(day) {
  const match = DAY.exec(String(day ?? ''));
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
  const setting = (story.settings ?? []).find((s) => s.key === story.lasts);
  const days = Number(booking.settings?.[story.lasts] ?? setting?.default ?? 1);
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
  return String(story.zone ?? '').replace(/\{(\w+)\}/g, (_, key) => String(booking.settings?.[key] ?? ''));
}

/** Zones that share ground (Slowfire's zones.ts: "across" covers most of "left"). */
const SHARE = { across: ['left'], left: ['across'] };
/**
 * Other bookings that want the same ground at the same time as `booking` (any year, for yearly
 * ones), within `from`…`to`: [{ other, day }].
 */
export function clashes(booking, plan, catalogue, from, to) {
  const story = catalogue.stories[booking.story];
  if (!story || booking.off) return [];
  const mine = zoneOf(booking, story);
  if (!mine) return [];
  const found = [];
  for (const other of plan.bookings) {
    if (other.id === booking.id || other.off) continue;
    const theirs = catalogue.stories[other.story];
    if (!theirs) continue;
    const zone = zoneOf(other, theirs);
    if (zone !== mine && !(SHARE[mine] ?? []).includes(zone)) continue;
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
  for (const [index, item] of list.entries()) {
    const where = `Booking ${index + 1}`;
    if (!item || typeof item !== 'object') {
      problems.push(`${where} is not a booking.`);
      continue;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) problems.push(`${where}: its id must be lower-case letters, digits and dashes.`);
    else if (seen.has(id)) problems.push(`${where}: the id "${id}" is used twice.`);
    seen.add(id);
    const story = catalogue.stories[item.story];
    if (!story) {
      problems.push(`${where}: there is no story called "${item.story}".`);
      continue;
    }
    if (!dateOf(item.day)) problems.push(`${where}: "${item.day}" is not a date like 2026-12-11.`);
    const settings = {};
    for (const field of story.settings) {
      const given = item.settings ? item.settings[field.key] : undefined;
      if (field.type === 'number') {
        const number = Math.round(Number(given ?? field.default));
        if (!Number.isFinite(number)) problems.push(`${where}: ${field.label} must be a number.`);
        settings[field.key] = Math.min(field.max ?? 999, Math.max(field.min ?? 0, Number.isFinite(number) ? number : field.default));
      } else if (field.type === 'choice') {
        settings[field.key] = field.choices.includes(given) ? given : field.default;
      } else {
        const text = String(given ?? field.default).trim();
        if (text.length > 40) problems.push(`${where}: ${field.label} is longer than 40 letters.`);
        settings[field.key] = text.slice(0, 40);
      }
    }
    bookings.push({ id, story: item.story, day: item.day, settings, ...(item.off === true ? { off: true } : {}) });
  }
  return { plan: { bookings }, problems };
}
