// What each TV's fire looks like now, for lights in Home Assistant (lights, step two).
//
// A TV on a Slowfire that sends it adds to its fire poll (GET /fire, every few seconds):
//   glow=<0–1>     how brightly its fire glows now
//   scene=<word>   the scene it shows (a–z, at most 20 letters: dusk, night, aurora…)
//   rgb=<rrggbb>   the colour of its light now
// All optional: a TV that sends none has no glow (0) and no scene. The hub smooths the glow
// (about 4 seconds), so a light follows the fire without jumping between polls; a TV that goes
// quiet (20 seconds) fades to 0. Kept in memory only.

export const TAU_MS = 4000;
export const QUIET_MS = 20_000;

/** The parts of a fire poll that are about the glow, or null when it has none (or nothing valid). */
export function glowOf(params) {
  const out = {};
  const g = params.get('glow');
  if (g !== null && /^(0(\.\d{1,4})?|1(\.0{1,4})?)$/.test(g)) out.glow = Number(g);
  const scene = params.get('scene');
  if (scene !== null && /^[a-z]{1,20}$/.test(scene)) out.scene = scene;
  const rgb = params.get('rgb');
  if (rgb !== null && /^[0-9a-fA-F]{6}$/.test(rgb)) out.rgb = rgb.toLowerCase();
  return Object.keys(out).length ? out : null;
}

export function createGlow({ now = Date.now } = {}) {
  /** TV id -> { target, value, at (of value), reported, scene, rgb } */
  const tvs = new Map();

  /** Bring a TV's smoothed glow up to now. */
  function advance(t, s) {
    const target = t - s.reported < QUIET_MS ? s.target : 0;
    const dt = Math.max(0, t - s.at);
    s.value += (target - s.value) * (1 - Math.exp(-dt / TAU_MS));
    if (Math.abs(target - s.value) < 0.001) s.value = target;
    s.at = t;
  }

  return {
    /** A TV's poll carried glow, scene or rgb. */
    report(id, sent) {
      if (!sent) return;
      const t = now();
      let s = tvs.get(id);
      if (!s) {
        s = { target: 0, value: sent.glow ?? 0, at: t, reported: t, scene: null, rgb: null };
        tvs.set(id, s);
      }
      advance(t, s);
      if (sent.glow !== undefined) s.target = sent.glow;
      if (sent.scene !== undefined) s.scene = sent.scene;
      if (sent.rgb !== undefined) s.rgb = sent.rgb;
      s.reported = t;
    },
    /** { glow (0–1, smoothed), scene, rgb } for a TV; quiet ones fade, never-heard ones are null. */
    of(id) {
      const s = tvs.get(id);
      if (!s) return null;
      const t = now();
      advance(t, s);
      const quiet = t - s.reported >= QUIET_MS;
      return { glow: s.value, scene: quiet ? null : s.scene, rgb: s.rgb };
    },
    forget: (id) => tvs.delete(id),
  };
}
