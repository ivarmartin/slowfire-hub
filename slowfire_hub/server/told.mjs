// What each TV did with a message from Home Assistant, as it tells the hub (agreed with Engine,
// 13 Dec 2026). The TV is the authority on what its banner can draw; the hub only passes on what
// the TV says, so nothing from Home Assistant is dropped without a word.
//
// A TV adds to its fire poll (GET /fire, every few seconds):
//   told=<seq>.<result>[,<seq>.<result>…]   at most 5, the oldest first
// where seq is the message's happening number and result one of RESULTS:
//   asked        the banner was asked for (the foxes raise it over a few minutes)
//   busy         a banner already stands, or there is no ground for one: dropped
//   off          the Emberfolk are switched off on this TV, so no banner: dropped
//   cannot-draw  the banner cannot draw its letters: dropped
//   old          it reached the TV more than 30 seconds late: not shown
// No words, ever. A TV that was off sends nothing for a message ("not seen"). A TV sends a result
// again if its poll was not answered, so the same seq from the same TV counts once.
// Kept in memory only.

/** The results a TV can tell. These words are fixed once shipped: automations match on them. */
export const RESULTS = ['asked', 'busy', 'off', 'cannot-draw', 'old'];
export const MOST = 5;
/** How many seqs a TV's repeats are remembered for. */
const REMEMBER = 50;

/** The `told` of a fire poll: [{ seq, result }], at most 5; what is not in this shape is ignored. */
export function toldOf(params) {
  const raw = params.get('told');
  if (raw === null || raw.length > 200) return [];
  const out = [];
  for (const item of raw.split(',')) {
    const m = /^(\d{1,12})\.([a-z-]{1,12})$/.exec(item);
    if (!m || !RESULTS.includes(m[2])) continue;
    out.push({ seq: Number(m[1]), result: m[2] });
    if (out.length === MOST) break;
  }
  return out;
}

/**
 * @param {object} o
 * @param {(seq: number) => boolean} o.isMessage whether seq is a message the hub still holds
 * @param {() => number} [o.now]
 */
export function createTold({ isMessage, now = Date.now }) {
  /** TV id -> { seen: Map(seq -> result), last: { seq, result, at } | null } */
  const tvs = new Map();
  return {
    /** A TV's poll told these; returns the ones that are new (each counts once per TV). */
    report(id, list) {
      const fresh = [];
      for (const { seq, result } of list) {
        if (!isMessage(seq)) continue;
        let s = tvs.get(id);
        if (!s) tvs.set(id, (s = { seen: new Map(), last: null }));
        if (s.seen.has(seq)) continue;
        s.seen.set(seq, result);
        if (s.seen.size > REMEMBER) s.seen.delete(s.seen.keys().next().value);
        s.last = { seq, result, at: now() };
        fresh.push({ seq, result });
      }
      return fresh;
    },
    /** The last thing a TV told about a message ({ seq, result, at }), or null. */
    of: (id) => tvs.get(id)?.last ?? null,
    forget: (id) => tvs.delete(id),
  };
}
