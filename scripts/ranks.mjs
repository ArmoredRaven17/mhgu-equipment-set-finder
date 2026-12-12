// ranks.mjs — from which quest level can a piece of armor be made?
//
// The game has two quest tracks (the levels and ranks are the ROM bundle's
// own, quests.json):
//   Village  1-6 stars Low Rank, 6-10 stars High Rank, 10 stars G Rank   level 1..10
//   Hub      1-3 stars Low Rank, 4-7 stars High Rank, G1-G4 G Rank       level 1..11
// (G1-G4 are levels 8-11). In the code the Village is track V and the Hub
// track P ("port", the name this module had in the MH3U app it began in).
// A piece can be made once every one of its materials can be got, and a
// material may come from either track. This module works that out from the
// ROM bundle (mh-rom-tools/out/gu):
//
//   quests.json     each quest's track, level, rank, locale, monsters, rewards
//   monsters.json   carve / tail / break / shiny / capture / gather / mine tables per rank
//   gathering.json  gathering points per map and rank
//
// A REGION answers "is it available to a hunter at Village level v and
// Hub level p?" for every pair. It is 11 numbers, one per Caravan
// level 0..10: the least Hub level that is enough at that Village
// level (0 = none needed, NEVER = not at any level). Regions are joined with
// any() and all(). In the data files a region is eleven base-13 digits.
//
// ASSUMPTIONS (stated in build-report.txt too):
//   - A monster's Low Rank table applies from the first Low Rank quest it is
//     in on each track, its High Rank table from the first High Rank quest,
//     its G Rank table from the first G Rank quest. A large monster in a
//     delivery or survival quest counts only when the objective names it.
//     A quest that only asks to repel a monster counts like a hunt.
//   - No quest lists small monsters. A small monster counts from the first
//     level of each band (Village Low 1, High 6, G 10; Hub Low 1, High 4,
//     G 8 = G1).
//   - A Special Permit quest (the Deviants) counts as a Hub quest of the
//     first level of its rank: Low 1, High 4, G1. When each permit level
//     opens was NOT read from the game.
//   - A map's gathering table for a rank applies from the first quest of that
//     rank set on that map, per track; on a map no listed quest of that rank
//     is set on, from the first level of each band of that rank.
//   - A SECRET AREA (gathering.json "secret": the area the game's start
//     chooser 0x3ad050 flags, sQuest.mFlgStartSecret) is reached only by
//     starting the quest in it. Its table for a rank applies from the first
//     quest of that rank on that map whose own start draw can land there
//     (quests.json start.secret, from cQuestData.mStartType and the start
//     table at main.data 0x174cb00), and not at all when there is none. No
//     Low Rank quest has a random start, so no secret area counts at Low Rank.
//   - An Arena quest's rewards (its reward rows and guaranteed items) count
//     from the Hub level equal to the quest's own star level (2-7 stars,
//     G1-G4); that the Arena opens with the Hub's stars was NOT read from
//     the game. Rewards only: an Arena quest does not make its monsters'
//     carve or break tables count, and does not open its map's gathering.
//   - Training and Event quests are not counted.
//   - Combinations, shops and trades are not read here, so some materials
//     have no source found; they are listed in the report. Such a material
//     does not hold a DECORATION back.
//   - An armor piece that has a recipe and at least one material with no
//     source found is UNCERTAIN: its materials alone do not say when it can
//     be made. Decided by the owner on 2026-12-11: "If we are uncertain, we
//     can fallback to their suffix, set them to the minimal level for each
//     rank." ("R pieces are high rank. XR is G Rank"; "a lot of the time
//     anything like Jaggi is Low Rank, Jaggi S is High rank, and Jaggi X is
//     G Rank"; but "Some armors are not in Low Rank ... And then some armors
//     are only G Rank", so a base name proves nothing.) An uncertain piece
//     is made when its sourced materials can all be got AND the floor of its
//     name is reached (floorOf): a name ending " S" or " R" the first High
//     Rank level of either track (Village 6 or Hub 4), one ending " X",
//     " XR" or " Z" the first G Rank level (Village 10 or G1), any other
//     name the first Low Rank level (Village 1 or Hub 1: it only keeps the
//     piece out with both tracks at None). No other suffix or prefix is
//     read. A piece whose materials all have a source keeps the level they
//     give, whatever its name; a piece with no recipe has no level at all.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const VMAX = 10, GMAX = 11, NEVER = 12;
// Available from village level vm (0 = never there) or port level gm (0 = never there).
export function region(vm, gm) {
  const a = new Uint8Array(VMAX + 1);
  for (let v = 0; v <= VMAX; v++) a[v] = vm && v >= vm ? 0 : gm || NEVER;
  return a;
}
export const any = (a, b) => a.map((x, i) => Math.min(x, b[i]));
export const all = (a, b) => a.map((x, i) => Math.max(x, b[i]));
export const same = (a, b) => a.every((x, i) => x === b[i]);
export const NOWHERE = region(0, 0), ANYWHERE = new Uint8Array(VMAX + 1);
export const encode = a => Array.from(a, x => x.toString(13)).join("");
// With both tracks finished every piece is searched.
export const withTop = a => { const b = Uint8Array.from(a); b[VMAX] = Math.min(b[VMAX], GMAX); return b; };
// The first level a region opens at on one track alone (0 = never).
export const firstPort = a => (a[0] <= GMAX ? a[0] : 0);
export const firstVillage = a => { for (let v = 1; v <= VMAX; v++) if (a[v] === 0) return v; return 0; };

const TRACK = { Village: "V", Hub: "P", "Special Permit": "S" };
const RANKS = ["Low Rank", "High Rank", "G Rank"];
// band = track + rank; its first level
const FIRST = {
  "V|Low Rank": region(1, 0), "V|High Rank": region(6, 0), "V|G Rank": region(10, 0),
  "P|Low Rank": region(0, 1), "P|High Rank": region(0, 4), "P|G Rank": region(0, 8),
};
// The floor of an UNCERTAIN armor piece (see ASSUMPTIONS), from the end of
// its name: the first level of the rank on either track.
const floorRank = name => (/ (X|XR|Z)$/.test(name) ? "G Rank" : / (S|R)$/.test(name) ? "High Rank" : "Low Rank");
export const floorOf = name => { const rank = floorRank(clean(name)); return any(FIRST["V|" + rank], FIRST["P|" + rank]); };
// When an armor piece can be made. found = ofMaterials(its materials). A
// piece with a recipe and a material with no source is uncertain: the floor
// of its name is added to what its sourced materials say. Returns { a, plain
// (the materials alone), uncertain }.
export function pieceRegion(name, found, hasRecipe) {
  const uncertain = !!hasRecipe && found.unknown.length > 0;
  return { a: uncertain ? all(found.a, floorOf(name)) : found.a, plain: found.a, uncertain };
}
// names: the materials. A material with no source does not lower or raise
// the answer; it is returned in unknown. Returns { a, unknown }; a is
// NOWHERE-free: with nothing known it is ANYWHERE.
export function materialsRegion(regions, names) {
  let a = ANYWHERE;
  const unknown = [];
  for (const raw of names) {
    const n = clean(raw), r = regions.get(n);
    if (!r) { unknown.push(n); continue; }
    a = all(a, r);
  }
  return { a, unknown };
}
const bandsOf = rank => Object.keys(FIRST).filter(b => b.endsWith("|" + rank));
const at = (track, level) => (track === "V" ? region(level, 0) : region(0, level));
const clean = s => String(s).replace(/\s+/g, " ").trim();

// opts.noArena: leave the Arena quests out (the build report uses it to say
// what counting them changed).
// Of an Arena quest's rewards only its coins and tickets count: the other rows
// (Well-done Steak, Voucher, Lifepowder...) are things made or bought elsewhere,
// and an Arena row must not become their only, late, source.
const arenaItem = n => /\b(Coin|Ticket)\b/.test(String(n));
export function buildRanks(dir, opts) {
  const arena = !(opts && opts.noArena);
  const json = f => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const regions = new Map(), why = new Map();
  const add = (name, reg, src) => {
    const n = clean(name);
    if (!n || same(reg, NOWHERE)) return false;
    const old = regions.get(n) || NOWHERE, now = any(old, reg);
    if (same(old, now)) return false;
    regions.set(n, now);
    (why.get(n) || why.set(n, []).get(n)).push(`${encode(reg)} ${src}`);
    return true;
  };
  const note = (map, key, band, reg) => {
    const o = map.get(key) || map.set(key, {}).get(key);
    o[band] = o[band] ? any(o[band], reg) : reg;
  };

  const monsters = json("monsters.json").monsters;
  const allNames = monsters.map(m => m.name);
  // Does a large monster listed for a quest count as huntable in it? Yes
  // unless the quest is a delivery or a survival; then only when the
  // objective names it, and not as part of a longer monster name.
  const target = (objective, name) => {
    const o = clean(objective).toLowerCase(), n = name.toLowerCase();
    if (!/^(deliver|survive)/.test(o)) return true;
    if (!o.includes(n)) return false;
    return !allNames.some(x => x.length > name.length && x.toLowerCase().includes(n) && o.includes(x.toLowerCase()));
  };

  // Quests: rewards; where each monster appears; when each map opens.
  const seen = new Map();  // monster name -> { band: region }
  const maps = new Map();  // map name -> { band: region }
  const secrets = new Map(); // map name -> { band: region }: quests that can start in the map's secret area
  const hubLevel = level => (level > 10 ? level - 3 : level); // G1-G4 are 11-14 in the bundle
  let counted = 0, arenaCounted = 0;
  for (const q of json("quests.json")) {
    let track = TRACK[q.category];
    const rank = String(q.rank).replace(/^Village /, ""); // "Village Low Rank" is Low Rank
    if (q.category === "Arena") {
      // Rewards only, as a Hub quest of the quest's own level.
      const level = hubLevel(q.level);
      if (!arena || !RANKS.includes(rank) || !(level >= 1 && level <= GMAX)) continue;
      arenaCounted++;
      const reg = at("P", level);
      for (const slot of q.rewards || []) {
        for (const it of slot.items || []) if (arenaItem(it[0])) add(it[0], reg, `Arena quest ${q.title}`);
        if (slot.guaranteed && arenaItem(slot.guaranteed[0])) add(slot.guaranteed[0], reg, `Arena quest ${q.title}`);
      }
      continue;
    }
    if (!track || !RANKS.includes(rank)) continue;
    counted++;
    let reg;
    if (track === "S") { track = "P"; reg = FIRST[`P|${rank}`]; }       // a Special Permit quest
    else reg = at(track, track === "P" ? hubLevel(q.level) : q.level);
    const band = `${track}|${rank}`;
    for (const slot of q.rewards || []) {
      for (const it of slot.items || []) add(it[0], reg, `quest ${q.title}`);
      if (slot.guaranteed) add(slot.guaranteed[0], reg, `quest ${q.title}`);
    }
    for (const [, name] of q.monsters || []) if (target(q.objective, name)) note(seen, name, band, reg);
    if (q.locale) {
      const map = String(q.locale).replace(/ \([DN]\)$/, ""); // day and night are one map
      note(maps, map, band, reg);
      if (q.start && q.start.secret != null) note(secrets, map, band, reg);
    }
  }

  // Monsters.
  const noQuest = [], smalls = [];
  for (const m of monsters) {
    if (m.small) smalls.push(m.name);
    const s = seen.get(m.name) || {};
    let used = false;
    for (const rank of Object.keys(m.rewards || {})) {
      let reg = NOWHERE;
      for (const band of bandsOf(rank)) {
        const r = m.small ? FIRST[band] : s[band];
        if (r) reg = any(reg, r);
      }
      if (same(reg, NOWHERE)) continue;
      used = true;
      for (const kind of Object.keys(m.rewards[rank])) for (const t of m.rewards[rank][kind]) for (const row of t.rows || [])
        add(row[1], reg, `${m.name} ${kind} ${rank}`);
    }
    if (!used) noQuest.push(m.name);
  }

  // Gathering.
  const quiet = [], closed = []; // closed: secret areas no quest of that rank can start in
  const items = (p, out) => {
    for (const it of p.items || []) out.push(it[0]);
    for (const o of p.outcomes || []) items(o, out);
    return out;
  };
  for (const map of json("gathering.json")) {
    const here = maps.get(map.name), hidden = secrets.get(map.name);
    for (const r of map.ranks) {
      let sreg = NOWHERE;
      for (const band of bandsOf(r.rank)) if (hidden && hidden[band]) sreg = any(sreg, hidden[band]);
      let reg = NOWHERE, fell = false;
      for (const band of bandsOf(r.rank)) {
        if (here && here[band]) reg = any(reg, here[band]);
      }
      if (same(reg, NOWHERE)) { fell = true; for (const band of bandsOf(r.rank)) reg = any(reg, FIRST[band]); }
      if (fell) quiet.push(`${map.name} ${r.rank}`);
      for (const area of r.areas) {
        if (area.secret && same(sreg, NOWHERE)) { closed.push(`${map.name} ${area.name} ${r.rank}`); continue; }
        for (const p of area.points) for (const n of items(p, [])) add(n, area.secret ? sreg : reg, `${map.name} ${area.name}${area.secret ? " (secret area)" : ""} ${r.rank}`);
      }
    }
  }

  const ofMaterials = names => materialsRegion(regions, names);
  return { regions, why, ofMaterials, noQuest, smalls, quiet, closed, counted, arenaCounted };
}
