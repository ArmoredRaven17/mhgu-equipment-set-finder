# MHGU Equipment Set Finder

Pick the armor skills you want; the app searches every combination of Monster Hunter Generations Ultimate armor,
talismans and decorations for sets that activate them. Built on the MH4U Equipment Set Finder (itself built on the
MH3U and MHFU ones).

Game data was extracted from the Nintendo Switch ROM.

Every set is totalled a second time by separate code (`docs/engine.js`, through `docs/guard.js`) before it is shown.
A set that fails that check is dropped, counted in the status line and logged to the console.

## How a set is totalled

As read from the game's activation code:

- each piece's points are its own skills and those of the decorations in it;
- the chest counts once more for every worn piece that carries Torso Up, its decorations too;
- a tree gives a skill at -20, -15, -10, +10, +15 and +20 points;
- **Talisman Boost** (Double Talisman) counts the talisman and the decorations in it a second time, minus points too;
- **Secret Arts** (Skill +2) adds 2 points to every tree the set has points on (a Soul or Soul X tree only if those
  points are not 0). The 2 points are never doubled, and they can be what brings Talisman Boost to its skill;
- only 20 skills are active: highest total first, ties to the lower skill id.

No decoration and no talisman carries Torso Up, Secret Arts or Talisman Boost; the data build fails if one does.

## Talismans

The talisman is the sixth part of a set. A talisman is made when a charm (Mystery, Shining, Timeworn or Enduring) is
appraised, by rules read from the game's code (`docs/talismans.js` describes them; `docs/data/talismans.js` holds
each charm's skill rows and slot chances, taken from the Talisman Odds app's tables). **Talismans** chooses which a
search may use:

- **None** no talisman;
- **Slotted** any talisman, for its slots alone (shown as "Any Talisman" with 1, 2 or 3 slots);
- **1-Skill** also talismans with one skill;
- **2-Skill** every talisman;
- **User** only the talismans you enter (the Talismans button), whatever they are.

Slotted, 1-Skill and 2-Skill use only talismans a charm can give, and only the charms that can be got at the chosen
quest levels: Mystery Charm from Village 3 stars or Hub 1 star, Shining Charm from Village 5 stars or Hub 1 star,
Timeworn Charm from Village 6 stars or Hub 4 stars, Enduring Charm from Village 10 stars or G1 (worked out by
`scripts/ranks.mjs` like a material: a map's secret area counts only for quests that can start in it, which no Low
Rank quest can; the build
fails if a charm has no source). Your own talismans (User, or a pinned one) are used at any level.
Each armor combination is listed once, with the
likeliest kind of talisman that completes it, or with none when none is needed. Pin a talisman (Pin a piece,
Talisman) to search with your own.

## Run

    node scripts/dev-server.mjs 8144

Plain JavaScript, no build step, served from `docs/`.

## Data

    node scripts/build-data.mjs       # docs/data/*.js from mh-rom-tools' out/gu and the Talisman Odds tables

`docs/data/build-report.txt` lists what is assumed, left out or not known.

## Tests

    node scripts/test-engine.mjs        # the checker; talismans.js against a step-by-step simulation of the generator
    node scripts/test-search.mjs        # solver vs brute force on small tables, then real requests

## Known limits

- Quest-level limits (Village 1-10 stars, Hub 1-7 stars and G1-G4) are worked out per piece and decoration from the
  ROM bundle's quest, monster and gathering data by `scripts/ranks.mjs`. The assumptions are listed at the top of
  that file and in the build report. A Special Permit quest counts from the first Hub level of its rank. An Arena
  quest's rewards (coins, tickets) count from the Hub level equal to the quest's own star level; that the Arena
  opens with the Hub's stars was not read from the game. Event and Training quests are not counted.
- Some materials have no source there (scraps, village tickets, shop and trade items). An armor piece made from one
  is uncertain, and falls back to its name: besides its sourced materials it needs the first High Rank level
  (Village 6 stars or Hub 4 stars) if its name ends in S or R, the first G Rank level (Village 10 stars or G1) if
  it ends in X, XR or Z, and otherwise the first Low Rank level (so it is not searched with both Village and Hub at
  None). A piece whose materials all have a source keeps the level they give. Such a material does not hold a
  decoration back. The build report lists every piece the rule moved.
- Armor with no recipe in the ROM bundle (46 pieces) is given to the hunter another way: it is searched at every
  quest level and its materials show as N/A. **Uncraftable armor** (Yes by default) set to No leaves those pieces
  out of the search; a pinned one is still used.
- Every piece is taken fully upgraded: the Soul and Soul X points of Deviant armor, which the game counts only from
  an upgrade level, are always counted.
- A Soul skill is listed under its own name; the skills it is made of are not listed with it.
- "Likeliest" is the chance one appraisal of the best charm for a kind of talisman gives one of that kind, among
  the charms of the chosen quest levels. How
  often each charm is found, and the Melding Pot, are not counted.
- Talismans offered for their slots alone are ones with a single skill; with negative skills hidden, a set that
  only some other talisman's spare points would clear is not looked for.
- With negative skills hidden, a set that passes only because a negative skill falls past the 20 active skills is
  not looked for.
