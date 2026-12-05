# Slowfire Hub

Plan the stories the Slowfire TV app tells, and preview any day of them.

## Use

Open **Slowfire** in the sidebar.

- **Add a story** with the menu at the top right. It lands a week or so ahead.
- **Drag its bar** to move it. The striped part is the days of building, the solid part the big
  day, the pale part the tidying.
- **Click a bar** to fill in its settings, switch it off, or remove it.
- **Preview:** pick one of the story's days and an hour. **Play the day** runs through it. The
  **Weather** buttons choose the weather for the preview (it is not known ahead): one sky, and
  any of windy, snow on the ground and frost. Below the picture: which Slowfire version the
  preview runs.

Every change is saved at once, and the TV follows within a minute.

## Moving a story that has started

What stands in the meadow is always exactly what the calendar says for the moment. So moving a
story that is under way changes the scene at once: things already built can go back to
half-built, or days be skipped. The planner asks twice before it does that.

## The feed

The TV reads `http://<this machine>:8765/plan.json`. It is read-only and holds nothing but the
calendar. If you do not want the port open, the add-on's Network settings can close it, but then
the TV gets no calendar.

## The preview's app

The preview is the Slowfire app itself, fetched from `builds.slowfire.tv`: the version your TV
reports, or the newest if no TV has asked for the calendar yet (or the TV runs a version that
is not there; the planner then says which version the TV runs). That is the only address the hub
contacts, and it sends nothing about you or your calendar (only which version it wants).

Every build there is signed. The hub checks the signature, and every file against the list the
signature covers, before it uses a build; anything that does not match is thrown away. It keeps
the newest two builds in its data. If it cannot reach builds.slowfire.tv, it keeps using what it
has (or, the first time, the planner says the preview is not here yet); the add-on's **Log** says
what happened.

## Your data

The calendar is `plan.json` in the add-on's data, with the previous version beside it. Both are
part of Home Assistant's backups. The preview's app is left out of backups: it is fetched again.
