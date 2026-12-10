# Blueprints for the Slowfire Hub (drafts)

**Drafts, not released**: waiting for Martin's yes. Nothing here is in the add-on or its docs yet.

Ready-made automations that send the hub's `slowfire_show` event (see the add-on's docs, **The
fire**), so every paired TV plays a log, a surprise, water or a show by its name. Each is plain
Home Assistant: the hub needs nothing new for them.

| Blueprint | What it does |
| --- | --- |
| [when_something_changes.yaml](automation/slowfire_hub/when_something_changes.yaml) | An entity changes (to a state you pick, or at all): the fire answers; then it rests a while. |
| [someone_comes_home.yaml](automation/slowfire_hub/someone_comes_home.yaml) | A person comes home: a log on the fire (or anything else). |
| [at_the_sun.yaml](automation/slowfire_hub/at_the_sun.yaml) | Sunset or sunrise, earlier or later: a show. |
| [at_a_time.yaml](automation/slowfire_hub/at_a_time.yaml) | A time of day, on the days you pick: a show. |

To import one (once they are on main): **Settings → Automations & scenes → Blueprints → Import
blueprint**, and paste its link, for example
`https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/someone_comes_home.yaml`.

Buttons and remotes need no blueprint: pick them in the planner under **The fire → Buttons**.

The `source_url` in each file and the file names are what Home Assistant uses to update an
imported blueprint, so they never change once released.
