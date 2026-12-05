<img src="slowfire_hub/logo.png" alt="Slowfire Hub" width="350">

# Slowfire Hub

A Home Assistant add-on for [Slowfire](https://github.com/ivarmartin/slowfire), the low-poly
campfire world that runs on a TV. Slowfire can tell **stories** that play out over several days
(the foxes build something, there is a big day, they tidy up). The hub is where those are
planned:

- **A timeline planner** in the Home Assistant sidebar. Each story is a bar: drag it to another
  date, click it to fill in its settings (a name for the banner, an age for the candles) or to
  switch it off. A story that is already under way asks twice before it moves.
- **A preview of any day.** The planner shows the app itself set to the day and hour you pick,
  with the sun where it will stand, so what you see is what the TV will show. **Play the day**
  runs through it, an hour every two seconds. The weather is not known ahead, so buttons choose
  one for the preview: a sky (clear, some cloud, overcast, light or heavy rain, snowing, fog)
  and any of windy, snow on the ground and frost. The app for the preview is not in this
  repository: the hub fetches it from `builds.slowfire.tv` and checks its signature (below).
- **The calendar feed** the TV reads once a minute (`http://<home assistant>:8765/plan.json`).

Nothing personal is in this repository. Your calendar (the names and dates) lives only in the
add-on's data on your own machine, and is included in Home Assistant's backups.

## Install

1. In Home Assistant: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**, add
   `https://github.com/ivarmartin/slowfire-hub`.
2. Find **Slowfire Hub** in the store, **Install**, then **Start**. Turn on **Show in sidebar**.
3. Open **Slowfire** in the sidebar and add a story.

The add-on is built on your machine from the official Node.js image (`node:22-alpine`) the
first time; that takes a minute or two.

The Slowfire app must be built with this Home Assistant's address (it finds the hub on the same
machine, port 8765). The TV keeps the last calendar it read, so a story carries on if the hub is
restarted.

## How it is made

One small Node program with no packages (`slowfire_hub/server/server.mjs`), on two ports:

| Port | What                                                        | Who reaches it                                    |
| ---- | ----------------------------------------------------------- | ------------------------------------------------- |
| 8099 | the planner, and saving the calendar                        | only through Home Assistant (admins, signed in)   |
| 8765 | the calendar feed (`/plan.json`, `/stories.json`), read-only | anything on the home network; it holds no secrets |

- `slowfire_hub/web/planner/`: the planner page (plain browser code). `plan.mjs` holds the day
  arithmetic and the checks every saved calendar must pass; the server uses the same file.
- `web/stories.json` and `web/story-files.json`: the catalogue of stories and the story files,
  copied in from the Slowfire repository by its `corepack pnpm hub`. Don't edit them here.
- `slowfire_hub/server/builds.mjs`: fetching the preview's app from `builds.slowfire.tv` (the
  version the TV reports, else the newest in `/app/web/latest.json`). Each build has a
  `manifest.json` listing every file with its size and sha256, and `manifest.sig`, an Ed25519
  signature of it. The hub checks the signature with `server/builds.pub` (the public key; the
  private one never leaves the machine that publishes builds), then every file, and only then
  moves the build into `/data/app/<version>/`. It keeps the newest two, serves only listed files,
  fetches one version at a time, caps the size, and after a failure waits a while (longer each
  time) before it tries again. It is the only thing the hub fetches.
- `slowfire_hub/web/app/`: a local build for the preview, used only when nothing has been
  fetched. Never committed (see `.gitignore`); `corepack pnpm hub` in Slowfire puts one there.
- The calendar is one file, `/data/plan.json`; each save keeps the one before as
  `plan.previous.json`.

A calendar looks like this:

```json
{
  "bookings": [
    { "id": "kid-2030", "story": "birthday", "day": "2030-05-11", "settings": { "name": "Kid", "age": 4, "place": "across" } }
  ]
}
```

## Work on it

```powershell
node --test                                   # the calendar's checks, and the checks on builds
$env:HUB_DATA = "$PWD\data"; node slowfire_hub/server/server.mjs
# planner: http://localhost:8099/   feed: http://localhost:8765/plan.json
```

To try the preview fetch without builds.slowfire.tv, `tools/mock-builds.mjs` serves a web build
(Slowfire's `dist-web`) signed with a throwaway key, and prints how to start the hub against it
(`HUB_BUILDS` is the address to fetch from, `HUB_BUILDS_KEY` the key to check with):

```powershell
node tools/mock-builds.mjs ..\slowfire\dist-web 0.24.0
```

To release: bump `version` in `slowfire_hub/config.yaml`, add a line to
`slowfire_hub/CHANGELOG.md`, commit and push. Home Assistant then offers the update.

## Credits

The Slowfire app itself is not part of this repository.
