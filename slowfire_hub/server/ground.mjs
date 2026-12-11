// Copied from slowfire's src/ground.ts (types stripped) by `pnpm hub`: change it there, never here.
// sha256 b1f6c7fa17065ddff826a9f4594a6ffe528d72c4ccf9676900a9c323d4e24bdf (of everything below this line)
// The ground: snow lying, frost and the stream's ice, worked out from the hours gone by. One
// set of rules for the TV (weather.ts keeps a log of its own) and for our weather service
// (workers/weather, which keeps one for each place and sends it with the forecast:
// docs/threads/contract-weather.md). No imports, nothing of a browser or of Node, so both can
// take it as it is.
//
// Snow is kept as millimetres of water (what the snow would be, melted). It grows with what
// falls while it is cold (all snow at +1 °C and below, rain from +2 °C, a mix between) and melts
// on warm hours, a little more the warmer it is. Frost forms after an hour below freezing and
// goes after two hours at +2 °C or more (as Home Assistant's frost automations did). The stream
// freezes over in a day or two of hard frost (degree-hours below freezing) and opens again
// faster in a thaw.

export const HOUR = 3_600_000;
/**
 * Which rules these are: a whole number, one more whenever a constant or a rule here changes. The
 * service keeps it with each place's ground and sends it; a ground reckoned under other rules is
 * used all the same (the Debug page says so).
 */
export const RULES = 3;
/** °C at which all that falls lies as snow, and colder. */
export const SNOWS = 1;
/** °C from which none of it does: rain. Between the two, a mix. */
export const RAINS = 2;
/**
 * mm of water melted per °C above freezing per hour (2.4 mm a day per degree: snow under trees).
 * It was 0.15: a thin cover from a sleet night was gone by mid-morning at +1 °C, where a real one
 * lies on (Martin, 10 Dec: "even a little snow should stay"; his pick from pictures). Now 1 mm
 * lasts 10 hours at +1 °C.
 */
export const MELT = 0.1;
/** °C-hours below freezing for the stream to freeze over (a day at -2.5 °C, two at -1.25). */
export const FREEZE = 60;
/** °C-hours above freezing for it to open again (a day at +1 °C, five hours at +4). */
export const THAW = 20;
/** How far back the log keeps hours it hasn't used yet, and how far a gap is bridged. */
export const KEEP_HOURS = 7 * 24;
/** How many of the hours gone by a log keeps as they were reckoned with (for the Debug page). */
export const PAST_HOURS = 24;

                         
                                                                         
             
                             
               
                       
                
                                                                                           
              
 

/** An hour as the ground was reckoned with it: its start (ms), °C (null: not known) and mm. */
                           
            
                      
                 
 

                             
                        
                                                                                                
                                                                        
                                                                                                                
                 
                                                                                       
                    
 

/** Hours to learn from: the forecast's, or the service's own. */
                             
                                                                     
 

export const emptyLog = ()             => ({ ground: null, hours: {} });

/** A log as it was written down, checked; an empty one if it isn't readable. */
export function readLog(text               )             {
  try {
    const raw = JSON.parse(text ?? '')                       ;
    const g = raw.ground;
    const ground =
      g && Number.isFinite(g.at) && Number.isFinite(g.snow) && Number.isFinite(g.frost)
        ? {
            at: g.at,
            snow: Math.max(0, g.snow),
            frost: Math.min(1, Math.max(0, g.frost)),
            ice: Number.isFinite(g.ice) ? Math.min(1, Math.max(0, g.ice)) : 0,
          }
        : null;
    const past = Array.isArray(raw.past)
      ? raw.past
          .filter((h) => h && Number.isFinite(h.t) && Number.isFinite(h.precip))
          .map((h) => ({ t: h.t, temp: Number.isFinite(h.temp) ? h.temp : null, precip: h.precip }))
          .slice(-PAST_HOURS)
      : [];
    return {
      ground,
      hours: raw.hours && typeof raw.hours === 'object' ? raw.hours : {},
      ...(Number.isFinite(raw.since) ? { since: raw.since } : {}),
      ...(past.length ? { past } : {}),
    };
  } catch {
    return emptyLog();
  }
}

/** One hour passes on the ground. */
export function step(ground        , temp        , precip        )         {
  // (Martin, 10 Dec: "Rain at +1 should build snow. But not at +2". It was all snow only at 0 °C
  // and colder, half at +1: a night of snow near freezing left a dusting)
  const snowShare = temp <= SNOWS ? 1 : temp >= RAINS ? 0 : (RAINS - temp) / (RAINS - SNOWS);
  let snow = ground.snow + Math.max(0, precip) * snowShare;
  if (temp > 0) snow = Math.max(0, snow - MELT * temp);
  const frost = temp < 0 ? 1 : temp >= 2 ? Math.max(0, ground.frost - 0.5) : ground.frost;
  const ice = temp < 0 ? Math.min(1, ground.ice - temp / FREEZE) : Math.max(0, ground.ice - temp / THAW);
  return { at: ground.at + HOUR, snow, frost, ice };
}

/**
 * Take in a forecast and work the ground out up to `now`. Hours the forecast gave earlier stand
 * in for hours the TV was off; a gap with no hours at all keeps the last temperature and no
 * rain or snow. Returns a new log.
 */
export function learn(log            , forecast                   , now        )             {
  const hours = { ...log.hours };
  for (const h of forecast?.hours ?? []) hours[String(Date.parse(h.t))] = { temp: h.temp, precip: h.precip };
  const thisHour = Math.floor(now / HOUR) * HOUR;

  let ground = log.ground;
  let since = log.since;
  const past = (log.past ?? []).slice();
  if (!ground) {
    // The first time: start at this hour, with no snow, and frost if it is freezing now.
    const first = hours[String(thisHour)];
    if (!first || first.temp === null) return { ground: null, hours };
    ground = { at: thisHour, snow: 0, frost: first.temp < 0 ? 1 : 0, ice: 0 };
    since = thisHour;
  }
  // Long gone (the TV was off for over a week): only the last week counts.
  if (ground.at < thisHour - KEEP_HOURS * HOUR) ground = { ...ground, at: thisHour - KEEP_HOURS * HOUR };
  let lastTemp = hours[String(ground.at)]?.temp ?? null;
  while (ground.at < thisHour) {
    const next = hours[String(ground.at + HOUR)];
    const temp = next?.temp ?? lastTemp;
    if (temp === null) {
      ground = { ...ground, at: ground.at + HOUR }; // nothing known at all: time passes, nothing changes
      past.push({ t: ground.at, temp: null, precip: 0 });
      continue;
    }
    ground = step(ground, temp, next?.precip ?? 0);
    past.push({ t: ground.at, temp, precip: Math.max(0, next?.precip ?? 0) });
    lastTemp = temp;
  }
  // Keep the hour the ground stands at (its temperature bridges a gap) and those after it.
  for (const key of Object.keys(hours)) if (Number(key) < ground.at) delete hours[key];
  return {
    ground,
    hours,
    ...(since === undefined ? {} : { since }),
    ...(past.length ? { past: past.slice(-PAST_HOURS) } : {}),
  };
}

/** A log's ground as it is sent: contract-weather.md 1.1, "The ground". Times as ISO text. */
                             
             
               
                
              
                                                         
                
                
                                                             
 

const DAY = 24 * HOUR;
const iso = (ms        )         => new Date(ms).toISOString().replace('.000Z', 'Z');
const rounded = (n        , places        )         => Math.round(n * 10 ** places) / 10 ** places;

/**
 * A log as the contract's flat "ground", or null while it has none: what our weather service
 * sends with a forecast, and the hub with Home Assistant's weather (contract-hub-pairing.md,
 * `/weather.json`). One writer for both, read back by weather.ts readGround. `rules`: the RULES
 * the log was last stepped under.
 */
export function groundOut(log            , rules        )                    {
  const g = log.ground;
  if (!g) return null;
  return {
    at: iso(g.at),
    snow: rounded(g.snow, 2),
    frost: rounded(g.frost, 2),
    ice: rounded(g.ice, 3),
    since: iso(Math.floor((log.since ?? g.at) / DAY) * DAY),
    rules,
    past: (log.past ?? []).map((h) => ({ t: iso(h.t), temp: h.temp, precip: h.precip })),
  };
}
