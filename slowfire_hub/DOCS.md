# Slowfire Hub

Pair your Slowfire TVs with Home Assistant: let your buttons and automations feed the fire they
share, and give them your own weather, with snow, frost and ice kept by the hub.

The calendar (birthdays, get well, holidays) is not here: from Slowfire 0.44 it is made in the
**Slowfire Companion** app on your phone and kept on each TV.

## What it runs on

A Home Assistant install with add-ons (Home Assistant OS or Supervised) on a 64-bit machine:
`aarch64` (a Home Assistant Green or Yellow, a Raspberry Pi 4 or 5 on the 64-bit system) or
`amd64` (an ordinary PC or mini PC). A 32-bit box (`armv7`, such as an older Raspberry Pi on
the 32-bit system) does not see the add-on: Home Assistant itself no longer supports those.

## Use

Open **Slowfire** in the sidebar: one page with **TVs** (pair, rename, remove), **Home
Assistant** (the weather and the snow and frost switches the TVs may read) and **The fire** (its
fuel, what happened lately, and the buttons that feed it).

## The calendar left the hub (0.9.0)

Until 0.8, gifts were booked here and the TVs read them from the hub. From 0.9.0 the calendar is
made in the Companion app and kept on each TV, and the hub books nothing.

- **Update the TVs to Slowfire 0.44 first, then the hub.** A TV on 0.43 still takes its calendar
  from the hub, and a 0.9.0 hub gives it an empty one: no birthdays or booked days until it is
  updated. Its fire, buttons, weather and snow and frost go on as before.
- Bookings made here are not moved anywhere: make them again in the Companion app. The old
  calendar (`plan.json`) stays in the add-on's data, unread.
- The preview went with the calendar: the hub no longer fetches anything from
  `builds.slowfire.tv`.

## Pairing a TV

A TV pairs with the hub once, and from then on needs nothing else: no Home Assistant token, no
address typed in (it finds the hub on the home network).

1. On the TV, open Slowfire's settings and choose **Home Assistant**. It shows a 4-digit code.
2. In the Slowfire panel, under **TVs**, type that code. The TV is paired within a few
   seconds.

The panel lists TVs that are waiting, but never their codes: only someone who can see the TV
can pair it. A request you did not expect can be denied. After five wrong codes in ten minutes
the panel waits a while before it takes another. A paired TV can be renamed, and **Remove**
stops it at once (it must pair again).

**Only paired TVs** can reach the fire, the weather and the entities you picked: a guest's phone
or a neighbour's TV on the same Wi-Fi can't.

**This hub's name** (Home, unless you change it) is shown on a TV that finds more than one hub.

## The fire

The hub keeps the fire: one fire for every paired TV, so it is the same on all of them and burns
on while they are off. It burns down from full to embers in an hour and a half; a log adds about
a sixth (at most one every three seconds, and none while the fire is full); water puts it out.

What can feed it:

- **The TV's remote** (as before).
- **Buttons in Home Assistant**, picked under **The fire → Buttons**: a helper button
  (`input_button`), a device's button (`button`), a remote that sends events such as a Zigbee
  button (`event`; choose what each kind of press does, e.g. a single press a log, a double press
  a surprise, a long press water), or a sensor that turns on (`binary_sensor`, e.g. a door). Each
  shows when it was last pressed, so you can check it works.
- **Any automation**: action **Fire event**, event type `slowfire_show`, with a `name`: `log`,
  `surprise`, `water`, or a show such as `plane`:

  ```yaml
  actions:
    - event: slowfire_show
      event_data:
        name: plane
  ```

- **Ready-made automations (blueprints)**: four to import, each sending `slowfire_show` for you:
  when something changes, when someone comes home, at sunset or sunrise, and at a time of day. In
  Home Assistant: **Settings → Automations & scenes → Blueprints → Import blueprint**, and paste
  its link:
  - `https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/when_something_changes.yaml`
  - `https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/someone_comes_home.yaml`
  - `https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/at_the_sun.yaml`
  - `https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/at_a_time.yaml`

  Then **Create automation** from it. Re-importing updates it when the hub's blueprint changes.

The fire needs no helpers and no automations in Home Assistant.

## Home Assistant

The add-on has access to Home Assistant's API (granted with the add-on; Home Assistant does not ask).
With it the hub:

- **listens** for the buttons you picked and for the `slowfire_show` event (it hears every state
  change, and ignores all but your buttons);
- **reads**, for paired TVs, the entities you pick under **Home Assistant**: the weather, snow on
  the ground and frost. All three are optional: without them the TVs use their own weather and
  estimates;
- **reads the weather's hourly forecast** (the `weather.get_forecasts` action, which only reads)
  and, once when it starts its ground log, the recorder's history of that weather entity (see
  **Home Assistant weather on the TV**).

It never changes anything in Home Assistant. Its token stays in the add-on:
it is never written to the log and never sent to a TV. Nothing else in Home Assistant can be
reached from a TV.

If the add-on's **Log** says Home Assistant refused to tell the hub about `slowfire_show`,
automations cannot reach the fire, but buttons still can.

## Sensors in Home Assistant

With the **Mosquitto broker** add-on installed (Settings, Add-ons, Add-on Store; and its MQTT
integration set up), the hub shows up in Home Assistant as a device, **Slowfire Hub**, and so
does each paired TV, under its name from the panel. Nothing to set up in the hub: the Supervisor
tells it where the broker is and gives it its own login. The panel's **Home Assistant** card says
whether the sensors are connected. Without Mosquitto there are no sensors; everything else works.

| Entity                                 | What                                                        |
| -------------------------------------- | ----------------------------------------------------------- |
| `sensor.slowfire_fire`                 | the fire's fuel, 0–100 %                                    |
| `sensor.slowfire_last_happening`       | `log`, `surprise`, `water` or `show` (`none` before the first); when, from where (`tv`, `button` or `automation`), and a show's name, in its attributes |
| `sensor.slowfire_tvs_paired`           | how many TVs are paired                                     |
| `sensor.slowfire_tvs_online`           | how many were seen in the last 90 seconds                   |
| `binary_sensor.slowfire_<tv>_online`   | each TV: on while its Slowfire app is running               |
| `sensor.slowfire_<tv>_app_version`     | each TV: its Slowfire version (from 0.44)                   |
| `sensor.slowfire_<tv>_last_seen`       | each TV: when it last asked, to the minute                  |
| `sensor.slowfire_<tv>_glow`            | each TV: how brightly its fire burns, 0–100 % in steps of 2, smoothed (100 a full fire, by day and by night; a few % at embers); its light's colour in `rgb` |
| `sensor.slowfire_<tv>_scene`           | each TV: the sky it shows: `night`, `dawn`, `day`, `dusk` or `aurora` (`none` while it sends none), with the fire's colour in `rgb` |
| `sensor.slowfire_<tv>_message`         | each TV: what it did with the last message from Home Assistant: `asked` (on its way to the banner), `busy` (a banner already stands), `off` (the Emberfolk are off on that TV), `cannot-draw` (letters the banner can't draw), `old` (it came too late); `none` before any |
| `sensor.slowfire_<tv>_story`           | each TV: what it answered the last story ask from Home Assistant: `asked` (it will play the moment within 5 minutes, or let it go), then `playing` (the moment has begun) or `let-go` (given up; a TV closed while waiting tells neither, so an automation should stop waiting for it after 6 minutes; nothing tells when a moment ends: most last 1 to 4 minutes, a procession the length of its story's walk, which can be over a quarter of an hour); or else `showing` (no part asked: the story is on now), or why not: `not-showing`, `unknown`, `held`, `off`, `busy`, `cooldown`, `not-yet`, `nobody-about`, `old`; `none` before any |
| `event.slowfire_moment`                | fires for each log, surprise, water, show, message, gift and story, from a TV, a button or an automation (`event_type`; `from`; `result`; `show`, `gift`, `story`, `part`; never a message's words); and `told` when a TV says what it did with a message or a story ask (`about`: `message` or `story`; `result` as above; `tv` its name) |

`<tv>` is the TV's name when its sensors first appeared, in lower case (`The Frame`: `the_frame`). Renaming a
TV in the panel renames its device, and its entities keep their ids. Removing a TV removes its
device and entities. These names stay as they are: build automations on them.

Glow and scene need a Slowfire newer than 0.44 on the TV; until then they stay at 0 and
`none`. The moment works now. The five scene names will not change. The fire's colour (`rgb`) is
one colour today, so don't build automations expecting it to move.

**Lights.** The hub changes no light: the blueprints do, as automations of your own (see the
blueprints' README): a light that glows with the fire, the room following the scene, and
anything you like when something happens to the fire.

**History.** The glow can change every second while a TV plays. It keeps no long-term statistics,
but Home Assistant's history records every change. To keep it out, add to `configuration.yaml`:

```yaml
recorder:
  exclude:
    entity_globs:
      - sensor.slowfire_*_glow
```

They come back by themselves when Home Assistant or the hub restarts. While the hub is stopped
they show *unavailable*. No booking, place, address or key is ever in them.

## Triggers: make something happen now

Home Assistant reads the hub and makes things happen; it is not the calendar and never changes a
TV's settings. Each trigger happens **now**, on every paired TV, and books nothing. Fire these
events from an automation or a script (**Developer tools → Events** to try one):

| Event | Data | What happens |
| --- | --- | --- |
| `slowfire_show` | `name`: `log`, `surprise`, `water` or a show's name | the fire (as before) |
| `slowfire_message` | `text`: the words | a message on the banner, exactly as you typed it |
| `slowfire_gift` | `name`: a gift or party, by its name | nothing on the TV yet (see below) |
| `slowfire_story` | `name`, and `part` if you want one part | asks a story showing on the TV for a moment (see below) |

**These event names and their data are a promise: they will not change.**

A message follows the banner's rule: **never empty, at most 40 letters**, and it is never cut or
changed (runs of spaces become one, as on the banner). A message that breaks the rule is not sent,
and the add-on's **Log** says why. The TV checks it again when it plays it, and a sign the banner
cannot draw stops it there. The foxes raise it over a few minutes. If a banner is already up, or
there's no room for one, the message is dropped, not saved for later. A message older than 30
seconds when a TV hears it is not shown. Each TV says what it did with it, on its **Message**
sensor and as a `told` Moment, so an automation can tell you when a message didn't go up. A gift, story or part is a name of a to z and `-`, like `advent-star` or `kits-play`; one with other letters is refused, not cut short. At most one
message, gift or story a second.

**Story moments** (Slowfire newer than 0.44): `slowfire_story` with `name` (the story, e.g.
`advent-star`) and `part` (the moment: `gather`, `toast`, `dance`, `ring-dance`, `kits-play`,
`sparklers` or `procession`) asks a story that is in its show on the TV for a short beat played
by the figures already about. Without `part` it only asks whether the story is showing. Each TV
answers on its **Story** sensor and as a `told` Moment; which story takes which moment, and why
one may be refused, is the TV's to decide. A story takes a moment at most once an hour.

Gifts build over minutes or hours on the TV, so what "now" means for them is still to be decided.
Until then a TV takes no notice of `slowfire_gift`; the event is there so automations can be
ready.

With the Mosquitto broker (see **Sensors in Home Assistant**) the hub also has, on its device:

- `button.slowfire_log`, `button.slowfire_surprise` and `button.slowfire_water`: press one on a
  dashboard and the fire answers;
- `notify.slowfire_message`: send a message with the action **notify.send_message** (entity
  `notify.slowfire_message`, `message: Dinner is ready`).

Messages need a Slowfire newer than 0.44 on the TV; no TV plays gifts or stories yet. A message's
words go from the hub to the TVs over your home network unencrypted, as the fire does. They are
never kept in Home Assistant: the moment event says only that a message came.

## Home Assistant weather on the TV

From Slowfire 0.44 each TV has a **Weather** page (Settings, Weather) with two choices:
**Slowfire Weather** (our own forecast for the TV's place) and **Home Assistant weather** (this
hub's). **Every TV starts on Slowfire Weather after that update, also one that used your
Home Assistant weather before.** To keep using your own weather, snow and frost: after
updating the TV app, open **Settings, Weather** on each TV and choose **Home Assistant
weather**.

With Home Assistant weather chosen:

- The TV's sky follows the weather entity picked under **Home Assistant** (or, with none picked,
  the first weather entity that gives an hourly forecast). Units are turned for the TV: °F,
  km/h and inches work as well as °C, m/s and mm.
- The hub keeps its own **ground log** (snow lying, frost, the stream's ice), hour by hour, also
  while every TV is off, with the same rules as the TV. It is kept while a TV has asked for it in
  the last 7 days, in `ground.json`.
- When the log starts, the hub fills it from the last 7 days of Home Assistant's history of
  that weather entity (as much as the recorder keeps): frost and ice are right at once. **Snow
  starts at 0**, as the history does not say how much fell: snow lying on the TV from before
  goes within the hour, and builds again with your weather's next snow. To have snow at once,
  turn on the switch you picked for **Snow on the ground**.
- A snow or frost switch picked under **Home Assistant** wins over the ground log. With Slowfire
  Weather chosen, the switches do nothing on that TV.
- If the weather entity gives only a daily forecast, the hub steps its log from the present
  state each hour instead (coarser; the TV's Debug page says so).

## The feed

TVs reach the hub on port 8765 on the home network: to find it (`/health`), to pair, and, once
paired, for the fire, Home Assistant's weather and the picked entities. Without a key only
`/health` and pairing answer. If you do
not want the port open, the add-on's Network settings can close it, but then no TV reaches the
hub.

## Moving from Home Assistant's own fire

Before 0.5.0 the fire lived in Home Assistant: the helpers `input_number.campfire_fuel`,
`input_button.campfire_log`, `input_button.campfire_event`, `input_button.campfire_water`,
`input_text.campfire_show`, and the automations "Campfire - burn down", "throw a log", "water"
and "white button". **Keep them until every TV has paired with the hub and works**: an older
Slowfire still uses them. Then move them over as below, and delete the helpers last.

Each old automation keeps its trigger (the door, the sunset, the button); only its action
changes, to **Fire event** with event type `slowfire_show` and a `name`. Every paired TV plays
it within a few seconds.

| Old automation | What to do |
| --- | --- |
| "Campfire - burn down" | Delete it. The hub burns the fire down by itself. |
| "throw a log" | Keep the trigger; action: `slowfire_show`, `name: log`. |
| "water" | Keep the trigger; action: `slowfire_show`, `name: water`. |
| "white button" (single press a surprise) | Easiest: delete it and pick the button under **The fire → Buttons**, with single press a surprise. Or keep it as an automation: action `slowfire_show`, `name: surprise`. |
| Anything that wrote a show into `input_text.campfire_show` | Action: `slowfire_show`, with the show as `name` (e.g. `plane`). |

A log, for example (the trigger is whatever yours was):

```yaml
alias: Slowfire - throw a log
triggers:
  - trigger: state
    entity_id: binary_sensor.front_door # yours
    to: "on"
actions:
  - event: slowfire_show
    event_data:
      name: log
```

Water is the same with `name: water`. A button that sends events (a Zigbee button seen as an
`event` entity), kept as an automation, with a single press a surprise:

```yaml
alias: Slowfire - white button
triggers:
  - trigger: state
    entity_id: event.white_button # yours
conditions:
  - condition: state
    entity_id: event.white_button
    attribute: event_type
    state: single # what your button calls a single press
actions:
  - event: slowfire_show
    event_data:
      name: surprise
```

(Trigger on the entity itself, not on `event_type`: two single presses in a row leave
`event_type` the same, and the second would be missed.)

Holidays are not moved: the TV books them itself (see **Holidays are the TV's**). An automation
can still play any show on any day, such as `wolf` at sunset.

When every automation is moved and the TVs work, delete the helpers
`input_number.campfire_fuel`, `input_button.campfire_log`, `input_button.campfire_event`,
`input_button.campfire_water` and `input_text.campfire_show`. Nothing in the hub needs them.

To test without an automation: **Developer tools → Events**, event type `slowfire_show`, event
data `name: log`.

## Your data

All in the add-on's data, and in Home Assistant's backups:

- `devices.json`, the paired TVs: their names and a fingerprint (sha256) of each TV's key. The
  keys themselves are kept only by the TVs;
- `bridge.json`, what you picked (entities, buttons) and the hub's name;
- `fire.json`, the fire;
- `ground.json`, the ground log kept with Home Assistant weather (snow, frost, ice);
- `sensors.json`, which TVs have sensors in Home Assistant (so a TV removed while the hub was off
  still loses them).

A hub before 0.9.0 also kept the calendar (`plan.json`, `plan.previous.json`), `tv.json` and the
preview's app (`app/`, left out of backups). They stay where they are, and the hub no longer reads
them.
