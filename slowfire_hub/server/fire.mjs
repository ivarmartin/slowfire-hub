// The shared fire: one for every paired TV (the "hub pairing" contract, version 2).
//
// The same rules as the app's own fire (Slowfire's src/fuel.ts; keep the numbers alike):
// - fuel from 1 (full) to 0 (embers), burning down evenly, full to embers in an hour and a half,
//   by the clock, also while nobody watches;
// - a log adds 0.17 (never above 1); none within 3 seconds of the last one thrown ("too-soon");
//   above 0.85 the fire is full: the log is taken but adds nothing ("full"), and the 3 seconds
//   do not start again;
// - water puts the fire out (fuel 0); a surprise leaves the fuel alone.
//
// Kept in the data folder as fire.json ({ fuel, at, lastLog, seq, last }: last is the last
// happening, for Home Assistant's sensor), written after every change
// and at most once a minute otherwise. What happened (logs, surprises, water, shows) is kept in
// memory for ten minutes, the last twenty, so the TVs can each play it.
import { randomInt } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const BURN_SECONDS = 90 * 60;
export const LOG = 0.17;
export const FULL = 0.85;
export const WAIT_SECONDS = 3;
const KEEP_MS = 600_000;
const KEEP_COUNT = 20;
const SAVE_MS = 60_000;

/** What a TV can do to the fire (POST /fire/<kind>). */
export const TV_KINDS = ['log', 'surprise', 'water', 'show'];
/**
 * Everything that can happen, in /fire's list for every paired TV. The last three come only from
 * Home Assistant (triggers, step three) and happen now: nothing is booked, no setting changes. A
 * TV that does not know a kind skips it (0.44 does).
 */
export const KINDS = [...TV_KINDS, 'message', 'gift', 'story'];
/** The most letters of a message: the banner's (Slowfire's BANNER_LETTERS). */
export const MESSAGE_LETTERS = 40;
const TRIGGER_MS = 1000; // at most one message, gift or story a second, from all of Home Assistant

/**
 * A message as the banner takes it: never altered beyond what the banner itself does to spaces
 * (runs of white space are one space; none at either end), never empty, 40 letters at most, no
 * control characters. { text } or { problem } (in the banner's own sentences). The TV checks it
 * again with the banner's full rule when it plays it.
 */
export function messageOf(text) {
  if (typeof text !== 'string' || text.length > 400) return { problem: 'The message is not a text.' };
  const spaced = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (/[\u0000-\u001f\u007f-\u009f]/.test(spaced)) return { problem: 'The message has signs the banner cannot draw.' };
  if (!spaced) return { problem: 'The message has no words.' };
  if (Array.from(spaced).length > MESSAGE_LETTERS) return { problem: `The message is longer than ${MESSAGE_LETTERS} letters.` };
  return { text: spaced };
}
/** A show's name: the first word, a–z, at most 20 letters; null if there is none. */
export const showName = (name) => /[a-z]+/.exec(String(name ?? '').toLowerCase())?.[0].slice(0, 20) ?? null;
/**
 * A gift's or story's name, or a story's part, as the TV knows them (`advent-star`, `kits-play`):
 * a to z and '-', 1 to 20, not starting or ending with '-'; anything else is null, never cut short.
 */
export const storyName = (name) => {
  const s = String(name ?? '').trim().toLowerCase();
  return /^[a-z](?:[a-z-]{0,18}[a-z])?$/.test(s) ? s : null;
};

/** The last happening as kept in fire.json (for Home Assistant's sensor), or null. */
const lastOf = (h) =>
  h && KINDS.includes(h.kind) && Number.isFinite(h.at)
    ? {
        kind: h.kind,
        at: h.at,
        from: ['tv', 'button', 'automation'].includes(h.from) ? h.from : 'tv',
        ...(typeof h.result === 'string' ? { result: h.result } : {}),
        ...(h.kind === 'show' && showName(h.name) ? { name: showName(h.name) } : {}),
        ...(['gift', 'story'].includes(h.kind) && storyName(h.name) ? { name: storyName(h.name) } : {}),
        ...(h.kind === 'story' && storyName(h.part) ? { part: storyName(h.part) } : {}),
        // (A message's words are not kept here: only that one came.)
      }
    : null;

export function createFire({ file, now = Date.now, seed = () => randomInt(0, 2 ** 32) }) {
  let fire = { fuel: 1, at: now(), lastLog: null, seq: 0, last: null };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (Number.isFinite(saved.fuel) && Number.isFinite(saved.at)) {
      fire = {
        fuel: Math.min(1, Math.max(0, saved.fuel)),
        at: saved.at,
        lastLog: Number.isFinite(saved.lastLog) ? saved.lastLog : null,
        seq: Number.isSafeInteger(saved.seq) && saved.seq >= 0 ? saved.seq : 0,
        last: lastOf(saved.last),
      };
    }
  } catch {
    // The very first start: a full fire.
  }
  let savedAt = 0;
  const save = () => {
    writeFileSync(file + '.new', JSON.stringify(fire) + '\n');
    renameSync(file + '.new', file);
    savedAt = now();
  };
  let happened = [];
  let lastTrigger = null;

  /** Bring the fire up to now: it has burnt down. A clock set back counts as no time passed. */
  function advance() {
    const t = now();
    fire.fuel = Math.max(0, fire.fuel - Math.max(0, t - fire.at) / 1000 / BURN_SECONDS);
    fire.at = t;
    if (fire.lastLog !== null && fire.lastLog > t) fire.lastLog = t;
    happened = happened.filter((h) => t - h.at < KEEP_MS).slice(-KEEP_COUNT);
    if (t - savedAt >= SAVE_MS) save();
    return t;
  }

  return {
    /**
     * Something happens to the fire. kind: log, surprise, water or show (with a name); from: tv,
     * button or automation; source: which TV or entity (for the planner only). Returns the
     * happening, or null for a show without a name.
     */
    act(kind, { from = 'tv', name, source } = {}) {
      if (!TV_KINDS.includes(kind)) return null;
      const t = advance();
      const h = { seq: 0, kind, at: t, from, ...(source ? { source: String(source).slice(0, 80) } : {}) };
      if (kind === 'log') {
        if (fire.lastLog !== null && (t - fire.lastLog) / 1000 < WAIT_SECONDS) h.result = 'too-soon';
        else if (fire.fuel > FULL) h.result = 'full';
        else {
          fire.fuel = Math.min(1, fire.fuel + LOG);
          fire.lastLog = t;
          h.result = 'thrown';
        }
      }
      if (kind === 'water') fire.fuel = 0;
      if (kind === 'surprise') h.seed = seed();
      if (kind === 'show') {
        h.name = showName(name);
        if (!h.name) return null;
      }
      h.seq = ++fire.seq;
      fire.last = lastOf(h);
      happened.push(h);
      happened = happened.slice(-KEEP_COUNT);
      save();
      return h;
    },

    /**
     * A trigger from Home Assistant: a message ({ text }), a gift ({ name }) or a story ({ name,
     * part? }), now. Returns { happening } or { problem }.
     */
    trigger(kind, { from = 'automation', text, name, part, source } = {}) {
      if (!['message', 'gift', 'story'].includes(kind)) return { problem: `There is no "${String(kind).slice(0, 20)}".` };
      const t = advance();
      const h = { seq: 0, kind, at: t, from, ...(source ? { source: String(source).slice(0, 80) } : {}) };
      if (kind === 'message') {
        const m = messageOf(text);
        if (m.problem) return m;
        h.text = m.text;
      } else {
        h.name = storyName(name);
        if (!h.name) return { problem: `A ${kind} needs a name: a to z and -, at most 20 (like advent-star).` };
        if (kind === 'story' && part !== undefined && part !== null && part !== '') {
          h.part = storyName(part);
          if (!h.part) return { problem: 'A story part is a to z and -, at most 20 (like kits-play).' };
        }
      }
      if (lastTrigger !== null && t - lastTrigger < TRIGGER_MS && t >= lastTrigger) return { problem: 'One at a time: wait a second.' };
      lastTrigger = t;
      h.seq = ++fire.seq;
      fire.last = lastOf(h);
      happened.push(h);
      happened = happened.slice(-KEEP_COUNT);
      save();
      return { happening: h };
    },

    /** The last thing that happened to the fire (kept across restarts), or null. */
    last: () => fire.last,

    /** The kind of a message or story the hub still holds, else null (what a TV may tell about: told.mjs). */
    kindOf: (seq) => happened.find((h) => h.seq === seq && (h.kind === 'message' || h.kind === 'story'))?.kind ?? null,

    /**
     * The fire now, and (with `since`) what happened after that seq. For TVs, without the
     * happenings' sources (`withSources` is the planner's).
     */
    view(since, withSources = false) {
      advance();
      const after = Number(since);
      const list = since === undefined || since === null || since === '' || !Number.isFinite(after) ? [] : happened.filter((h) => h.seq > after);
      return {
        fuel: fire.fuel,
        at: fire.at,
        seq: fire.seq,
        happened: withSources ? list : list.map(({ source, ...h }) => h),
      };
    },
  };
}
