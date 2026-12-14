// What each TV did with a message or a story ask from Home Assistant, as it tells the hub (agreed
// with Engine, 13 Dec 2026; the story words with Stories, docs/story-moments.md). The TV is the
// authority on what it can do; the hub only passes on what the TV says, so nothing from Home
// Assistant is dropped without a word.
//
// A TV adds to its fire poll (GET /fire, every few seconds):
//   told=<seq>.<word>[,<seq>.<word>…]   at most 5, the oldest first
// where seq is the happening's number (a message or a story) and word one of its WORDS:
//   message: asked        the banner was asked for (the foxes raise it over a few minutes)
//            busy         a banner already stands, or there is no ground for one: dropped
//            off          the Emberfolk are switched off on this TV, so no banner: dropped
//            cannot-draw  the banner cannot draw its letters: dropped
//            old          it reached the TV more than 30 seconds late: not shown
//   story:   asked        taken: played within 5 minutes once its figures are free, or let go;
//                         one more word follows on the same seq:
//            playing      the first figure the moment took has set off, or
//            let-go       the ask is given up
//            showing      (part left out) the story is in its show on this TV now
//            not-showing, unknown, held, off, busy, cooldown, not-yet, nobody-about, old:
//                         refused, as docs/story-moments.md says
// No words of a message, no times, no names, ever. A TV that was off sends nothing ("not seen").
// A TV sends a result again if its poll was not answered, so the same word on the same seq from
// the same TV counts once. Only a story's "asked" may be followed by another word, and only by one.
// Kept in memory only.

/** What a TV can tell, by what it is about. Fixed once shipped: automations match on them. */
export const WORDS = {
  message: ['asked', 'busy', 'off', 'cannot-draw', 'old'],
  story: ['asked', 'playing', 'let-go', 'showing', 'not-showing', 'unknown', 'held', 'off', 'busy', 'cooldown', 'not-yet', 'nobody-about', 'old'],
};
/** What may follow a story's "asked", once, on the same seq. */
const AFTER_ASKED = ['playing', 'let-go'];
/** (The message words, by their first name.) */
export const RESULTS = WORDS.message;
export const ABOUT = Object.keys(WORDS);
const ANY = new Set(Object.values(WORDS).flat());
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
    if (!m || !ANY.has(m[2])) continue;
    out.push({ seq: Number(m[1]), result: m[2] });
    if (out.length === MOST) break;
  }
  return out;
}

/**
 * @param {object} o
 * @param {(seq: number) => string | null} o.kindOf the kind of a happening the hub still holds
 * @param {() => number} [o.now]
 */
export function createTold({ kindOf, now = Date.now }) {
  /** TV id -> { seen: Map(seq -> { result, about }), last: { message?, story? }: { seq, result, at } } */
  const tvs = new Map();
  return {
    /** A TV's poll told these; returns the new ones ({ seq, result, about }), each word once per TV. */
    report(id, list) {
      const fresh = [];
      for (const { seq, result } of list) {
        let s = tvs.get(id);
        const before = s?.seen.get(seq);
        // What the seq was about is kept with its first word: the second can come after the hub's
        // list of happenings (the last 20) has moved on.
        const about = before?.about ?? kindOf(seq);
        if (!WORDS[about]?.includes(result)) continue;
        if (before && !(about === 'story' && before.result === 'asked' && AFTER_ASKED.includes(result))) continue;
        if (!s) tvs.set(id, (s = { seen: new Map(), last: {} }));
        s.seen.set(seq, { result, about });
        if (s.seen.size > REMEMBER) s.seen.delete(s.seen.keys().next().value);
        s.last[about] = { seq, result, at: now() };
        fresh.push({ seq, result, about });
      }
      return fresh;
    },
    /** The last thing a TV told about a message (or a story): { seq, result, at }, or null. */
    of: (id, about = 'message') => tvs.get(id)?.last[about] ?? null,
    forget: (id) => tvs.delete(id),
  };
}
