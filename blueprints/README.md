# Blueprints for the Slowfire Hub

Ready-made automations. Each is plain Home Assistant, yours once imported.

**Shows** send the hub's `slowfire_show` event (see the add-on's docs, **The fire**), so every
paired TV plays a log, a surprise, water or a show by its name. The hub needs nothing new for them.

| Blueprint | What it does |
| --- | --- |
| [when_something_changes.yaml](automation/slowfire_hub/when_something_changes.yaml) | An entity changes (to a state you pick, or at all): the fire answers; then it rests a while. |
| [someone_comes_home.yaml](automation/slowfire_hub/someone_comes_home.yaml) | A person comes home: a log on the fire (or anything else). |
| [at_the_sun.yaml](automation/slowfire_hub/at_the_sun.yaml) | Sunset or sunrise, earlier or later: a show. |
| [at_a_time.yaml](automation/slowfire_hub/at_a_time.yaml) | A time of day, on the days you pick: a show. |

**Lights** (not released) read the hub's sensors, so they need the Mosquitto broker add-on (see
the add-on's docs, **Sensors in Home Assistant**). The hub changes no light itself: these do.

| Blueprint | What it does |
| --- | --- |
| [glow_on_a_light.yaml](automation/slowfire_hub/glow_on_a_light.yaml) | A light glows with a TV's fire, in its colour or warm white, and goes out with it. |
| [room_follows_the_scene.yaml](automation/slowfire_hub/room_follows_the_scene.yaml) | When a TV's sky changes (night, dawn, day, dusk, aurora), the room's lights slowly take the colour you pick for it. |
| [when_a_moment_happens.yaml](automation/slowfire_hub/when_a_moment_happens.yaml) | A log, a surprise, water or a show: do whatever you choose. |

To import one: **Settings → Automations & scenes → Blueprints → Import
blueprint**, and paste its link, for example
`https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/someone_comes_home.yaml`.

Buttons and remotes need no blueprint: pick them in the planner under **The fire → Buttons**.

The `source_url` in each file and the file names are what Home Assistant uses to update an
imported blueprint, so they never change once released.
