# Satellite map

This site shows the live position of every active satellite, about 17,000 of them, on a 2D map: https://jjohns2950.github.io/satellite-map/

It also shows 467 unlisted objects, mostly classified government satellites whose orbits the US leaves out of its public data. Volunteers who observe them from the ground supply the orbits.

## What it shows

- Each dot is one satellite, placed at the point on Earth directly below it and colored by class. Starlink, about two thirds of the total, is drawn smaller and dimmer so the rest stay visible.
- The legend filters by class and counts the satellites in each. "Select all" shows every class again. When all are shown it reads "Select none", which makes it quick to look at one class alone. Search takes a name or a NORAD catalog number.
- Clicking or tapping a satellite shows its altitude, speed, position, orbit and launch number (the year and that year's count, such as 2022-053), plus its path over the ground for the last orbit (dashed) and the next one (solid).
- The details start with what the satellite is: its purpose, owner, country, maker and launch date, from the GCAT catalog. Where GCAT has no confirmed match, they say "unknown". See [Identities](#identities).
- Purple marks an unlisted object, tracked by hobbyists. Its details say where the orbit comes from, when the object was last observed and whether the orbit is too old to trust. See [Unlisted objects](#unlisted-objects).
- Shift-clicking adds a satellite to the ones already selected, so several orbits show at once, and shift-clicking it again takes it out. The details and launch siblings are those of the one added last. Holding `Shift` while choosing a search result adds it too. A plain click goes back to one. There is no touch equivalent.
- Selecting a satellite also highlights its launch siblings, the other active satellites from the same launch, and dims the rest. The "Launch siblings" button in the details counts them and turns the highlight on and off.
- On a phone, everything opens small so the map stays in view. See [On a phone](#on-a-phone).
- The International Space Station (ISS) and the Chinese one, Tiangong (CSS), are always labeled. Each is one dot, although the data lists its modules and docked craft as satellites of their own. A station's launch is that of its first module: 1998 for the ISS, 2021 for Tiangong. Its details list everything attached, each with its own launch year, and searching for any of them opens the station. Its identity is that of the first module, and says so.
- Satellites released from the ISS carry its launch ID, 1998-067, although they went up years later. They are not counted as its siblings. Their details say "Released from ISS" instead, and give the real launch date and number if GCAT has them, or "unknown" if not.
- Where satellites crowd together, a click picks the nearest in reach (8 px for a mouse, 20 px for a finger). Zoom in to tell them apart. With a mouse, a thin ring marks the satellite a click would pick.
- Time runs at 1x, 10x or 60x. "Live" returns to now. The darker area of the map is night.
- Latitude and longitude lines are labeled in degrees at the map's edges, and get closer together as you zoom in.
- Zooming in adds geographic detail, listed below. Small gray squares mark cities, hollow for national capitals, so they are not taken for satellites.
- Keyboard: arrow keys pan, `+` and `-` zoom, `0` resets, `Esc` closes the details.

The first matching rule sets the class:

| Class | Rule |
| --- | --- |
| Unlisted | Not in CelesTrak's data |
| Space stations | NORAD 25544 (ISS) and 48274 (Tiangong), the first module of each |
| Starlink | Name |
| Other broadband | Name: OneWeb, Kuiper, Hulianwang (China's Guowang) or Qianfan |
| Highly elliptical | Eccentricity of 0.25 or more |
| Geosynchronous | Period of 1,400 to 1,520 minutes |
| Low orbit | Period of 128 minutes or less, which is an average altitude up to about 2,000 km |
| Medium orbit | Everything else, mostly navigation satellites |

## On a phone

- Selecting a satellite zooms out until its whole orbit fits, and dims every other satellite that is not a launch sibling. Closing the details puts the map back, unless you have moved it since.
- If you had already zoomed in and tap a satellite, the map stays there. "Fit orbit" shows the whole orbit. Choosing a search result always does.
- The details open with the name, purpose, altitude and speed. "Details" shows the rest, and still leaves room for the whole map above it.
- "Classes" opens the legend and the number of satellites shown. "More" opens the map projection, the age of the data and the credits. A warning about old data shows without opening anything.
- Held sideways, the details open at the left and the map moves over beside them.

These apply to screens up to 720 px wide, and to screens up to 500 px high that are wider than they are high.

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

Orbits of objects that CelesTrak does not list come from [Mike McCants' files](https://mmccants.org/tles/), made from the observations of the SeeSat-L list. They are in the older TLE format, which the site converts to CelesTrak's fields.

Identities come from [GCAT](https://planet4589.org/space/gcat), the General Catalog of Artificial Space Objects by Jonathan McDowell, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The site publishes a shortened copy: codes are spelled out, four country names are corrected or written in full, and most fields are left out.

The map comes from [Natural Earth](https://www.naturalearthdata.com/), which is in the public domain. Land outlines are from the `world-atlas` package, and everything else is from [Natural Earth 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2). Borders, names and disputed areas are shown as Natural Earth gives them, except that 11 disputed reefs, buffer zones and leased bases it lists among countries are not named. City positions are Natural Earth's too, and can be a few hundredths of a degree from the center of town.

CelesTrak updates every two hours, allows one download per update and blocks addresses that repeat requests. The browser therefore never contacts CelesTrak; it reads a copy published with the site.

## Unlisted objects

These are mostly classified government satellites, such as US spy satellites, which the US leaves out of its public data. A few are related hardware, such as rocket stages, and some have not been identified.

"Hobbyist" refers only to the source of the orbit and of the "last observed" date. Volunteers on the SeeSat-L list observe these objects from the ground, and Mike McCants publishes the resulting orbits. Hobbyists did not build these satellites and do not own or run them. Amateur-radio satellites and student CubeSats are something else, and are normally in CelesTrak's data. Owner, country and purpose come from GCAT, as for any other satellite.

All 467 objects in the files are included (25 December 2026). Where CelesTrak has an object too, only CelesTrak's orbit is used, which so far is never.

- **Age.** One file, `classfd`, gives each orbit as last observed. The other, `inttles`, carries 65 of them forward to today. The map uses the second for the position and the first for the "last observed" date, because the second is dated today even for an object last seen seven years ago.
- **Old orbits.** The details warn that the position is a rough guess if the object was last observed more than 60 days ago in low orbit, or two years ago in a higher one. These limits are a judgment, not a measured error.
- **No position.** The orbit model cannot place six objects, whose orbits are too old. Search still finds them.
- **Temporary numbers.** 162 objects have a number from 90000 to 99999, which observers give to what they cannot match to the catalog. Their identity and launch are unknown, so they are titled "Unknown". Observers call most of them "Starshield", which the map leaves out because it is not confirmed. Search finds them by number. Some may be the same satellite as another one on the map.
- **Came down.** GCAT has five of them as no longer in orbit. Their details give the date.

## Identities

GCAT is matched on the US (NORAD) catalog number. On 25 December 2026 that identified 16,669 of 17,004 satellites. The other 335 are shown as unknown, because GCAT itself has not settled which satellite is which:

- For 302, GCAT gives no US number. Its own serial number looks like a match, but can belong to another satellite from the same launch, so it is not used.
- For 33, GCAT marks the match as a guess.

A match is also dropped if the two sources give different launches. "Uncertain" after a purpose, owner or maker is GCAT's own doubt.

| Shown | GCAT table and column |
| --- | --- |
| Purpose | `psatcat`, `psatcat100k`: Category, with Class in parentheses |
| Owner, country, maker | `satcat`, `satcat100k`: Owner, State, Manufacturer, spelled out from `orgs` |
| Launch date and number | `satcat`, `satcat100k`: LDate, Launch_Tag |

Names are GCAT's, some of them in the original language, but the map leaves out the place where they name one office of a company, such as "SpaceX (Seattle)". The browser downloads identities, about 270 KB compressed, the first time a satellite is selected.

## How refresh works

One workflow, [`deploy.yml`](.github/workflows/deploy.yml), does everything:

| Trigger | CelesTrak orbits | Deploys |
| --- | --- | --- |
| Every two hours, or a manual run | One CelesTrak request | Only if a download from any source is new and valid |
| Push to `main` | The live site's copy, or `seed/` if there is no live site | Yes |

Every run, whatever started it, also updates the other two sources:

- Orbits of unlisted objects: it asks whether either file has changed, and downloads them (26 KB) if so.
- Identities: it uses the live site's copy while that is less than a day old. After that it asks GCAT whether anything has changed, and downloads its tables (26 MB) only if so.

What can go wrong:

- If CelesTrak says its data has not changed, the run ends cleanly and the site stays as it was.
- If the CelesTrak download fails in any other way, the site keeps its last good orbits and the run only shows a warning. Once those orbits are more than 24 hours old, a run in which the download fails is marked as failed, and GitHub notifies the owner. The script never retries; the next run does.
- If GCAT or Mike McCants' site fails, the site keeps its last good copy and the run only shows a warning. Once that copy is more than two weeks old, the run fails and GitHub notifies the owner.
- No failure holds back new data from another source.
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

Node 22.18 or later is required. Local builds use the snapshots in `seed/`, so they never contact CelesTrak or GCAT. There is no snapshot of the unlisted objects, so local builds show none. To add them, run this first:

```bash
SITE_URL=https://jjohns2950.github.io/satellite-map node scripts/update-hobbyist.mjs
```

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
