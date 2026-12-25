# Satellite map

This site shows the live position of every active satellite, about 17,000 of them, on a 2D map: https://jjohns2950.github.io/satellite-map/

## What it shows

- Each dot is one satellite, placed at the point on Earth directly below it and colored by class. Starlink, about two thirds of the total, is drawn smaller and dimmer so the rest stay visible.
- The legend filters by class and counts the satellites in each. Search takes a name or a NORAD catalog number.
- Clicking or tapping a satellite shows its altitude, speed, position, orbit and launch number (the year and that year's count, such as 2022-053), plus its path over the ground for the last orbit (dashed) and the next one (solid).
- Shift-clicking adds a satellite to the ones already selected, so several orbits show at once, and shift-clicking it again takes it out. The details and launch siblings are those of the one added last. Holding `Shift` while choosing a search result adds it too. A plain click goes back to one. There is no touch equivalent.
- Selecting a satellite also highlights its launch siblings, the other active satellites from the same launch, and dims the rest. The "Launch siblings" button in the details counts them and turns the highlight on and off.
- The International Space Station (ISS) and the Chinese one, Tiangong (CSS), are always labeled. Each is one dot, although the data lists its modules and docked craft as satellites of their own. A station's launch is that of its first module: 1998 for the ISS, 2021 for Tiangong. Its details list everything attached, each with its own launch year, and searching for any of them opens the station.
- Satellites released from the ISS carry its launch ID, 1998-067, although they went up years later. They are not counted as its siblings. Their details say "Released from ISS" instead, and show the launch year and number as unknown.
- Where satellites crowd together, a click picks the nearest in reach (8 px for a mouse, 20 px for a finger). Zoom in to tell them apart. With a mouse, a thin ring marks the satellite a click would pick.
- Time runs at 1x, 10x or 60x. "Live" returns to now. The darker area of the map is night.
- Latitude and longitude lines are labeled in degrees at the map's edges, and get closer together as you zoom in.
- Zooming in adds geographic detail, listed below. Small gray squares mark cities, hollow for national capitals, so they are not taken for satellites.
- Keyboard: arrow keys pan, `+` and `-` zoom, `0` resets, `Esc` closes the details.

The first matching rule sets the class:

| Class | Rule |
| --- | --- |
| Space stations | NORAD 25544 (ISS) and 48274 (Tiangong), the first module of each |
| Starlink, OneWeb | Name |
| Highly elliptical | Eccentricity of 0.25 or more |
| Geosynchronous | Period of 1,400 to 1,480 minutes |
| Low orbit | Highest point under 2,000 km |
| Medium and other | Everything else |

## Map detail by zoom

| Zoom | What it adds |
| --- | --- |
| 1x | Land outlines only. A phone opens at up to 2.4x, and gets the 2x detail as soon as you zoom in |
| 2x | Finer coastlines, country borders (dashed where disputed), large lakes, and names of countries, oceans and seas |
| 5x | National capitals and the largest cities |
| 10x | The finest coastlines, state and province borders, rivers, more lakes and more cities |
| 20x to 33x | Smaller cities and towns, up to all 7,342 in the source |

- Names never overlap each other, the degree labels, the panels or a selected satellite's label. Where two compete, the more important place wins, so some appear only closer in. Phones show fewer at once.
- Which names show depends on the zoom and not on where the map is centered, so none blink or jump while the map moves.
- Satellites are drawn on top of names, and names never block a click or tap.
- The opening view downloads none of this. Each file loads the first time it is needed, about 1 MB compressed for all six. If one fails, the coarser map stays and the page tries again after 30 seconds.

## Data source

Orbital data comes from [CelesTrak's active-satellite list](https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv) in OMM CSV format, which carries six-digit catalog numbers.

The map comes from [Natural Earth](https://www.naturalearthdata.com/), which is in the public domain. Land outlines are from the `world-atlas` package, and everything else is from [Natural Earth 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2). Borders, names and disputed areas are shown as Natural Earth gives them, except that 11 disputed reefs, buffer zones and leased bases it lists among countries are not named. City positions are Natural Earth's too, and can be a few hundredths of a degree from the center of town.

CelesTrak updates every two hours, allows one download per update and blocks addresses that repeat requests. The browser therefore never contacts CelesTrak; it reads a copy published with the site.

## How refresh works

One workflow, [`deploy.yml`](.github/workflows/deploy.yml), does everything:

| Trigger | Data | Deploys |
| --- | --- | --- |
| Every two hours, or a manual run | One CelesTrak request | Only if the download is new and valid |
| Push to `main` | The live site's copy, or `seed/` if there is no live site | Yes |

- If CelesTrak says its data has not changed, the run ends cleanly and the site stays as it was.
- If the download fails in any other way, the run fails, GitHub notifies the owner and the site stays as it was. The script never retries.
- An open page checks for new data every 30 minutes and swaps it in without reloading. It shows a warning when the data is more than 24 hours old.

**GitHub pauses scheduled workflows after 60 days without repository activity.** The site stays up, but its data stops updating. To restart it, open the repository's Actions tab, select "Refresh and deploy" and choose "Enable workflow". The command line does the same:

```bash
gh workflow enable deploy.yml --repo jjohns2950/satellite-map
```

## Accuracy limits

Positions are approximate. Do not use them for collision avoidance.

- Positions come from the SGP4 orbit model. As a general rule, not measured here, it is off by about a kilometer when the orbit was measured and by a few more kilometers for each day since, mostly in low orbit.
- The model does not know about maneuvers made after the orbit was measured. The details panel shows how old each satellite's data is.
- A craft counts as attached to a space station if its data puts it within 50 km of the station at some moment between the times the two orbits were measured, in nearly the same orbit. Arrivals and departures therefore show once CelesTrak's data does. A craft passing that close could be listed by mistake for a few hours.
- Running time far ahead of now makes positions less accurate.
- Satellites the model cannot place are left off the map and counted under the legend.
- "Active" is CelesTrak's judgment.

## Development

Node 22.18 or later is required. Local builds use the snapshot in `seed/`, so they never contact CelesTrak.

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm test
```

Do not run `npm run fetch-data` repeatedly: each run is a CelesTrak request.

The map files in `src/detail/` are generated and committed. To rebuild them, for example after changing the version of Natural Earth pinned in `scripts/build-map.mjs`:

```bash
npm run build-map
```

This downloads Natural Earth from GitHub into `node_modules/.cache/`, keeps only the fields the map needs, rounds coordinates to 0.01° and cuts the shapes into 10° cells, so the map draws only what is in view.
