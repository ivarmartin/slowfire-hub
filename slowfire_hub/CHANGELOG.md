# Changelog

## 0.3.0

- Renamed: Campfire Hub is now **Slowfire Hub** (add-on id `slowfire_hub`, repository ivarmartin/slowfire-hub). Home Assistant sees it as a new add-on: uninstall Campfire Hub first (both want port 8765), install Slowfire Hub, and book the stories again.
- The preview is off for now: the app is no longer kept in this repository. A coming version fetches it from slowfire.tv. Planning and the TV feed work as before.

## 0.2.2

- The preview shows Campfire 0.23.0: Christmas, and nothing on a fixed beat any more (dancing, presents, the stargazer's looks come and go at random).
- Story files: Christmas (24 Dec, yearly) can be booked in the planner. Its tree stands in a new zone, "tree", just right of the fire.

## 0.2.1

- The preview shows Campfire 0.22.0: snow on props, the fox folk dressed for the weather, the Advent star and Lucia.
- Story files: the Advent star (1 Dec to 6 Jan) and Lucia (13 Dec, yearly) can be booked in the planner.

## 0.2.0

- A year on the timeline, with a button for each month. Yearly stories show a bar every year, ages counted up.
- Warnings: two stories on the same ground at the same time (the bars get a dashed red edge), and a story the TV cannot play yet (it reports its app version and stories when it asks for the calendar).
- Story files: the feed serves Campfire's story files (/story-files.json), so new stories reach the TV without a reinstall.
- The preview: speeds (still, real time, faster), the moon (the real one, full, half, crescent, none), the fox folk side by side, every event to play at the moment shown (marked: those that would come by themselves), and any story file that could not be loaded.
- The preview shows Campfire 0.20.0.

## 0.1.3

- The preview has weather buttons: a sky (clear, some cloud, overcast, light or heavy rain, snowing, fog) and extras (windy, snow on the ground, frost).
- The preview shows Campfire 0.16.2: the foxes with tools and loads, the banner in the wind, the poles going up three days before, the banner taller and in Mountains of Christmas.

## 0.1.2

- Fix: the update to 0.1.1 failed to build ("base name should not be blank"). The add-on now names its base image itself: the official Node.js image.
- Stops at once when Home Assistant stops it.

## 0.1.1

- Fix: the add-on stopped at once ("node: not found"). It now installs Node.js on Home Assistant's standard base image.

## 0.1.0

- First version: the timeline planner in the sidebar, the preview of any day, and the calendar
  feed for the TV on port 8765.
- One story: Birthday.
