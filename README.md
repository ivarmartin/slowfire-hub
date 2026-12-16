<img src="slowfire_hub/logo.png" alt="Slowfire Hub" width="250">

# Slowfire Hub

A Home Assistant add-on for **Slowfire**, an ambient campfire for your TV by IVAR Studios: a
low-poly clearing that follows the real time of day, the weather and the seasons. Slowfire works
on its own with just a place; the hub is what connects it to Home Assistant. With the hub:

- **Home Assistant triggers the fire.** Any automation can play a Slowfire event by name (the
  `slowfire_show` event), and buttons you pick throw on a log, start a surprise or put the fire
  out. The weather, snow and frost can come from your own entities.
- **The TV pairs with the hub**, once, with a code shown on the TV; every TV in the home then
  shares one fire.
- **Your weather on the TV:** the hub gives a TV the weather you have in Home Assistant, now and
  hour by hour, and keeps its own log of snow lying, frost and the stream's ice from it.

The calendar is not in the hub: from Slowfire 0.44 (hub 0.9.0) birthdays, get well and holidays
are made in the Slowfire Companion app and kept on each TV. Update the TVs before the hub (see
`slowfire_hub/DOCS.md`, "The calendar left the hub").

| What                 | Value                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| Add-on               | Slowfire Hub, slug `slowfire_hub`, version in `slowfire_hub/config.yaml`    |
| Contract version     | `"api": 2` in `/health` (Slowfire needs 2 or later)                          |
| Ports                | 8099 the panel (through Home Assistant only), 8765 the feed for TVs          |
| Runs on              | `aarch64` and `amd64`, built on your machine from `node:22-alpine`          |
| Needs                | Home Assistant OS or Supervised (add-ons), and Home Assistant API access    |
| Packages             | none: plain Node.js                                                         |

The Slowfire app itself is not in this repository (it is closed source), and the hub never
fetches it.

## What it does

- **A panel** in the Home Assistant sidebar (**Slowfire**, admins only): pair and remove TVs,
  pick the Home Assistant entities and buttons for them, and watch the fire.
- **Pairing TVs**: a TV pairs once with a 4-digit code and gets its own key. It never needs a
  Home Assistant token.
- **The shared fire**: one fire for every paired TV, kept by the hub, fed from the TVs' remotes,
  from buttons picked in Home Assistant and from any automation.
- **The Home Assistant bridge**: it listens for the buttons you picked and for the
  `slowfire_show` event, and reads the entities you pick for the TVs (weather, snow, frost). It
  never changes anything in Home Assistant.
- **Home Assistant's weather for the TV** (`/weather.json`), with the hub's own ground log.

Nothing personal is in this repository, and the hub keeps no names or dates.

## Install

1. In Home Assistant: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**, add
   `https://github.com/ivarmartin/slowfire-hub`.
2. Find **Slowfire Hub** in the store, **Install** (Home Assistant asks you to allow its API
   access), then **Start**. Turn on **Show in sidebar**.
3. Open **Slowfire** in the sidebar and pair your TVs (below).

The add-on is built on your machine from the official Node.js image the first time; that takes
a minute or two. To update: Home Assistant offers a new version when `version` in
`slowfire_hub/config.yaml` changes.

## Pairing a TV

1. On the TV: in Slowfire's first-run setup, or in its Settings (hold OK on the remote for 5
   seconds) → **Home Assistant**, choose to connect. The TV looks for the hub on the home network
   (port 8765) by itself; the address can also be typed. It shows a 4-digit code.
2. In the Slowfire panel, under **TVs**, type that code. The TV is paired within a few
   seconds.

The panel lists TVs that are waiting, but never their codes: only someone who can see the TV
can pair it. At most three requests wait at once, each for 10 minutes; after five wrong codes in
ten minutes the panel waits before it takes another. A paired TV can be renamed, and
**Remove** stops its key at once (the TV then offers pairing again). Keys are kept only as
sha256 fingerprints, compared in constant time.

A TV that isn't paired gets nothing but `/health` and pairing.

**The hub's name** (Home, unless you change it) is shown on a TV that finds more than one hub.

## The fire

The hub keeps one fire for every paired TV, so it is the same on all of them and burns on while
they are off. Same rules as the app's own fire: full to embers in an hour and a half; a log adds
0.17 of a full fire, at most one every three seconds, and none while the fire is above 0.85
(full); water puts it out. Stored in `/data/fire.json`. A TV asks every 1.5 to 3 seconds (at
random) while it shows Slowfire; if the hub is away, the TV burns on from where it was, and the
hub's fire wins again when it answers.

What can feed it:

- **The TV's remote**: OK a log, Right or play/pause a surprise, Down water.
- **Buttons**, picked in the panel under **The fire → Buttons**: a helper button
  (`input_button`), a device's button (`button`), a remote that sends events such as a Zigbee
  button (`event`; choose what each kind of press does, e.g. `single_press` a log,
  `multi_press` a surprise, `long_press_end` water), or a sensor turning on (`binary_sensor`,
  e.g. a door). Each shows when it was last pressed, so you can check it works.
- **Any automation or script**: fire the event **`slowfire_show`** with a `name`.

## `slowfire_show`: anything in Home Assistant can start a show

This is the simplest way to make Slowfire part of your home. Any automation, script or dashboard
button fires the custom event `slowfire_show`, and every paired TV shows it. For example, the
wolves come when the front door opens after dark:

```yaml
alias: Slowfire wolves at the door
triggers:
  - trigger: state
    entity_id: binary_sensor.front_door
    to: "on"
conditions:
  - condition: sun
    after: sunset
actions:
  - event: slowfire_show
    event_data:
      name: wolf
```

In the automation editor: **Add action → Other actions → Event**, event type `slowfire_show`,
event data `name: wolf`. To try it by hand: **Developer tools → Events → Fire an event**.

`name` is one word, a to z, at most 20 letters:

- `log`, `surprise` or `water`: as the buttons;
- `stop`: ends whatever is going on;
- a show: `owl`, `rocket`, `ufo`, `elk`, `fox`, `marshmallow`, `stretch`, `woodpecker`, `hare`,
  `fisher`, `plane`, `picnic`, `butterflies`, `balloon`, `eagle`, `tag`, `squirrel`, `kite`,
  `catch`, `chop`, `lantern`, `bats`, `warm`, `bolt`, `shootingstar`, `aurora`, `wolf`,
  `fireflies`, `stargazer`, `satellite`, `eyes` (the list a Slowfire version knows; an unknown
  name does nothing).

The same name twice works. Whatever is going on makes way for the show. Listening to a custom
event needs the add-on's Home Assistant user to be an admin; if Home Assistant refuses, the
add-on's **Log** says so once, and buttons still work.

## Home Assistant access

`homeassistant_api: true` in `config.yaml`. The hub reaches Home Assistant only through the
Supervisor (`http://supervisor/core/api` and `ws://supervisor/core/websocket`) with the token
Home Assistant gives the add-on. That token is never logged and never sent to a TV. With it the
hub:

- **listens** on the websocket for state changes (and ignores all but your picked buttons; a
  change to or from `unavailable` is not a press) and for `slowfire_show`. If the connection
  drops it reconnects after 2 to 10 seconds (random), and it pings to notice a link gone quiet;
- **reads**, for paired TVs, the entity picked for each **role** under **Home Assistant** in the
  panel: `weather` (a `weather.*` entity), `snow` (snow on the ground) and `frost`
  (`input_boolean.*`). All three are optional overrides: without them a TV uses its own weather
  and estimates. Nothing else in Home Assistant can be reached from a TV;
- **reads the weather's forecast and history** for `/weather.json` (`weather.mjs`): the picked
  weather entity, or with none the first `weather.*` that answers `weather.get_forecasts`
  hourly. Its state each minute and its hourly forecast every 15 minutes while TVs ask (once an
  hour while only the ground log runs), and once, when a ground log starts, the recorder's
  history of the last 7 days (`/api/history/period`) for its temperatures.

It changes nothing. The one action it calls, `weather.get_forecasts`, only reads.

### Lights: what a TV adds to its fire poll (TV after 0.44)

Nothing new to ask and no more polls: on the `GET /fire` it already sends every few seconds, a
TV adds how its fire looks now. All optional and each on its own; a hub before this ignores them,
and a value not in this shape is ignored.

| Parameter | Shape | What |
| --- | --- | --- |
| `glow` | `0` to `1`, at most 4 decimals | the fire's steady strength from its fuel, without its flicker and without the picture's dimming by day (Martin, 13 Dec 2026: "Stay at night strength"). 1 is a full fire, by day and by night; about 0.07 at embers. A lamp that wants a flicker makes its own |
| `scene` | one of `night`, `dawn`, `day`, `dusk`, `aurora` | the sky's phase by the sun's height (below −6° night, above +6° day, between dawn rising and dusk setting); `aurora` instead of `night` while the aurora is out. Never a story or booking. These five never change; more may come |
| `rgb` | 6 hex digits | the colour of the fire's light. Today always `ff8a3c` (the picture's light is one colour): don't expect it to move |

The hub (`glow.mjs`) smooths the glow (time constant 4 s), so a light follows without jumping
between polls; a TV not heard for 20 s fades to 0 and loses its scene. It is kept in memory only
and goes to Home Assistant as `sensor.slowfire_<tv>_glow` and `_scene` (2 % steps, at most once a
second). No booking text, ever: that would reopen the question of encrypting the TV–phone link.
The TV reads these at poll time only (Engine's answer, 13 Dec 2026).

### Triggers: what a TV gets (messages: TV after 0.44)

Home Assistant makes something happen **now** (events `slowfire_message { text }`,
`slowfire_gift { name }`, `slowfire_story { name, part? }`, and the MQTT entities
`notify.slowfire_message` and `button.slowfire_log` / `_surprise` / `_water`). The hub puts it
in `/fire`'s `happened` list for every paired TV, as it does a log or a show; a TV cannot post
these kinds itself (`POST /fire/message` is 404).

| `kind` | Also | The TV |
| --- | --- | --- |
| `message` | `text`: 1 to 40 letters, spaces as the banner has them, no control characters | asks for it on the banner now, by the Companion's banner path (`cleanText`, `textProblems`, 40 letters, `host.banner()`); the foxes raise it over a few minutes. One it cannot draw, or one asked while a banner already stands, no ground is free or the Emberfolk are off, is dropped, not queued; it tells the hub which (`told`, below) |
| `gift` | `name`: a–z and `-`, 1 to 20 | nothing yet: a gift builds over minutes to hours, so what "now" means is a rule for Stories to write. Until then the TV skips it |
| `story` | `name`, and `part` if one: a–z and `-`, 1 to 20 (`advent-star`, `kits-play`), never cut short | asks a story in its show for a moment (Stories' `docs/story-moments.md`, in Slowfire newer than 0.44); it tells the hub its answer (`told`, below) |

Nothing is booked and no setting changes. A TV from before skips kinds it does not know (0.44
does: `src/device/hub-fire.ts`). At most one of these a second from all of Home Assistant.

**Only fresh ones play.** The hub keeps happenings 10 minutes. A TV plays a message, gift or
story only if the answer's top-level `at` minus the entry's `at` is 30 s or less (both the hub's
clock), so a hub back from a while away doesn't replay them. Every `GET /fire` answer keeps its
top-level `at`. The TV never shows a message's words on its Debug page and never logs them.

### Told: what a TV did with a message (agreed with Engine)

So nothing from Home Assistant is dropped without a word, while the TV stays the authority on
what its banner can draw, a TV adds to its next fire poll what it did with each message:
`told=<seq>.<result>[,…]`, at most 5 a poll, the oldest first. No words, only the message's
`seq` and one of these, fixed once shipped:

| `result` | The TV |
| --- | --- |
| `asked` | asked for the banner; the foxes raise it over a few minutes |
| `busy` | dropped it: a banner already stands, or there is no ground for one |
| `off` | dropped it: the Emberfolk are switched off on this TV |
| `cannot-draw` | dropped it: the banner cannot draw its letters |
| `old` | did not show it: it came more than 30 s late |

A TV keeps a result until a poll carrying it is answered 200, so it may come twice: the hub
counts each `seq` once per TV (`told.mjs`). A `seq` that is not a message the hub still holds, or
anything not in this shape, is ignored. A TV that was off tells nothing ("not seen"); a 401 drops
them. The hub passes it on as `sensor.slowfire_<tv>_message` (the last result; `none` before any)
and the Moment with `event_type: told`, `about: message`, `result` and `tv` (the TV's name).

**A story ask** is told the same way, on the same line (Stories' `docs/story-moments.md`, agreed
13 and 14 Dec 2026): `told=<seq>.<word>` for a `story` happening, no times or names. Its words,
fixed once written: `asked` (taken: played within 5 minutes or let go), then once more on the same
`seq` either `playing` (the first figure it took has set off) or `let-go` (given up), and nothing at
the end; the hub counts each word once and takes no other second word. Or one final word:
`showing` (`part` left out: the story is in its show now), and the refusals `not-showing`,
`unknown`, `held`, `off`, `busy`, `cooldown`, `not-yet`, `nobody-about`, `old`. A word of the
other kind is ignored (`busy` and `off` mean other things for a story). The hub passes it on as
`sensor.slowfire_<tv>_story` and the Moment with `about: story`.

### Sensors, through MQTT

`services: [mqtt:want]` in `config.yaml`. Home Assistant makes devices only for an integration or
for MQTT discovery, and the hub is an add-on, so with the Mosquitto add-on installed the hub asks
the Supervisor (`GET http://supervisor/services/mqtt`) for the broker and its own login, and keeps
one MQTT 3.1.1 connection (`mqtt.mjs`, no packages; the password is never logged). `sensors.mjs`:

- **discovery**, retained: `homeassistant/<component>/slowfire_<node>/<object>/config`, where
  `<node>` is `hub` or `tv_<the TV's id>`; unique ids `slowfire_<node>_<object>`; each TV's device
  is `via_device` the hub's;
- **states**, retained: `slowfire/<node>/<object>/state` (and `/attributes`), sent when they
  change, checked every second (only the glow moves that often);
- **the hub's buttons and message**: `button` and `notify` entities with command topics
  `slowfire/hub/<log|surprise|water|message>/command` (subscribed as `slowfire/hub/+/command`; a
  retained command is ignored: a command is for now);
- **the moment**: an `event` entity; `slowfire/hub/moment/event` gets `{ "event_type", "from",
  "result"?, "show"? }` for each happening (not retained: an event);
- **availability**: `slowfire/hub/status`, `online`, with a last will `offline` (and `offline`
  sent on a clean stop);
- it listens to `homeassistant/status`: `online` (Home Assistant started) sends everything again;
- a removed TV: an empty retained config and state for each of its entities. `sensors.json`
  keeps which TVs were published, so one removed while the hub was off goes too.

Entity ids are asked for with `default_entity_id` in discovery (to be confirmed on Martin's Home
Assistant before release: a version that does not read it names them from the device and entity
names instead).

## The feed (port 8765)

TVs reach the hub on port 8765 on the home network. All answers allow any origin (CORS), and
requests with a key send `Authorization: Bearer <key>`.

| Request                                          | Who                                   | What                                                              |
| ------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------- |
| `GET /health`                                    | anyone                                | `{ "hub": "slowfire", "ok": true, "version", "api": 2, "name" }`  |
| `POST /pair`, `GET /pair/<request>`              | anyone                                | ask to pair; wait for the answer (the key is handed out once)     |
| `GET /fire?since=<seq>&app=<version>`            | paired TVs                            | the fuel now and what happened since; `app` (from TV 0.44) is shown in the panel; and (TV after 0.44) `glow`, `scene`, `rgb`, `told`, below |
| `POST /fire/log`, `/surprise`, `/water`, `/show` | paired TVs                            | from a TV's remote (at most 5 a second per TV)                    |
| `GET /ha/state/<role>`                           | paired TVs                            | the state of the entity picked for `weather`, `snow` or `frost`    |
| `GET /weather.json?ground=1`                     | paired TVs                            | Home Assistant's weather in the forecast service's shape, with the hub's ground log (below) |
| `GET /plan.json`                                 | paired TVs before 0.44                | always `{ "bookings": [] }` since 0.9.0: the calendar left the hub |

Any request with a key marks the TV as seen, and `?app=` (on any of them) as its app version.
`/stories.json` and `/story-files.json` are gone (404). A key the hub doesn't know gets `401`
everywhere, so the TV knows to pair again. If you don't want the port open, the add-on's Network settings can close it, but then no TV reaches the hub.

## Home Assistant weather (`/weather.json`)

The contract is slowfire's `docs/threads/contract-hub-pairing.md`, "Home Assistant weather". A
TV asks about once a minute, only while **Home Assistant weather** is chosen on it (app 0.44 and
newer), with `?ground=1`. The answer is always made from what the hub has in memory:

```json
{
  "v": 1,
  "updated": "2026-12-11T14:00:00Z",
  "fed": "forecast",
  "now": { "condition": "snowy", "temp": -2.4, "wind": 3.1, "cloud": 90 },
  "hours": [{ "t": "2026-12-11T14:00:00Z", "condition": "snowy", "temp": -2.1, "cloud": 87, "wind": 4.2, "precip": 0.3 }],
  "ground": { "at": "2026-12-11T13:00:00Z", "snow": 4.2, "frost": 1, "ice": 0.35, "since": "2026-12-04T00:00:00Z", "rules": 3, "past": [] },
  "credit": "Weather forecast from met.no"
}
```

- °C, m/s, mm in the hour and cloud in %, turned from the entity's own units; one the hub does
  not know is `null`. `condition` is Home Assistant's word. `hours`: from this hour, at most 48;
  `[]` when the entity gives no hourly forecast (`fed: "state"`: the log is stepped from its
  present state). `updated` changes only when the hours do.
- `ground` (only with `?ground=1`): the log, as our weather service sends its own, worked out by
  `server/ground.mjs`, a checked copy of slowfire's `src/ground.ts` (`pnpm hub` writes it; the
  test fails if it is changed here). Left out while there is none yet (`fed: "none"`).
- The weather entity `unavailable` or `unknown`: `200` with `now` all `null`, the hours kept
  (from this hour), the ground kept.
- `401` without a known key; `404 { "problem": "No weather is chosen in Home Assistant." }` (JSON;
  an older hub's 404 is plain text, so the TV knows to ask `/ha/state/weather`); `502 { "problem" }`
  when Home Assistant does not answer and the hub has nothing yet, else the last answer with
  `"stale": true`.
- Never in the answer: the place, the entity, Home Assistant's address.

## Your data

All in the add-on's data folder (`/data`), and in Home Assistant's backups:

- `devices.json`, the paired TVs: names and the sha256 of each TV's key (the keys themselves
  are kept only by the TVs);
- `bridge.json`, the picked entities and buttons and the hub's name;
- `fire.json`, the fire;
- `ground.json`, the ground log kept with Home Assistant weather, while a TV asks for it;
- `sensors.json`, the TVs whose sensors are in Home Assistant (to remove those of a TV removed
  while the hub was off).

A hub before 0.9.0 also kept `plan.json` and `plan.previous.json` (the calendar), `tv.json` and
`app/` (the preview's app, not in backups). They are left where they are and never read. The
calendar looked like this:

```json
{
  "bookings": [
    {
      "id": "kid-2030",
      "story": "birthday",
      "day": "2030-05-11",
      "settings": { "name": "Kid", "age": 4, "place": "across" }
    }
  ]
}
```

## Moving from Home Assistant's own fire

Before 0.5.0 the fire lived in Home Assistant helpers and automations (`input_number.campfire_fuel`,
`input_button.campfire_log`, `input_button.campfire_event`, `input_button.campfire_water`,
`input_text.campfire_show`, and automations to burn down, throw a log, pour water and handle a
white button). **Keep them until every TV has paired and works**: an older or unpaired
developer build of Slowfire still uses them. Then they can go; pick the white button under
**The fire → Buttons** instead. See `slowfire_hub/DOCS.md` (the add-on's Documentation tab).

## How it is made

One small Node.js program with no packages (`slowfire_hub/server/server.mjs`), on two ports:

| Port | What                                                                                                 | Who reaches it                                    |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 8099 | the panel: TVs, picked entities and buttons, the fire's state                                         | only through Home Assistant's ingress (admins)    |
| 8765 | the feed for TVs (above)                                                                             | anything on the home network; most of it needs a key |

| File                                    | What                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `slowfire_hub/config.yaml`              | the add-on: version, ingress, port 8765, `homeassistant_api`, `backup_exclude`                           |
| `slowfire_hub/Dockerfile`               | `node:22-alpine`, copies `server/`, `web/` and `config.yaml`; data in `/data`                             |
| `slowfire_hub/server/server.mjs`        | starts both ports, the weather and the Home Assistant listener                                             |
| `slowfire_hub/server/hub.mjs`           | both ports' requests                                                                                     |
| `slowfire_hub/server/pairing.mjs`       | pairing requests, codes and keys                                                                         |
| `slowfire_hub/server/fire.mjs`          | the shared fire (the same rules as Slowfire's own)                                                       |
| `slowfire_hub/server/ha-events.mjs`     | Home Assistant's websocket: picked buttons and `slowfire_show`                                           |
| `slowfire_hub/server/bridge.mjs`        | reading the entities picked for the roles                                                                |
| `slowfire_hub/server/weather.mjs`, `ground.mjs` | Home Assistant's weather for `/weather.json`, and the ground log (`ground.mjs` is copied from slowfire) |
| `slowfire_hub/web/planner/`             | the panel's page (plain browser code): `index.html`, `tvs.js`, `panel.css`                               |
| `slowfire_hub/DOCS.md`, `CHANGELOG.md`  | the add-on's Documentation and Changelog tabs in Home Assistant                                          |
| `test/`                                 | `node --test`: pairing, the fire, the Home Assistant listener, the weather, the blueprints, the copy    |
| `tools/mock-ha.mjs`                     | a stand-in for Home Assistant                                                                            |
| `blueprints/`                                | ready-made automations to import into Home Assistant (they send `slowfire_show`; see its README) |

Environment settings (for working on it): `HUB_DATA` (data folder), `HUB_PLANNER_PORT`,
`HUB_FEED_PORT`, `HUB_HA_API` and `HUB_HA_WS` (Home Assistant's API and websocket); the Supervisor
sets `SUPERVISOR_TOKEN`.

The full description of the feed, the fire and the bridge is the "hub pairing" contract,
version 2.0, kept in the Slowfire repository.

## Work on it

Needs Node.js 22.

```powershell
node --test                                   # all tests
$env:HUB_DATA = "$PWD\data"; node slowfire_hub/server/server.mjs
# panel: http://localhost:8099/   feed: http://localhost:8765/health
```

To try pairing and the fire without Home Assistant, `node tools/mock-ha.mjs` stands in for it
(its API and websocket, a few entities, and addresses to press a button or fire
`slowfire_show`), and prints how to start the hub against it.

To release: bump `version` in `slowfire_hub/config.yaml`, add a section to
`slowfire_hub/CHANGELOG.md`, commit and push. Home Assistant then offers the update.

There is no formatter or linter in this repository (no `package.json`); keep to the style of
the files around you.
