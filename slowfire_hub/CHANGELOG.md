# Changelog

## 0.12.1

- **Fix: story and gift names with a hyphen.** 0.12.0 cut a name at its first `-`, so `advent-star` reached the TV as `advent` and `kits-play` as `kits`, and the TV answered `unknown`. Names and parts now pass whole (a to z and `-`, at most 20); one with other letters is refused in the hub's log, not cut short.

## 0.12.0

- **Each TV answers a story ask** (needs a Slowfire newer than 0.44 on the TV): a new **Story** sensor per TV, showing `asked` and then `playing` (the moment has begun) or `let-go` (given up), or else `showing` or why not (`not-showing`, `unknown`, `held`, `off`, `busy`, `cooldown`, `not-yet`, `nobody-about`, `old`), and a `told` Moment with `about: story`. No times or names in either.

## 0.11.0

- **The room follows the scene, fixed.** The blueprint took its colour from the fire's light, which is one orange whatever the sky, so every scene gave the same colour. Now you pick a colour for each of the five scenes (night, dawn, day, dusk, aurora), with soft defaults. If you already made an automation from it: in **Settings → Automations & scenes → Blueprints**, open its ⋮ menu and choose **Re-import blueprint**. Your automation keeps its TV, lights, brightness and timing, and starts with the default colours. Open it to change them.
- **Each TV says what it did with a message** (needs a Slowfire newer than 0.44 on the TV): a new **Message** sensor per TV, showing `asked`, `busy`, `off`, `cannot-draw` or `old`, and a `told` Moment, so an automation can let you know when a message didn't go up. No words in either.
- Glow, scene and messages now have their TV side, in Slowfire versions newer than 0.44; on 0.44 and older they do nothing.
- Docs: the TV's answers for lights and triggers. The scene is one of `night`, `dawn`, `day`, `dusk` or `aurora`, and those names won't change. Glow follows the fire's fuel, the same by day and by night. The fire's colour is one colour for now. A message is dropped if a banner already stands, and one older than 30 seconds isn't shown. Gifts and stories wait for a rule on what "now" means, and a TV takes no notice of them until then.

## 0.10.0

- **Sensors in Home Assistant.** With the Mosquitto broker add-on, the hub and each paired TV show up as devices: the fire's fuel, the last thing that happened to it, how many TVs are paired and online, and for each TV whether it is on, its Slowfire version and when it was last seen. They come back by themselves after a restart. The add-on now asks for Home Assistant's MQTT service.
- **Lights, through blueprints.** Each TV's glow and scene (once its Slowfire sends them) and the fire's moments as an event; three new blueprints: a light that glows with the fire, the room following the scene, and anything you like when something happens to the fire. The hub itself changes no light.
- **Triggers.** New events for automations, which happen now on every TV and book nothing: `slowfire_message` (a message on the banner, 40 letters at most, never empty), `slowfire_gift` and `slowfire_story`. With Mosquitto, the hub also has buttons for the fire (log, surprise, water) and `notify.slowfire_message`. The event names are a promise: they will not change.

## 0.9.0

- **The calendar left the hub.** From Slowfire 0.44 birthdays, get well and holidays are made in the Slowfire Companion app and kept on each TV. The hub books nothing: the Calendar view and its preview are gone, and the hub no longer fetches anything from builds.slowfire.tv. **Update your TVs to Slowfire 0.44 before this hub:** a TV on 0.43 gets an empty calendar from it.
- Bookings made in the hub are not moved: make them again in the Companion app. The old calendar stays in the add-on's data, unread.
- The **Slowfire** panel is now one page: TVs, Home Assistant (weather, snow, frost) and the fire with its buttons. Live triggers, the `slowfire_show` event, the blueprints and Home Assistant weather with the ground log work as before.
- A TV's app version and when it was last seen now come from its fire (`/fire?app=`), so the panel shows them without a calendar.
- Home Assistant can read the add-on again: from 0.8.0 its description broke the add-on's config file, so 0.8.0 and 0.8.1 were never offered as updates. This update brings them along (weather with the ground log, the blueprints).

## 0.8.1

- **Blueprints**: four ready-made automations to import into Home Assistant, each sending the `slowfire_show` event so every paired TV plays a log, a surprise, water or a show: when something changes, when someone comes home, at sunset or sunrise, and at a time of day. Links are in the docs under **The fire**. The hub itself is unchanged.

## 0.8.0

- **Home Assistant weather on the TV** (Slowfire 0.44): a TV's new Weather page chooses Slowfire Weather or Home Assistant weather. **Every TV starts on Slowfire Weather after that update:** to keep your own weather, snow and frost, open Settings, Weather on each TV and choose Home Assistant weather.
- With Home Assistant weather, the hub sends the TV your weather entity's present weather and hourly forecast (°F, km/h and inches turned for it), and keeps its own **ground log** (snow lying, frost, the stream's ice) hour by hour, also while the TVs are off.
- The log starts from Home Assistant's own history of the last 7 days: frost and ice are right at once. Snow starts at 0 (the history has no amounts); the **Snow on the ground** switch sets it at once.
- The snow and frost switches work only with Home Assistant weather chosen on the TV, and then win over the log.
- With no weather entity picked, the hub uses the first one that gives an hourly forecast.

## 0.7.0

- **Text the banner can draw:** names and banner words with emoji, other symbols or unseen signs are not saved; the planner says which signs ("has signs the banner cannot draw: 🎉"), in the same words as the TV and the phone. Line breaks and runs of spaces become one space. Length is counted in letters as they show, so an emoji is never cut in half.
- A calendar saved before is still read: an old text is cleaned as it is read, every booking is kept, and the planner can save it again.
- **More of the TV's holidays:** Thanksgiving and Lantern night (the 15th day of Lunar New Year). Hanukkah, Sukkot, Ramadan, Eid al-Fitr and Diwali come too, but are held as **coming** on the TV until someone who keeps each has seen it; the planner warns no gift off their ground meanwhile. As before, the TV books all holidays itself; the planner does not offer them.
- The planner's calendar rules are now one module shared with the TV app (and the phone app to come), so they accept and refuse the same calendar.

## 0.6.1

- **Festive banner** (new gift): a one-day banner with your own words (up to 28 letters), on the right or across. The foxes put it up in the morning and take it down in the evening of the booked day. The planner warns if it would stand where a birthday or get well is.
- **Birthday:** the new party (three kits, dances, meals, presents, a song, slices of cake). A TV whose app does not have it yet keeps the birthday it has.
- The TV's own holidays now also include Easter, Walpurgis Night, Midsummer, the crayfish party, Fourth of July, Halloween, New Year and Lunar New Year (switched on in the TV's menu; the planner warns when a gift would stand on their ground).
- A story can set the most letters a text setting takes (`max`, at most 40): the festive banner takes 28, as the TV shows.
- Docs: which machines the add-on runs on (64-bit: `aarch64`, `amd64`).

## 0.6.0

- **Holidays are the TV's own** ("the tv rules all. No booking holidays in ha", Martin, 9 Dec 2026). From Slowfire 0.41 the TV books Advent, Lucia and Christmas itself, from switches in its own menu. The planner no longer offers them in **Add a story**; birthday and get well (the gifts) stay here, for now.
- Holidays you booked before stay, grey and marked **older TVs only**: a TV on an app before 0.41 still gets them, so updating the hub before the TV loses no Christmas. A TV on 0.41 or newer does not get them. They can be removed, not changed.
- The planner still warns when a gift would stand where a holiday builds (the Christmas tree's ground, say), from the holiday's usual days.
- Story files: Advent star comes out on the first Advent Sunday (or 1 December, if that is first) and goes on 6 January; the holiday files say their day (`when`), which older apps pass over.
- Docs: **Moving from Home Assistant's own fire** shows how each old Campfire automation becomes a `slowfire_show` event (log, water, a button's surprise), and when to delete the old helpers.
- **The new Slowfire mark:** the add-on's icon is the Slowfire campfire, and its logo is the campfire with the Slowfire name. The planner page has the campfire as its tab icon.

## 0.5.10

- **The build key:** the Slowfire builds site is being locked, so that the app can no longer be copied from a public address. A TV running Slowfire 0.40.1 or newer hands the hub its version's build key, and the hub sends it when it fetches that version for the planner's preview. The key is kept in memory only: never in the hub's data or log, and sent nowhere else.
- Without a key (an older TV app, or right after a restart until the TV next asks for the calendar) the hub keeps the preview it has. The log says so in plain words.
- No story changes.

## 0.5.9

- Lucia: the train sings round the fire, in verses with a pause between.
- Advent Sundays: the kits take their saffron buns beside the table, not in front of it.
- Needs Slowfire 0.40.0 for the singing; older versions show Lucia as before.

## 0.5.8

- Advent Sundays: on each of the four Sundays before Christmas the foxes carry a small table to the fire in the afternoon, light one candle more than the Sunday before, and gather round it with glögg and saffron buns until evening (16 to 21).
- Christmas: from Christmas Eve morning to Christmas Day evening, with the presents opened one by one, meals at the table three times a day, talk and dancing.
- The get well gift: the tent is put up poles first, then the tarp; its pennant is gone and the lantern hangs clear of the tent.
- Lucia and the get well gift keep to this side of the stream.
- Needs a Slowfire newer than 0.39.10 (the stream and the real-size world); older versions show the stories as before.

## 0.5.7

- The get well gift: visitors set what they bring on a small heap by the tent, where it stays until the tidying (needs Slowfire 0.39.10; older versions show the gift as before).

## 0.5.6

- The builders' piles: at Christmas, Lucia and the get well gift, what the folk carry in is stacked on a pile and taken from it again as they build (needs Slowfire 0.39.9; older versions show the stories as before).
- The tomte sets his presents down one by one.
- The get well gift is built through its whole morning, not all at once at noon.

## 0.5.5

- The get well gift at night: a storm lantern on a pole lights the tent (needs Slowfire 0.39.2 on the
  TV; an older TV shows nothing for this gift until it is updated).

## 0.5.4

- The get well gift is complete (needs Slowfire 0.37.0 on the TV): a doctor and a nurse take
  turns keeping watch, visitors stay half an hour or more, and the last afternoon ends in a cheer.

## 0.5.3

- **A new gift to book: Get well.** A small hospital tent with a green cross, a banner with your own words, a doctor fox and a patient, for as many days as you choose (1 to 30). It needs Slowfire 0.37.0 or newer on the TV; an older TV simply shows nothing for it.
- The planner can show stories whose length the booking sets: the bar on the calendar is as long as the days you choose, and clashes with other bookings are worked out from that.

## 0.5.2

- **The calendar is for paired TVs only, always.** The "Only paired TVs" switch is gone: the calendar and the stories hold names and birthdays, so nothing on the home network reads them without a TV's key. A TV that has not paired yet: pair it from its Settings (Slowfire 0.35.0 or newer reads the calendar with its key).

## 0.5.1

- **The preview follows the TV at once:** when the TV reports a new Slowfire version, the hub fetches it right away (or uses the copy it already has) instead of waiting out a retry of the version before. Only retrying the same version waits. The log now says "the TV now runs Slowfire X" when the TV's version changes.

## 0.5.0

- **Pairing:** a TV pairs with the hub once (type the code it shows into the planner) and gets its own key. It then needs no Home Assistant token. Paired TVs can be renamed and removed; a removed TV's key stops working at once.
- **The fire lives in the hub:** one fire for every paired TV, with the same rules as before. Buttons picked in the planner (a helper button, a Zigbee remote with a choice per kind of press, a sensor) and the `slowfire_show` event from any automation feed it. No helpers or automations are needed in Home Assistant any more (keep the old ones until every TV has paired: see the documentation).
- **Home Assistant access:** the add-on now asks for it. It only listens and reads (the weather, snow and frost, if you pick them); it never changes anything.
- **Only paired TVs:** a switch to keep the calendar to paired TVs. Off by default, so today's TV keeps working.
- The hub has a name (shown on a TV that finds more than one).

## 0.4.0

- The preview is back. The hub fetches the Slowfire app for it from builds.slowfire.tv: the version the TV reports, or the newest when no TV has asked yet or the TV's version is not published. Every build is signed; the hub checks the signature and every file before it uses one, and keeps the newest two in its data. Offline, it keeps using what it has.
- The planner shows which Slowfire version the preview runs (below the picture), and the TV's when it differs.
- Backups leave the fetched app out (it is fetched again).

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
