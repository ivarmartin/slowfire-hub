# Slowfire Hub

Pair your TVs, let Home Assistant trigger the Slowfire fire, and book gifts (a birthday, get
well); preview any day of them. The TV chooses holidays itself.

## What it runs on

A Home Assistant install with add-ons (Home Assistant OS or Supervised) on a 64-bit machine:
`aarch64` (a Home Assistant Green or Yellow, a Raspberry Pi 4 or 5 on the 64-bit system) or
`amd64` (an ordinary PC or mini PC). A 32-bit box (`armv7`, such as an older Raspberry Pi on
the 32-bit system) does not see the add-on: Home Assistant itself no longer supports those.

## Use

Open **Slowfire** in the sidebar.

- **Add a story** with the menu at the top right. It lands a week or so ahead. The menu holds
  the gifts (a birthday, get well); holidays are not in it: the TV books those itself (below).
- **Drag its bar** to move it. The striped part is the days of building, the solid part the big
  day, the pale part the tidying.
- **Click a bar** to fill in its settings, switch it off, or remove it.
- **Preview:** pick one of the story's days and an hour. **Play the day** runs through it. The
  **Weather** buttons choose the weather for the preview (it is not known ahead): one sky, and
  any of windy, snow on the ground and frost. Below the picture: which Slowfire version the
  preview runs.

Every change is saved at once, and the TV follows within a minute.

## Holidays are the TV's

"The tv rules all. No booking holidays in ha" (Martin, 9 Dec 2026). From Slowfire 0.41 the TV
books the holidays itself (Advent, Lucia, Christmas, and more to come), from switches in its own
menu, and passes over any holiday booking it gets from the hub. The hub keeps the personal
things: the gifts (birthday, get well, with their settings), for now (they might move to the TV
later), Home Assistant's buttons and the `slowfire_show` event, and the weather.

- Holidays booked in the planner before stay in the calendar, grey and marked **older TVs
  only**. A TV on an app before 0.41 still gets them (so a TV that has not been updated keeps its
  Christmas); a TV on 0.41 or newer does not. They can be removed, not moved or changed. A later
  hub clears them away by itself.
- The planner still warns when a gift would stand on a holiday's ground, from the holiday's usual
  days. It cannot know whether the TV has that holiday switched on.
- A holiday held as **coming** on the TV (until someone who keeps it has seen it: Hanukkah,
  Sukkot, Ramadan, Eid al-Fitr and Diwali, for now) is booked by nobody, and the planner warns no
  gift off its ground.

## Moving a story that has started

What stands in the meadow is always exactly what the calendar says for the moment. So moving a
story that is under way changes the scene at once: things already built can go back to
half-built, or days be skipped. The planner asks twice before it does that.

## Pairing a TV

A TV pairs with the hub once, and from then on needs nothing else: no Home Assistant token, no
address typed in (it finds the hub on the home network).

1. On the TV, open Slowfire's settings and choose **Home Assistant**. It shows a 4-digit code.
2. In the planner, open **TVs & the fire** and type that code. The TV is paired within a few
   seconds.

The planner lists TVs that are waiting, but never their codes: only someone who can see the TV
can pair it. A request you did not expect can be denied. After five wrong codes in ten minutes
the planner waits a while before it takes another. A paired TV can be renamed, and **Remove**
stops it at once (it must pair again).

**Only paired TVs** can read the calendar and the stories: they hold names and birthdays, so a
guest's phone or a neighbour's TV on the same Wi-Fi can't. Pair every TV that should show them.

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
paired, for the calendar, the stories, the fire and the picked entities. Without a key only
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

## The preview's app

The preview is the Slowfire app itself, fetched from `builds.slowfire.tv`: the version your TV
reports, or the newest if no TV has asked for the calendar yet (or the TV runs a version that
is not there; the planner then says which version the TV runs). That is the only address the hub
contacts, and it sends nothing about you or your calendar: only which version it wants, and
that version's build key. The key comes from your TV's app (each app version carries its own);
it shows the builds site that the hub asks for a version your TV already has. The hub keeps it
in memory only, never writes it to its data or its log, and sends it nowhere else. Without a key
(an older TV app, or right after a restart until the TV next asks for the calendar) the hub
keeps the preview it has.

Every build there is signed. The hub checks the signature, and every file against the list the
signature covers, before it uses a build; anything that does not match is thrown away. It keeps
the newest two builds in its data. If it cannot reach builds.slowfire.tv, it keeps using what it
has (or, the first time, the planner says the preview is not here yet); the add-on's **Log** says
what happened.

## Your data

All in the add-on's data, and in Home Assistant's backups:

- `plan.json`, the calendar, with the previous version beside it;
- `devices.json`, the paired TVs: their names and a fingerprint (sha256) of each TV's key. The
  keys themselves are kept only by the TVs;
- `bridge.json`, what you picked (entities, buttons) and the hub's name;
- `fire.json`, the fire;
- `ground.json`, the ground log kept with Home Assistant weather (snow, frost, ice).

The preview's app is left out of backups: it is fetched again.
