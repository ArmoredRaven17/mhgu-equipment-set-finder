// load.mjs — loads the browser scripts into Node for the tests.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
for (const f of ["data/skills.js", "data/armor.js", "data/decos.js", "data/talismans.js", "talismans.js", "engine.js", "search.js", "guard.js"])
  require("../docs/" + f);
export const DATA = { armor: globalThis.SS_ARMOR, decos: globalThis.SS_DECOS, skills: globalThis.SS_SKILLS, talismans: globalThis.SS_TALISMANS };
export const { SSEngine, SSSearch, SSGuard, SSTalisman } = globalThis;
// A made-up skills table in the built shape, from rows of
// [tree, id<=-20, id<=-15, id<=-10, id>=10, id>=15, id>=20] and id -> name.
// (The real table has steps at 25 and 30 too; a made-up one may pass its own.)
export function makeSkills(rows, names, stepAt, maxActive) {
  const AT = stepAt || [-20, -15, -10, 10, 15, 20];
  const sk = { TORSO: 1, SECRET: 0, BOOST: 0, soul: {}, MAX_ACTIVE: maxActive || 6, STEP_AT: AT, trees: {}, steps: {}, names, active: {}, cats: {} };
  for (const [tree, ...row] of rows) {
    sk.trees[tree] = "T" + tree;
    sk.steps[tree] = row;
    const lad = [];
    const P0 = AT.findIndex(x => x > 0);
    for (let k = P0; k < AT.length; k++) if (row[k] && row[k] !== (k > P0 ? row[k - 1] : 0)) lad.push([AT[k], names[row[k]]]);
    for (let k = P0 - 1; k >= 0; k--) if (row[k] && row[k] !== (k < P0 - 1 ? row[k + 1] : 0)) lad.push([AT[k], names[row[k]]]);
    sk.active[tree] = lad.sort((a, b) => b[0] - a[0]);
  }
  return sk;
}
// One charm appraised every way it can come out, step by step as the game
// does it (0x14b790) — written apart from docs/talismans.js so the tests can
// hold that file to it. Returns Map(talisman id -> the chance of exactly it).
export function simulate(c, pack) {
  const out = new Map();
  const draw = ([, min, max]) => {
    const l = [];
    if (max > 0 && min <= 0) { for (let p = min; p <= 0; p++) l.push([p, 0.5 / (1 - min)]); for (let p = 1; p <= max; p++) l.push([p, 0.5 / max]); }
    else for (let p = min; p <= max; p++) l.push([p, 1 / (max - min + 1)]);
    return l;
  };
  for (const r1 of c.s1) for (const [p1, c1] of draw(r1)) {
    const tree1 = p1 !== 0 ? r1[0] : 0;
    const seconds = [[null, 0, 1 - c.c2 / 100]];
    for (const r2 of c.s2) for (const [p, cp] of draw(r2)) seconds.push([r2, p, c.c2 / 100 / c.s2.length * cp]);
    for (const [r2, rolled, c2] of seconds) {
      if (!(c2 > 0)) continue; // with a second skill certain, "none" never happens
      let p2 = rolled, tree2 = r2 && p2 !== 0 ? r2[0] : 0;
      if (tree1 === tree2) { tree2 = 0; p2 = 0; }
      // score = p1 / (max1 / 10) + p2 / (max2 / 10), a minus term counting
      // nothing; here as one fraction over max1 * max2, cut to a whole number.
      const m1 = r1[2], m2 = r2 ? r2[2] : 1;
      const num = (p1 > 0 ? p1 * 10 * m2 : 0) + (r2 && p2 > 0 ? p2 * 10 * m1 : 0);
      let score = (num - num % (m1 * m2)) / (m1 * m2);
      if (score > 20) score = 20;
      const row = c.slots[score];
      const sk = [];
      if (tree1) sk.push([tree1, p1]);
      if (tree2) sk.push([tree2, p2]);
      for (let s = 0; s < 4; s++) if (row[s]) { const id = pack(sk, s); out.set(id, (out.get(id) || 0) + c1 / c.s1.length * c2 * row[s] / 100); }
    }
  }
  return out;
}
let failed = 0, passed = 0;
export function ok(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error("FAIL: " + msg); }
}
export function done(name) {
  console.log(`${name}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
