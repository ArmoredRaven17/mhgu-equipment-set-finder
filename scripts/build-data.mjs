// build-data.mjs — builds docs/data/*.js for the MHGU Equipment Set Finder.
//
//   node scripts/build-data.mjs [--out <dir>] [--rom <dir>] [--tal <file>]
//
// SOURCES
//   mh-rom-tools/out/gu   armor.json, decorations.json, skills.json,
//                         quests.json, monsters.json, gathering.json — read
//                         from the Switch game. The source of every piece,
//                         slot count, skill point and skill step in the app.
//   mhgu-talisman-odds/docs/talisman-data.js
//                         the game's talisman tables (amuletSkillData /
//                         amuletSlotData), generated from the ROM by
//                         MHGU-Extract/charm/build_page_data.py.
//   Facts taken from MHGU-Extract/skills-ledger/notes/A-activation.md (the
//   game's activation code, read there): Torso Up is tree 203 and has no
//   ladder; the skill steps are -20 -15 -10 / +10 +15 +20 (+25 repeats +20);
//   20 skills can be active; trees 144-179 are the Soul and Soul X trees.
//
// CHECKS (any failure stops the build, nothing is written)
//   - every tree but Torso Up has a ladder on the game's steps, and every
//     step names a skill the bundle has;
//   - every piece, decoration and talisman row names trees the bundle has;
//   - a Torso Up piece has no other skill and is never a chest piece;
//   - Secret Arts and Talisman Boost are on armor only (no decoration or
//     talisman row), which the search relies on;
//   - every talisman slot row adds up to 100, every skill row has a positive
//     top, and no first-skill row reaches 0 or below;
//   - every charm has a source in the quest, monster or gathering data.
// The report (docs/data/build-report.txt) lists what is assumed or unknown.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { buildRanks, encode, withTop, firstVillage, firstPort, any, NOWHERE } from "./ranks.mjs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const OUT = arg("--out", join(ROOT, "docs", "data"));
const ROM = arg("--rom", "C:/Coding Repos/mh-rom-tools/out/gu");
const TAL = arg("--tal", "C:/Coding Repos/mhgu-talisman-odds/docs/talisman-data.js");
const json = f => JSON.parse(readFileSync(join(ROM, f), "utf8"));

const romArmor = json("armor.json");
const romDecos = json("decorations.json");
const romSkills = json("skills.json");
// The talisman tables: a browser script that sets window.TALISMAN_DATA.
const romTalismans = (() => { const window = {}; new Function("window", readFileSync(TAL, "utf8"))(window); return window.TALISMAN_DATA; })();
const manifest = json("manifest.json");

const errors = [];
const report = [];
const norm = s => String(s).replace(/\s+/g, " ").trim();

// ---- skills -----------------------------------------------------------
// STEP_AT: the totals a tree's skill can change at, negative steps first.
// steps[tree] = the skill id at each of them (0 = none); a positive step the
// tree has no entry for carries the skill of the step below it.
// active[tree] = [[points, name], ...] one entry per distinct skill, at the
// first total that gives it, highest first.
const STEP_AT = [-20, -15, -10, 10, 15, 20];
const P0 = STEP_AT.findIndex(x => x > 0);
// Torso Up is tree 203; the bundle's skills.json leaves it out because it
// has no ladder (armor.json names it on the pieces that carry it).
const TORSO = 203;
if (romSkills.trees.some(t => t.id === TORSO)) errors.push("tree 203 is in skills.json: expected it to be Torso Up, left out");
const idOf = name => { const t = romSkills.trees.find(x => x.name === name); if (!t) errors.push(`tree ${name}: not found`); return t ? t.id : 0; };
// SECRET: at +10 its skill adds 2 points to every tree with points on the
// set. BOOST: at +10 its skill counts the talisman (and the decorations in
// it) twice. soul: the Soul and Soul X trees (the +2 skips one with no
// points). MAX_ACTIVE: the game lists 20 active skills, highest total first.
const skills = { TORSO, SECRET: idOf("Secret Arts"), BOOST: idOf("Talisman Boost"), soul: {}, MAX_ACTIVE: 20, STEP_AT, trees: { [TORSO]: "Torso Up" }, steps: {}, names: {}, active: {}, cats: {} };
for (let t = 144; t <= 179; t++) skills.soul[t] = 1;
for (const s of romSkills.skills) skills.names[s.id] = norm(s.name);
const treeId = new Map();
for (const t of romSkills.trees) {
  const name = norm(t.name);
  if (treeId.has(name)) errors.push(`tree name twice: ${name}`);
  if (!(t.id > 0 && t.id < 256)) errors.push(`tree id ${t.id}`);
  treeId.set(name, t.id);
  skills.trees[t.id] = name;
  if (t.id === TORSO) continue; // a flag, not a ladder
  const row = STEP_AT.map(() => 0);
  for (const l of t.ladder) {
    const k = STEP_AT.indexOf(l.points);
    if (l.points === 25) continue; // the +25 step repeats +20 in this game
    if (k < 0) errors.push(`tree ${name}: a step at ${l.points}`);
    else if (!skills.names[l.skill]) errors.push(`tree ${name}: step ${l.points} names skill ${l.skill}, not in the bundle`);
    else row[k] = l.skill;
  }
  if (!row[P0]) errors.push(`tree ${name}: no skill at +${STEP_AT[P0]}`);
  for (let k = P0 + 1; k < row.length; k++) if (!row[k]) row[k] = row[k - 1];
  for (let k = P0 - 2; k >= 0; k--) if (!row[k]) row[k] = row[k + 1];
  skills.steps[t.id] = row;
  const lad = [];
  for (let k = P0; k < row.length; k++) if (row[k] && row[k] !== (k > P0 ? row[k - 1] : 0)) lad.push([STEP_AT[k], skills.names[row[k]]]);
  for (let k = P0 - 1; k >= 0; k--) if (row[k] && row[k] !== (k < P0 - 1 ? row[k + 1] : 0)) lad.push([STEP_AT[k], skills.names[row[k]]]);
  lad.sort((a, b) => b[0] - a[0]);
  skills.active[t.id] = lad;
}

// ---- armor ------------------------------------------------------------
const CLASS = { Both: 0, Blademaster: 1, Gunner: 2 };
const GENDER = { Both: 0, Male: 1, Female: 2 };
const armor = { head: {}, chest: {}, arms: {}, waist: {}, legs: {} };
const pieceMats = new Map();
const pieceRecipe = new Map(); // piece -> [[material, quantity], ...]
const noRecipe = [];
let nPieces = 0;
const SLOT = { Head: "head", Chest: "chest", Arms: "arms", Waist: "waist", Legs: "legs" };
const special = new Set(); // pieces carrying Secret Arts or Talisman Boost
for (const e of romArmor) for (const p of e.pieces) {
  // A set's pieces share the set's id; a piece is its part and that id.
  const slot = SLOT[p.slot], id = e.id, tag = `${p.slot} ${id}`;
  if (!slot) { errors.push(`${tag}: part ${p.slot}`); continue; }
  const name = norm(p.name);
  if (!name) { report.push(`skipped (no name): ${tag}`); continue; }
  if (armor[slot][id]) { errors.push(`${tag}: twice`); continue; }
  // A piece with no recipe in the bundle cannot be made at the smithy: the
  // game gives it to the hunter another way. It is searched like any other
  // piece, at every quest level (the bundle does not say when it is given),
  // and the page shows its materials as N/A. They are listed in the report.
  const create = p.create || [];
  if (!create.length) noRecipe.push(name);
  const sk = [];
  let torso = false;
  for (const [tn, pts] of p.skills) {
    if (norm(tn) === "Torso Up") { torso = true; continue; }
    const t = treeId.get(norm(tn));
    if (!t) { errors.push(`${tag} ${name}: unknown tree ${tn}`); continue; }
    if (t === skills.SECRET || t === skills.BOOST) special.add(name);
    sk.push([t, pts]);
  }
  if (torso && sk.length) errors.push(`${tag} ${name}: Torso Up piece with other skills`);
  if (torso && slot === "chest") errors.push(`${tag} ${name}: Torso Up on a chest piece`);
  if (!(p.slots >= 0 && p.slots <= 3)) errors.push(`${tag} ${name}: slots ${p.slots}`);
  if (CLASS[e.class] === undefined || GENDER[e.gender] === undefined) errors.push(`${tag}: class/gender ${e.class}/${e.gender}`);
  if (e.res.length !== 5) errors.push(`${tag} ${name}: ${e.res.length} resistances`);
  const d = e.defense;
  // res: Fire, Water, Thunder, Ice, Dragon (the bundle's order). d: defense
  // as made and fully upgraded. A Deviant piece's Soul points count only
  // from an upgrade level on; the app takes every piece as fully upgraded.
  armor[slot][id] = {
    n: name, r: e.rarity, c: CLASS[e.class], g: GENDER[e.gender], s: p.slots,
    sk, ...(torso ? { t: 1 } : {}), res: e.res, d: [d[0], d[d.length - 1]],
  };
  pieceMats.set(armor[slot][id], create.map(m => m[0]));
  pieceRecipe.set(armor[slot][id], create);
  nPieces++;
}

// ---- when each piece can be made (see ranks.mjs) -----------------------
// a: eleven base-13 digits, one per Village level 0..10 (0 none, 1-6 Low
// Rank, 6-10 High Rank, 10 G Rank): the least Hub level (0 none, 1-3 Low
// Rank, 4-7 High Rank, 8-11 = G1-G4) that unlocks the piece at that Village
// level; c = not at any level. With both tracks finished (10 and G4) every
// piece is searched.
const ranks = buildRanks(ROM);
const rankNotes = { derived: 0, partial: 0, none: 0, unknown: new Map() };
for (const slot of Object.keys(armor)) for (const a of Object.values(armor[slot])) {
  const mats = pieceMats.get(a);
  const r = ranks.ofMaterials(mats);
  for (const u of r.unknown) rankNotes.unknown.set(u, (rankNotes.unknown.get(u) || 0) + 1);
  if (!mats.length || r.unknown.length === mats.length) rankNotes.none++;
  else if (r.unknown.length) rankNotes.partial++;
  else rankNotes.derived++;
  a.a = encode(withTop(r.a));
  a.v = firstVillage(r.a); a.h = firstPort(r.a); // first level on each track alone, 0 = never
}

// ---- decorations ------------------------------------------------------
// Only a decoration with a recipe in the bundle is used; one with none
// cannot be made (they are listed in the report). A decoration can be made
// once every material of one of its recipes can be got.
const decos = {};
const noDeco = [], decoUnknown = new Map();
for (const d of romDecos) {
  const sk = d.skills.map(([tn, pts]) => [treeId.get(norm(tn)), pts]);
  if (sk.some(x => !x[0] || x[0] === TORSO || x[0] === skills.SECRET || x[0] === skills.BOOST)) errors.push(`deco ${d.name}: bad tree`);
  if (!(d.slots >= 1 && d.slots <= 3)) errors.push(`deco ${d.name}: slots ${d.slots}`);
  if (decos[d.id]) errors.push(`deco id twice: ${d.id}`);
  if (!d.recipes || !d.recipes.length) { noDeco.push(norm(d.name)); continue; }
  let a = NOWHERE;
  for (const recipe of d.recipes) {
    const r = ranks.ofMaterials(recipe.map(m => m[0]));
    for (const u of r.unknown) decoUnknown.set(u, (decoUnknown.get(u) || 0) + 1);
    a = any(a, r.a);
  }
  decos[d.id] = { n: norm(d.name), s: d.slots, sk, a: encode(withTop(a)) };
}

// ---- talismans --------------------------------------------------------
// The game's talisman roll (0x14b790; MHGU-Extract/charm/charm-roll.md): per
// charm, the first-skill rows [tree, min, max], the chance of a second
// skill, its rows, and 21 rows of the chances of 0-3 slots. skill[2k] is
// charm k's first list and skill[2k+1] its second; no2[k] is the chance in
// 100 of no second skill. How a talisman comes out of them is in
// docs/talismans.js. a: from which quest levels the charm can be got
// (ranks.mjs, the charm item's own sources): a talisman is searched once a
// charm that can turn into it is available.
const CHARMS = ["Mystery Charm", "Shining Charm", "Timeworn Charm", "Enduring Charm"];
const items = new Set(json("items.json").map(i => norm(i.name)));
const talismans = { charms: [] };
const charmRows = [];
const hubName = p => (p > 7 ? "G" + (p - 7) : String(p));
if (romTalismans.skill.length !== 8 || romTalismans.slot.length !== 4 || romTalismans.no2.length !== 4) errors.push("talisman tables: not 4 charms");
CHARMS.forEach((cn, k) => {
  if (!items.has(cn)) errors.push(`${cn}: not an item of the game`);
  const rows = (list, first) => list.map(([t, min, max]) => {
    if (!skills.trees[t] || t === TORSO || t === skills.SECRET || t === skills.BOOST) errors.push(`${cn}: talisman row names tree ${t}`);
    if (romTalismans.names[t] && norm(romTalismans.names[t]) !== skills.trees[t]) errors.push(`${cn}: tree ${t} is ${romTalismans.names[t]} there, ${skills.trees[t]} here`);
    if (!(max > 0) || min > max) errors.push(`${cn}: row ${t} ${min}..${max}`);
    if (first && min < 1) errors.push(`${cn}: first-skill row ${t} starts at ${min}`);
    if (min < -32 || max > 16) errors.push(`${cn}: row ${t} ${min}..${max} does not fit`);
    return [t, min, max];
  });
  const slots = romTalismans.slot[k];
  if (slots.length !== 21) errors.push(`${cn}: ${slots.length} slot rows`);
  for (const r of slots) if (r.length !== 4 || r.reduce((n, x) => n + x, 0) !== 100) errors.push(`${cn}: slot row ${r}`);
  const c2 = 100 - romTalismans.no2[k], s2 = rows(romTalismans.skill[2 * k + 1], false);
  if (c2 > 0 && !s2.length) errors.push(`${cn}: a second-skill chance and no rows`);
  const found = ranks.regions.get(cn);
  if (!found) errors.push(`${cn}: no source found in the quest, monster or gathering data`);
  const at = found ? withTop(found) : NOWHERE;
  charmRows.push(`${cn}: Village ${firstVillage(at) || "-"}, Hub ${firstPort(at) ? hubName(firstPort(at)) : "-"}`);
  talismans.charms.push({ n: cn, a: encode(at), s1: rows(romTalismans.skill[2 * k], true), c2, s2, slots });
});

// ---- materials --------------------------------------------------------
// What each piece is made from at the smithy: materials[part][id] is a flat
// list of item index, quantity, item index, quantity ...; items[] holds the
// names. The page shows it on a result; the search does not read it.
const materials = { items: [] };
{
  const idx = new Map();
  for (const slot of Object.keys(armor)) {
    materials[slot] = {};
    for (const [id, a] of Object.entries(armor[slot])) {
      const rec = pieceRecipe.get(a);
      if (!rec || !rec.length) continue;
      const flat = [];
      for (const [n, q] of rec) {
        const name = norm(n);
        if (!name || !(q > 0)) errors.push(`${a.n}: material ${n} x${q}`);
        if (!idx.has(name)) { idx.set(name, materials.items.length); materials.items.push(name); }
        flat.push(idx.get(name), q);
      }
      materials[slot][id] = flat;
    }
  }
}

// ---- report and output ------------------------------------------------
const hash = Object.entries(manifest.rom)[0];
report.unshift(
  `ROM bundle made ${manifest.made}; ${hash[0]} ${String(hash[1]).slice(0, 16)}`,
  `armor pieces: ${nPieces} (ROM entries ${romArmor.length}; ${noRecipe.length} with no recipe: searched at every level, materials N/A)`,
  `decorations: ${Object.keys(decos).length} (ROM entries ${romDecos.length}; ${noDeco.length} with no recipe are left out)`,
  `trees: ${Object.keys(skills.trees).length}; ladders: ${Object.keys(skills.active).length}; activated skills: ${Object.keys(skills.names).length}`,
  `talisman charms: ${talismans.charms.length}`,
  `quests counted: ${ranks.counted}; small monsters (counted from each band's first level): ${ranks.smalls.length}`,
  `made-when (Village / Hub): every material sourced ${rankNotes.derived}; some materials without a source ${rankNotes.partial}; no material sourced ${rankNotes.none}`,
  "",
  "-- NOT READ FROM THE GAME --",
  "when each Special Permit level opens: a Special Permit quest counts as a Hub quest of the first level of its rank (Low 1, High 4, G1)",
  "the upgrade level a piece is at: every piece counts as fully upgraded (a Deviant piece's Soul points count)",
  "Event quests are not counted, so a material only they give is listed below as having no source",
  "how likely each charm is to be found: the app orders talismans by the chance one appraisal of the best charm for them gives them",
  "",
  "-- the first level each charm is found at on one track alone (- = not on that track alone) --",
  ...charmRows,
  "",
  `-- pieces carrying Secret Arts or Talisman Boost (${special.size}) --`,
  ...special,
  "",
  `-- armor with no recipe in the bundle (${noRecipe.length}); searched at every quest level --`,
  ...noRecipe,
  "",
  `-- decorations with no recipe in the bundle (${noDeco.length}); not used --`,
  ...noDeco,
  "",
  `-- gathering tables with no listed quest of their rank on that map (${ranks.quiet.length}); counted from the first level of the rank --`,
  ...ranks.quiet,
  "",
  `-- secret areas no quest of that rank can start in (${ranks.closed.length}); not counted --`,
  ...ranks.closed,
  "",
  `-- monsters with reward tables but no counted quest (${ranks.noQuest.length}) --`, ...ranks.noQuest,
  "",
  `-- armor materials with no source in the bundle's quest, monster or gathering data (${rankNotes.unknown.size}); they do not hold a piece back --`,
  ...[...rankNotes.unknown].sort((x, y) => y[1] - x[1]).map(x => `${x[0]}: ${x[1]} pieces`),
  "",
  `-- decoration materials with no such source (${decoUnknown.size}); they do not hold a decoration back --`,
  ...[...decoUnknown].sort((x, y) => y[1] - x[1]).map(x => `${x[0]}: ${x[1]} recipes`),
  "",
);
if (errors.length) {
  console.error(`BUILD FAILED: ${errors.length} problem(s)`);
  for (const e of errors.slice(0, 80)) console.error("  " + e);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
const emit = (file, name, obj) =>
  writeFileSync(join(OUT, file), `// Generated by scripts/build-data.mjs — do not edit.\n(typeof window !== "undefined" ? window : globalThis).${name} = ${JSON.stringify(obj)};\n`);
emit("skills.js", "SS_SKILLS", skills);
emit("armor.js", "SS_ARMOR", armor);
emit("decos.js", "SS_DECOS", decos);
emit("materials.js", "SS_MATERIALS", materials);
emit("talismans.js", "SS_TALISMAN_RULES", talismans);
writeFileSync(join(OUT, "build-report.txt"), report.join("\n") + "\n");
console.log(report.slice(0, 7).join("\n"));
console.log(`written to ${OUT}`);
