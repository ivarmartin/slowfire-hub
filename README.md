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
- **You book gifts:** a birthday or a get well, with their words and numbers, that play out over
  several days (the fox folk build something, there is a big day, they tidy up).

The TV chooses the holidays itself: from Slowfire 0.41 Advent, Lucia and Christmas are switches
in its own menu, not bookings in the hub.

| What                 | Value                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| Add-on               | Slowfire Hub, slug `slowfire_hub`, version in `slowfire_hub/config.yaml`    |
| Version              | 0.5.1 at the time of writing                                                |
| Contract version     | `"api": 2` in `/health` (Slowfire needs 2 or later)                          |
| Ports                | 8099 the planner (through Home Assistant only), 8765 the feed for TVs        |
| Runs on              | `aarch64` and `amd64`, built on your machine from `node:22-alpine`          |
| Needs                | Home Assistant OS or Supervised (add-ons), and Home Assistant API access    |
| Packages             | none: plain Node.js                                                         |

The Slowfire app itself is not in this repository (it is closed source). The hub fetches it
only for the planner's preview (below).

## What it does

- **A timeline planner** in the Home Assistant sidebar (**Slowfire**, admins only). Each story is
  a bar: drag it to another date, click it to fill in its settings (a name for the banner, an
  age for the candles) or to switch it off. A story that is already under way asks twice before
  it moves. Two stories on the same ground at the same time, or a story the TV can't play yet,
  are flagged.
- **A preview of any day**: the planner shows the Slowfire app itself, set to the day and hour you
  pick, with the sun where it will stand. **Play the day** runs through it, an hour every two
  seconds. The weather is not known ahead, so buttons choose one for the preview (clear, some
  cloud, overcast, light or heavy rain, snowing, fog; plus windy, snow on the ground, frost).
- **Pairing TVs**: a TV pairs once with a 4-digit code and gets its own key. It never needs a
  Home Assistant token.
- **The shared fire**: one fire for every paired TV, kept by the hub, fed from the TVs' remotes,
  from buttons picked in Home Assistant and from any automation.
- **The Home Assistant bridge**: it listens for the buttons you picked and for the
  `slowfire_show` event, and reads the entities you pick for the TVs (weather, snow, frost). It
  never changes anything in Home Assistant.
- **The calendar feed** the TV reads (`/plan.json`) and the story files (`/story-files.json`),
  so new stories reach a TV without reinstalling the app.

Nothing personal is in this repository. Your calendar (names and dates) lives only in the
add-on's data on your own machine, and is in Home Assistant's backups.

## Install

1. In Home Assistant: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**, add
   `https://github.com/ivarmartin/slowfire-hub`.
2. Find **Slowfire Hub** in the store, **Install** (Home Assistant asks you to allow its API
   access), then **Start**. Turn on **Show in sidebar**.
3. Open **Slowfire** in the sidebar and add a story.

The add-on is built on your machine from the official Node.js image the first time; that takes
a minute or two. To update: Home Assistant offers a new version when `version` in
`slowfire_hub/config.yaml` changes.

## Pairing a TV

1. On the TV: in Slowfire's first-run setup, or in its Settings (hold OK on the remote for 5
   seconds) → **Home Assistant**, choose to connect. The TV looks for the hub on the home network
   (port 8765) by itself; the address can also be typed. It shows a 4-digit code.
2. In the planner, open **TVs & the fire** and type that code. The TV is paired within a few
   seconds.

The planner lists TVs that are waiting, but never their codes: only someone who can see the TV
can pair it. At most three requests wait at once, each for 10 minutes; after five wrong codes in
ten minutes the planner waits before it takes another. A paired TV can be renamed, and
**Remove** stops its key at once (the TV then offers pairing again). Keys are kept only as
sha256 fingerprints, compared in constant time.

**Only paired TVs** read the calendar and the story files (since 0.5.2 always: the calendar
holds names and birthdays). A TV that isn't paired gets nothing but `/health` and pairing.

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
- **Buttons**, picked in the planner under **The fire → Buttons**: a helper button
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
  planner: `weather` (a `weather.*` entity), `snow` (snow on the ground) and `frost`
  (`input_boolean.*`). All three are optional overrides: without them a TV uses its own weather
  and estimates. Nothing else in Home Assistant can be reached from a TV;
- **reads the weather's forecast and history** for `/weather.json` (`weather.mjs`): the picked
  weather entity, or with none the first `weather.*` that answers `weather.get_forecasts`
  hourly. Its state each minute and its hourly forecast every 15 minutes while TVs ask (once an
  hour while only the ground log runs), and once, when a ground log starts, the recorder's
  history of the last 7 days (`/api/history/period`) for its temperatures.

It changes nothing. The one action it calls, `weather.get_forecasts`, only reads.

## The feed (port 8765)

TVs reach the hub on port 8765 on the home network. All answers allow any origin (CORS), and
requests with a key send `Authorization: Bearer <key>`.

| Request                                          | Who                                   | What                                                              |
| ------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------- |
| `GET /health`                                    | anyone                                | `{ "hub": "slowfire", "ok": true, "version", "api": 2, "name" }`  |
| `POST /pair`, `GET /pair/<request>`              | anyone                                | ask to pair; wait for the answer (the key is handed out once)     |
| `GET /plan.json?app=…&stories=…`                 | paired TVs                                  | the calendar; the TV says its app version and the stories it knows |
| `GET /story-files.json`, `GET /stories.json`     | as above                              | the story files; the catalogue                                    |
| `GET /fire?since=<seq>`                          | paired TVs                            | the fuel now and what happened since                              |
| `POST /fire/log`, `/surprise`, `/water`, `/show` | paired TVs                            | from a TV's remote (at most 5 a second per TV)                    |
| `GET /ha/state/<role>`                           | paired TVs                            | the state of the entity picked for `weather`, `snow` or `frost`    |
| `GET /weather.json?ground=1`                     | paired TVs                            | Home Assistant's weather in the forecast service's shape, with the hub's ground log (below) |

A key the hub doesn't know gets `401` everywhere, so the TV knows to pair again. If you don't
want the port open, the add-on's Network settings can close it, but then no TV reaches the hub.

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

## The preview's app

The preview is the Slowfire web app, fetched from `https://builds.slowfire.tv`: the version the
TV reports when it reads the calendar, or the newest (`/app/web/latest.json`) if no TV has asked
yet or the TV's version is not published. That is the only address the hub contacts, and it
sends nothing but which version it wants.

Each build has a `manifest.json` listing every file with its size and sha256, and
`manifest.sig`, an Ed25519 signature of it. The hub checks the signature with
`slowfire_hub/server/builds.pub` (the public key; the private one never leaves the machine that
publishes builds), then every file, and only then moves the build into `/data/app/<version>/`.
It keeps the newest two, serves only listed files, fetches one version at a time, caps the size,
and after a failure waits a while (longer each time) before trying again. A new version from the
TV is fetched at once. Offline, it keeps using what it has; the first time, the planner says the
preview is not here yet. Backups leave `/data/app` out (`backup_exclude`): it is fetched again.

## Your data

All in the add-on's data folder (`/data`), and in Home Assistant's backups:

- `plan.json`, the calendar, with `plan.previous.json` beside it;
- `tv.json`, what a TV last said (its app version and stories);
- `devices.json`, the paired TVs: names and the sha256 of each TV's key (the keys themselves
  are kept only by the TVs);
- `bridge.json`, the picked entities and buttons and the hub's name;
- `fire.json`, the fire;
- `ground.json`, the ground log kept with Home Assistant weather, while a TV asks for it;
- `app/`, the preview's app (not in backups).

A calendar looks like this:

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
| 8099 | the planner: the calendar, TVs, picked entities and buttons, the fire's state                         | only through Home Assistant's ingress (admins)    |
| 8765 | the feed for TVs (above)                                                                             | anything on the home network; most of it needs a key |

| File                                    | What                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `slowfire_hub/config.yaml`              | the add-on: version, ingress, port 8765, `homeassistant_api`, `backup_exclude`                           |
| `slowfire_hub/Dockerfile`               | `node:22-alpine`, copies `server/`, `web/` and `config.yaml`; data in `/data`                             |
| `slowfire_hub/server/server.mjs`        | starts both ports, the updater and the Home Assistant listener                                           |
| `slowfire_hub/server/hub.mjs`           | both ports' requests                                                                                     |
| `slowfire_hub/server/pairing.mjs`       | pairing requests, codes and keys                                                                         |
| `slowfire_hub/server/fire.mjs`          | the shared fire (the same rules as Slowfire's own)                                                       |
| `slowfire_hub/server/ha-events.mjs`     | Home Assistant's websocket: picked buttons and `slowfire_show`                                           |
| `slowfire_hub/server/bridge.mjs`        | reading the entities picked for the roles                                                                |
| `slowfire_hub/server/builds.mjs`        | fetching and checking the preview's app; `builds.pub` is the public key                                  |
| `slowfire_hub/web/planner/`             | the planner page (plain browser code); `plan.mjs` holds the day arithmetic and the checks every saved calendar must pass (the server uses the same file); `tvs.js` the TVs & the fire view |
| `slowfire_hub/web/stories.json`, `story-files.json` | the story catalogue and story files, copied in from the Slowfire repository; don't edit them here |
| `slowfire_hub/web/app/`                 | a local app build for the preview, used only when nothing has been fetched; never committed               |
| `slowfire_hub/DOCS.md`, `CHANGELOG.md`  | the add-on's Documentation and Changelog tabs in Home Assistant                                          |
| `test/`                                 | `node --test`: the calendar's checks, pairing, the fire and the Home Assistant listener, signed builds    |
| `tools/mock-ha.mjs`, `tools/mock-builds.mjs` | stand-ins for Home Assistant and for builds.slowfire.tv                                             |
| `blueprints/`                                | ready-made automations to import into Home Assistant (they send `slowfire_show`; see its README) |

Environment settings (for working on it): `HUB_DATA` (data folder), `HUB_PLANNER_PORT`,
`HUB_FEED_PORT`, `HUB_BUILDS` and `HUB_BUILDS_KEY` (where to fetch builds and the key to check
them with), `HUB_HA_API` and `HUB_HA_WS` (Home Assistant's API and websocket); the Supervisor
sets `SUPERVISOR_TOKEN`.

The full description of the feed, the fire and the bridge is the "hub pairing" contract,
version 2.0, kept in the Slowfire repository.

## Work on it

Needs Node.js 22.

```powershell
node --test                                   # all tests
$env:HUB_DATA = "$PWD\data"; node slowfire_hub/server/server.mjs
# planner: http://localhost:8099/   feed: http://localhost:8765/health
```

To try pairing and the fire without Home Assistant, `node tools/mock-ha.mjs` stands in for it
(its API and websocket, a few entities, and addresses to press a button or fire
`slowfire_show`), and prints how to start the hub against it.

To try the preview without builds.slowfire.tv, `tools/mock-builds.mjs` serves a Slowfire web
build signed with a throwaway key, and prints how to start the hub against it:

```powershell
node tools/mock-builds.mjs ..\slowfire\dist-web 0.24.0
```

To release: bump `version` in `slowfire_hub/config.yaml`, add a section to
`slowfire_hub/CHANGELOG.md`, commit and push. Home Assistant then offers the update.

There is no formatter or linter in this repository (no `package.json`); keep to the style of
the files around you.
