// test-engine.mjs — the checker on made-up tables and on the real data.
//   node scripts/test-engine.mjs
import { DATA, SSEngine, makeSkills, simulate, ok, done } from "./load.mjs";
import { createRequire } from "node:module";

import { region, encode, withTop, all, any, same, materialsRegion, pieceRegion, floorOf } from "./ranks.mjs";
const A = (vm, gm) => encode(withTop(region(vm, gm))); // made from Village level vm or Hub level gm
// ---- made-up tables: every rule in isolation --------------------------
const T = {
  // A: +1 at 10 and 15, +2 at 20; -1 at -10 and -15, -2 at -20. B: one skill each way. C: only from 15.
  skills: makeSkills([[2, 4, 3, 3, 1, 1, 2], [3, 6, 6, 6, 5, 5, 5], [4, 0, 0, 0, 0, 7, 7]],
    { 1: "A+1", 2: "A+2", 3: "A-1", 4: "A-2", 5: "B+1", 6: "B-1", 7: "C+1" }),
  armor: {
    head: { 1: { n: "H", r: 1, c: 0, g: 0, s: 1, sk: [[2, 4]], res: [1, 0, 0, 0, 0], d: [5, 9], k: 0, a: A(1, 1) },
            2: { n: "Hgun", r: 1, c: 2, g: 0, s: 0, sk: [], res: [0, 0, 0, 0, 0], d: [1, 2], k: 2, a: A(0, 8) } },
    chest: { 1: { n: "C", r: 1, c: 0, g: 0, s: 2, sk: [[2, 3], [3, -2]], res: [0, 2, 0, 0, 0], d: [6, 10], k: 0, a: A(1, 1) } },
    arms: { 1: { n: "Torso arms", r: 1, c: 0, g: 0, s: 0, sk: [], t: 1, res: [0, 0, 0, 0, 0], d: [3, 4], k: 0, a: A(1, 1) } },
    waist: { 1: { n: "Torso waist", r: 1, c: 0, g: 0, s: 0, sk: [], t: 1, res: [0, 0, 0, 0, 0], d: [3, 4], k: 1, a: A(0, 7) } },
    legs: { 1: { n: "L", r: 1, c: 1, g: 2, s: 3, sk: [[2, 1], [3, -4]], res: [0, 0, 0, 0, -1], d: [2, 8], k: 0, a: A(1, 1) } },
  },
  decos: { 10: { n: "A1", s: 1, sk: [[2, 1], [3, -1]], a: A(1, 1) }, 11: { n: "A3", s: 2, sk: [[2, 3]], a: A(1, 1) }, 12: { n: "B5", s: 3, sk: [[3, 5], [4, -1]], a: A(8, 0) } },
};
const P = (id, decos) => ({ id, decos: decos || [] });
const Q = o => Object.assign({ want: [], cls: 1, gender: 2, weaponSlots: 0, village: 10, port: 11, noNegative: false, pins: {}, exclude: [], owned: null }, o);

{ // plain sum, defence, resistances
  const r = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: P(1), arms: null, waist: null, legs: null } }, T);
  ok(r.treePoints[2] === 7 && r.treePoints[3] === -2, "plain sum");
  ok(r.defense[0] === 11 && r.defense[1] === 19, "defence");
  ok(r.res.join() === "1,2,0,0,0", "resistances");
  ok(r.active.length === 0 && r.torsoCount === 0, "nothing active at 7");
}
{ // one Torso Up doubles the chest and its decorations; two triple them
  const one = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: P(1, [11]), arms: P(1), waist: null, legs: null } }, T);
  ok(one.treePoints[2] === 4 + 2 * (3 + 3), "Torso Up x2 with chest decoration");
  ok(one.treePoints[3] === -4, "Torso Up doubles negatives too");
  const two = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: P(1, [10, 10]), arms: P(1), waist: P(1), legs: null } }, T);
  ok(two.treePoints[2] === 4 + 3 * (3 + 2), "two Torso Up triple");
  ok(two.treePoints[3] === 3 * (-2 - 2), "two Torso Up triple the negatives");
  ok(two.active.some(a => a.name === "A+1") && two.active.some(a => a.name === "B-1"), "activation both ways");
}
{ // ladders: highest positive reached, deepest negative reached
  const r = SSEngine.compute({ weapon: { slots: 3, decos: [12] }, pieces: { head: P(1, [10]), chest: P(1, [11]), arms: P(1), waist: P(1), legs: P(1, [11, 10]) } }, T);
  // A: 4+1 + 3*(3+3) + 1+3+1 = 28 ; B: -1 + 3*(-2) + -4 -1 + 5 = -7
  ok(r.treePoints[2] === 28 && r.treePoints[3] === -7, "full set sum");
  ok(r.active.length === 1 && r.active[0].name === "A+2", "highest step only");
  ok(r.spare === 0 && r.problems.length === 0, "slots all used, legal");
}
{ // slot overuse and unknown ids are problems
  const r = SSEngine.compute({ weapon: { slots: 1, decos: [11] }, pieces: { head: P(1, [10, 10]), chest: P(9), arms: null, waist: null, legs: null } }, T);
  ok(r.problems.length === 3, "weapon overfull, head overfull, unknown chest");
}
{ // verify: each way a set can fail the query
  const b = { weapon: { slots: 0, decos: [] }, pieces: { head: P(1, [10]), chest: P(1, [11]), arms: P(1), waist: null, legs: P(1) } };
  const v = q => SSEngine.verify(b, Q(q), T);
  ok(v({ want: [[2, 10]] }).ok, "meets A+1");
  ok(!v({ want: [[2, 20]] }).ok, "does not meet A+2");
  // B is -1 + 2*(-2) + -4 = -9: one short of B-1, so no negative skill yet.
  ok(v({ want: [[2, 10]], noNegative: true }).ok, "B at -9 is not a negative skill");
  const b10 = { weapon: { slots: 0, decos: [] }, pieces: { head: P(1, [10]), chest: P(1, [11]), arms: P(1), waist: null, legs: P(1, [10]) } };
  ok(SSEngine.compute(b10, T).treePoints[3] === -10, "one more jewel puts B on -10");
  ok(!SSEngine.verify(b10, Q({ want: [[2, 10]], noNegative: true }), T).ok, "B-1 is active at -10");
  ok(!v({ want: [[2, 10]], cls: 2 }).ok, "legs are Blademaster");
  ok(!v({ want: [[2, 10]], gender: 1 }).ok, "legs are Female");
  ok(!v({ want: [[2, 10]], exclude: ["head-1"] }).ok, "excluded head");
  ok(v({ want: [[2, 10]], exclude: ["head-1"], pins: { head: 1 } }).ok, "a pin outranks an exclusion");
  ok(!v({ want: [[2, 10]], pins: { head: 2 } }).ok, "pinned head is another piece");
  ok(!v({ want: [[2, 10]], owned: { armor: { head: [1], chest: [1], arms: [1], legs: [] }, decos: { 10: 1, 11: 1 } } }).ok, "legs not owned");
  ok(!v({ want: [[2, 10]], owned: { armor: { head: [1], chest: [1], arms: [1], legs: [1] }, decos: { 10: 1 } } }).ok, "jewel not owned");
  ok(v({ want: [[2, 10]], owned: { armor: { head: [1], chest: [1], arms: [1], legs: [1] }, decos: { 10: 1, 11: 1 } } }).ok, "all owned");
  const w = { weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: null, arms: null, waist: P(1), legs: null } };
  // The waist is made from Hub level 7: no Village level unlocks it.
  ok(!SSEngine.verify(w, Q({ village: 0, port: 6 }), T).ok && SSEngine.verify(w, Q({ village: 0, port: 7 }), T).ok, "port star limit");
  ok(!SSEngine.verify(w, Q({ village: 9, port: 6 }), T).ok, "village level does not unlock a port-only piece");
  const h = { weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: null, arms: null, waist: null, legs: null } };
  ok(SSEngine.verify(h, Q({ village: 1, port: 0 }), T).ok && SSEngine.verify(h, Q({ village: 0, port: 1 }), T).ok, "a 1-star piece on either track");
  ok(!SSEngine.verify(h, Q({ village: 0, port: 0 }), T).ok, "nothing with no quest level at all");
  const j = { weapon: { slots: 3, decos: [12] }, pieces: { head: null, chest: null, arms: null, waist: null, legs: null } };
  ok(!SSEngine.verify(j, Q({ weaponSlots: 3, village: 7, port: 8 }), T).ok && SSEngine.verify(j, Q({ weaponSlots: 3, village: 8, port: 0 }), T).ok, "village star limit on a decoration");
  const u = { weapon: { slots: 0, decos: [] }, pieces: { head: P(2), chest: null, arms: null, waist: null, legs: null } };
  ok(SSEngine.verify(u, Q({ cls: 2 }), T).ok && !SSEngine.verify(u, Q({ cls: 2, port: 7 }), T).ok, "rank limit on a G piece");
}
{ // armor with no recipe (x: 1): left out only when the query says so; a pin is the hunter's choice
  const Tx = Object.assign({}, T, { armor: Object.assign({}, T.armor, { head: { 1: Object.assign({}, T.armor.head[1], { x: 1 }) } }) });
  const b = { weapon: { slots: 0, decos: [] }, pieces: { head: P(1), chest: P(1), arms: null, waist: null, legs: null } };
  const v = (q, data) => SSEngine.verify(b, Q(q), data || Tx);
  ok(v({}).ok && v({ uncraftable: true }).ok, "uncraftable armor passes when the option is on or not given");
  const off = v({ uncraftable: false });
  ok(!off.ok && off.fails.length === 1 && /cannot be made at the smithy/.test(off.fails[0]), "uncraftable armor fails with the option off");
  ok(v({ uncraftable: false, pins: { head: 1 } }).ok, "a pinned uncraftable piece passes with the option off");
  ok(!v({ uncraftable: false, pins: { chest: 1 } }).ok, "a pin on another part does not exempt it");
  ok(v({ uncraftable: false }, T).ok, "the option off does not touch armor that has a recipe");
}
{ // uncertain armor: the floor of the name (ranks.mjs)
  const known = new Map([["ore", region(2, 1)], ["hide", region(7, 5)], ["gem", region(0, 9)]]);
  const made = (name, mats) => pieceRegion(name, materialsRegion(known, mats), mats.length > 0);
  const open = (r, v, p) => p >= withTop(r)[v];
  const LOW = any(region(1, 0), region(0, 1)), HIGH = any(region(6, 0), region(0, 4)), G = any(region(10, 0), region(0, 8));
  ok(same(floorOf("Helm"), LOW) && same(floorOf("Helm S"), HIGH) && same(floorOf("Helm R"), HIGH) && same(floorOf("Helm X"), G) && same(floorOf("Helm XR"), G) && same(floorOf("Helm Z"), G), "the floors: base Low, S / R High, X / XR / Z G");
  ok(same(floorOf("Helm U"), LOW) && same(floorOf("Helm GX"), LOW) && same(floorOf("Helm EX"), LOW) && same(floorOf("HelmS"), LOW) && same(floorOf("S Helm"), LOW) && same(floorOf("Helm s"), LOW), "no other suffix, and no prefix, is read");
  // every material without a source
  let m = made("Helm S", ["coin"]);
  ok(m.uncertain && !open(m.a, 5, 3) && open(m.a, 6, 0) && open(m.a, 0, 4), "an uncertain S piece: Village 6 or Hub 4");
  m = made("Helm R", ["coin", "ticket"]);
  ok(m.uncertain && !open(m.a, 5, 3) && open(m.a, 6, 0) && open(m.a, 0, 4), "an uncertain R piece: Village 6 or Hub 4");
  for (const name of ["Helm X", "Helm XR", "Helm Z"]) {
    m = made(name, ["coin"]);
    ok(m.uncertain && !open(m.a, 9, 7) && open(m.a, 10, 0) && open(m.a, 0, 8), `an uncertain ${name.slice(5)} piece: Village 10 or G1`);
  }
  m = made("Helm", ["coin"]);
  ok(m.uncertain && !open(m.a, 0, 0) && open(m.a, 1, 0) && open(m.a, 0, 1), "an uncertain base piece: out only with both tracks at None");
  ok(same(made("Helm GX", ["coin"]).a, LOW) && same(made("Helm U", ["coin"]).a, LOW), "an uncertain GX or U piece gets the base floor, no more");
  // some materials sourced: both the materials and the floor must be met
  m = made("Helm S", ["ore", "coin"]);
  ok(same(m.plain, region(2, 1)) && same(m.a, HIGH), "an uncertain S piece of early materials: the floor decides");
  m = made("Helm S", ["hide", "coin"]);
  ok(same(m.a, region(7, 5)) && !open(m.a, 6, 4) && open(m.a, 7, 0), "an uncertain S piece of later materials keeps their level");
  m = made("Helm X", ["hide", "gem", "coin"]);
  ok(same(m.a, all(all(region(7, 5), region(0, 9)), G)) && !open(m.a, 10, 8) && open(m.a, 0, 9), "an uncertain X piece: the materials and the floor together");
  // every material sourced: the name is not read
  m = made("Helm X", ["ore"]);
  ok(!m.uncertain && same(m.a, region(2, 1)) && open(m.a, 2, 0), "a fully sourced X piece keeps its materials' level");
  m = made("Helm S", ["ore", "hide"]);
  ok(!m.uncertain && same(m.a, all(region(2, 1), region(7, 5))), "a fully sourced S piece keeps its materials' level");
  // no recipe: no level at all
  m = made("Helm X", []);
  ok(!m.uncertain && open(m.a, 0, 0), "a piece with no recipe has no floor");
}

{ // the ladder's steps and the first total that gives each skill
  const one = pts => SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: { id: 1, decos: [] }, chest: null, arms: null, waist: null, legs: null } },
    Object.assign({}, T, { armor: Object.assign({}, T.armor, { head: { 1: { n: "x", r: 1, c: 0, g: 0, s: 0, sk: [[2, pts], [4, pts]], res: [0, 0, 0, 0, 0], d: [1, 1], k: 0 } } }) })).active;
  const names = pts => one(pts).map(a => `${a.name}@${a.threshold}`).join(",");
  ok(names(9) === "" && names(-9) === "", "nothing inside -9..9");
  ok(names(10) === "A+1@10", "A+1 at 10; C has no skill at 10");
  ok(names(15) === "C+1@15,A+1@10" || names(15) === "A+1@10,C+1@15", "15: still A+1 (first given at 10), and C+1");
  ok(names(20).includes("A+2@20") && names(20).includes("C+1@15"), "20: A+2, and C+1 still first given at 15");
  ok(names(-10) === "A-1@-10" && names(-15) === "A-1@-10" && names(-20) === "A-2@-20", "negative steps");
}
{ // the limit on active skills: highest total first, ties to the lower skill id; a step with no skill takes no place
  const rows = [], names = {};
  for (let t = 2; t <= 9; t++) { rows.push([t, 0, 0, t === 3 ? 0 : 100 + t, t, t, t]); names[t] = "S" + t; names[100 + t] = "N" + t; }
  const sk = makeSkills(rows, names);
  const piece = () => ({ weapon: { slots: 0, decos: [] }, pieces: { head: { id: 1, decos: [] }, chest: null, arms: null, waist: null, legs: null } });
  const table = pairs => ({ skills: sk, decos: {}, armor: { head: { 1: { n: "x", r: 1, c: 0, g: 0, s: 0, sk: pairs, res: [0, 0, 0, 0, 0], d: [1, 1], k: 0, a: A(1, 1) } }, chest: {}, arms: {}, waist: {}, legs: {} } });
  const run = pairs => SSEngine.compute(piece(), table(pairs));
  const seven = run([2, 3, 4, 5, 6, 7, 8].map(t => [t, 10]));
  ok(seven.active.length === 6 && !seven.active.some(a => a.tree === 8), "seven trees at 10: the one with the highest skill id is lost");
  ok(seven.lost.length === 1 && seven.lost[0].name === "S8" && seven.entries === 7, "the lost skill is reported");
  const high = run([[2, 10], [3, 10], [4, 10], [5, 10], [6, 10], [7, 10], [8, 12]]);
  ok(high.lost.length === 1 && high.lost[0].name === "S7" && high.active.some(a => a.name === "S8"), "a higher total comes first");
  const neg = run([[2, -10], [4, 10], [5, 10], [6, 10], [7, 10], [8, 10], [9, 10]]);
  ok(!neg.active.some(a => a.name === "N2") && neg.lost.length === 1 && neg.lost[0].name === "N2", "a negative skill comes after every positive one, so it is the one lost");
  const phantom = run([[3, -10], [4, 10], [5, 10], [6, 10], [7, 10], [8, 10], [9, 10]]);
  ok(phantom.active.length === 6 && phantom.lost.length === 0 && phantom.entries === 6, "a tree at -10 with no skill there takes no place");
  const v = SSEngine.verify(piece(), { want: [[9, 10]], cls: 1, gender: 1, weaponSlots: 0, village: 10, port: 11, noNegative: false, pins: {}, exclude: [], owned: null },
    table([[2, 11], [4, 11], [5, 11], [6, 11], [7, 11], [8, 11], [9, 10]]));
  ok(v.ok && v.limited.length === 1 && v.limited[0] === 9, "verify passes a wanted skill past the limit and names it");
}
{ // Secret Arts (+2 to every tree on the set) and Talisman Boost (the talisman twice), and their order
  // trees: 2 A, 3 B, 7 Secret Arts, 8 Talisman Boost, 9 a Soul tree
  const sk = makeSkills([[2, 4, 3, 3, 1, 1, 2], [3, 6, 6, 6, 5, 5, 5], [7, 0, 0, 0, 8, 8, 8], [8, 0, 0, 0, 9, 9, 9], [9, 0, 0, 0, 10, 10, 10]],
    { 1: "A+1", 2: "A+2", 3: "A-1", 4: "A-2", 5: "B+1", 6: "B-1", 8: "Skill +2", 9: "Double Talisman", 10: "Soul" });
  sk.SECRET = 7; sk.BOOST = 8; sk.soul = { 9: 1 };
  const pc = (sk2, s) => ({ n: "x", r: 1, c: 0, g: 0, s: s || 0, sk: sk2, res: [0, 0, 0, 0, 0], d: [1, 1], a: A(1, 1) });
  const run = (head, chest, tal, opt) => {
    const D = { skills: sk, decos: { 10: { n: "A1", s: 1, sk: [[2, 1], [3, -1]], a: A(1, 1) }, 11: { n: "Soul0", s: 1, sk: [[9, 0]], a: A(1, 1) } },
      armor: { head: { 1: pc(head, 1) }, chest: { 1: pc(chest, 1) }, arms: { 1: pc([], 0), 2: Object.assign(pc([], 0), { t: 1 }) }, waist: {}, legs: {}, talisman: { 1: pc(tal, 2) } } };
    const o = opt || {};
    return SSEngine.compute({ weapon: { slots: 1, decos: o.weapon || [] }, pieces: { head: P(1, o.head), chest: P(1), arms: o.torso ? P(2) : null, waist: null, legs: null, talisman: tal ? P(1, o.tal) : null } }, D);
  };
  let r = run([[7, 10], [2, 8]], [[3, -10]], [[2, 3]]);
  ok(r.plusTwo && !r.talismanTwice && r.treePoints[2] === 13 && r.treePoints[3] === -8, "Secret Arts: +2 on every tree, a tree at -10 rises to -8");
  ok(r.active.some(a => a.name === "A+1") && !r.active.some(a => a.negative), "and the negative skill goes away");
  r = run([[8, 10], [2, 2]], [], [[2, 4], [3, -5]], { tal: [10, 10] });
  ok(r.talismanTwice && !r.plusTwo && r.treePoints[2] === 2 + 2 * (4 + 2) && r.treePoints[3] === 2 * (-5 - 2), "Talisman Boost: the talisman and the decorations in it count twice, minus points too");
  r = run([[8, 10], [2, 2]], [], [[2, 4]], { weapon: [10] });
  ok(r.treePoints[2] === 2 + 8 + 1, "a decoration in the weapon is not doubled");
  r = run([[7, 10], [8, 8]], [], [[2, 4]]);
  ok(r.plusTwo && r.talismanTwice && r.treePoints[8] === 10 && r.treePoints[2] === 4 + 2 + 4, "Secret Arts brings Talisman Boost from 8 to 10; the 2 points are not doubled");
  r = run([[7, 8], [8, 10]], [], [[2, 4]]);
  ok(!r.plusTwo && r.talismanTwice && r.treePoints[7] === 8, "Talisman Boost does not bring Secret Arts up (no talisman carries it)");
  r = run([[7, 10], [8, 7]], [], [[2, 4]]);
  ok(r.plusTwo && !r.talismanTwice && r.treePoints[8] === 9 && r.treePoints[2] === 6, "Talisman Boost at 7 stays off");
  r = run([[7, 5]], [[7, 3], [8, 5]], [[2, 4]], { torso: true });
  ok(r.plusTwo && r.talismanTwice && r.treePoints[7] === 5 + 6 + 2, "Torso Up counts toward both: 5 + 2 x 3 = 11 Secret Arts, 2 x 5 = 10 Talisman Boost");
  r = run([[7, 10]], [], null, { head: [11] });
  ok(r.plusTwo && (r.treePoints[9] || 0) === 0, "a Soul tree on the set with 0 points gets no 2");
  r = run([[7, 10], [9, 8]], [], null);
  ok(r.treePoints[9] === 10 && r.active.some(a => a.name === "Soul"), "a Soul tree with points does");
  r = run([[7, 10]], [], null);
  ok(r.treePoints[2] === undefined && r.treePoints[3] === undefined, "a tree not on the set gets nothing");
}

// ---- real data: shape and a set totalled by hand ------------------------
const tree = name => Number(Object.keys(DATA.skills.trees).find(t => DATA.skills.trees[t] === name));
{
  let n = 0;
  for (const s of SSEngine.SLOTS) if (s !== "talisman") n += Object.keys(DATA.armor[s]).length;
  ok(n === 5677, `5677 armor pieces (${n})`);
  ok(Object.keys(DATA.decos).length === 242, "242 decorations");
  {
    // x marks armor with no recipe: those pieces and no others have no materials.
    createRequire(import.meta.url)("../docs/data/materials.js");
    const mats = globalThis.SS_MATERIALS;
    let marked = 0, wrong = 0, open = 0;
    for (const s of SSEngine.SLOTS) if (s !== "talisman") for (const [id, a] of Object.entries(DATA.armor[s])) {
      if (a.x) marked++;
      if (!!a.x !== !mats[s][id]) wrong++;
      if (!a.x && parseInt(a.a[0], 13) === 0) open++;
    }
    ok(marked > 0 && wrong === 0, `the pieces marked uncraftable are those with no materials (${marked} marked, ${wrong} wrong)`);
    ok(open === 0, `no piece with a recipe is open with both tracks at None (${open})`);
  }
  ok(Object.keys(DATA.skills.steps).length === 204 && Object.keys(DATA.skills.names).length === 326, "204 ladder rows, 326 activated skills");
  ok(DATA.skills.STEP_AT.join() === "-20,-15,-10,10,15,20" && DATA.skills.MAX_ACTIVE === 20, "the game's steps and its 20 active skills");
  ok(DATA.skills.TORSO === 203 && DATA.skills.trees[203] === "Torso Up" && !DATA.skills.steps[203], "Torso Up is tree 203, with no ladder");
  ok(DATA.skills.trees[DATA.skills.SECRET] === "Secret Arts" && DATA.skills.trees[DATA.skills.BOOST] === "Talisman Boost", "Secret Arts and Talisman Boost");
  const byName = (slot, name, cls) => Number(Object.keys(DATA.armor[slot]).find(id => DATA.armor[slot][id].n === name && (cls == null || DATA.armor[slot][id].c === cls)));
  const lad = name => DATA.skills.active[tree(name)].map(l => `${l[0]} ${l[1]}`).join("; ");
  ok(lad("Fire Res") === "15 Fire Res +20; 10 Fire Res +15; -10 Fire Res -20", "Fire Res ladder: " + lad("Fire Res"));
  ok(lad("Guard") === "15 Guard +2; 10 Guard +1; -10 Guard -1", "Guard ladder: " + lad("Guard"));
  ok(lad("Handicraft") === "15 Sharpness +2; 10 Sharpness +1", "Handicraft ladder");
  ok(lad("Attack") === "20 Attack Up (L); 15 Attack Up (M); 10 Attack Up (S); -10 Attack Down (S); -15 Attack Down (M); -20 Attack Down (L)", "Attack ladder");
  ok(lad("Secret Arts") === "10 Skill +2" && lad("Talisman Boost") === "10 Double Talisman", "the two Neset ladders");
  // A total past a tree's last step keeps that step's skill.
  const at = (name, pts) => SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: { id: 1, decos: [] }, chest: null, arms: null, waist: null, legs: null } },
    Object.assign({}, DATA, { armor: Object.assign({}, DATA.armor, { head: { 1: { n: "x", r: 1, c: 0, g: 0, s: 0, sk: [[tree(name), pts]], res: [0, 0, 0, 0, 0], d: [1, 1] } } }) })).active.map(a => `${a.name}@${a.threshold}`).join();
  ok(at("Handicraft", 30) === "Sharpness +2@15" && at("Attack", 19) === "Attack Up (M)@15" && at("Attack", 31) === "Attack Up (L)@20", "totals past the last step");
  // Rathalos Mail (Blademaster): Tenderizer 3, one slot; Fire 4, Thunder -2, Dragon -4.
  const mail = DATA.armor.chest[byName("chest", "Rathalos Mail", 1)];
  ok(mail && mail.s === 1 && JSON.stringify(mail.sk) === JSON.stringify([[tree("Tenderizer"), 3]]) && mail.res.join() === "4,0,-2,0,-4", "Rathalos Mail record");
  // Skull Visage carries Torso Up and nothing else.
  const skull = DATA.armor.head[byName("head", "Skull Visage")];
  ok(skull && skull.t === 1 && skull.sk.length === 0, "Skull Visage is a Torso Up piece");
  const r = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: { head: P(byName("head", "Skull Visage")), chest: P(byName("chest", "Rathalos Mail", 1)), arms: null, waist: null, legs: null } }, DATA);
  ok(r.treePoints[tree("Tenderizer")] === 6, "Torso Up doubles Rathalos Mail");
  // The whole Neset set (Blademaster): Secret Arts 2+1+2+3+2 = 10, Talisman
  // Boost 1+3+2+2 = 8. Secret Arts is active, its 2 points bring Talisman
  // Boost to 10, and a talisman's Attack +4 counts 4 + 2 + 4 = 10.
  {
    const ns = {};
    for (const [slot, name] of [["head", "Neset Helm"], ["chest", "Neset Mail"], ["arms", "Neset Gloves"], ["waist", "Neset Coat"], ["legs", "Neset Boots"]]) ns[slot] = P(byName(slot, name));
    const bare = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: Object.assign({}, ns, { talisman: null }) }, DATA);
    ok(bare.plusTwo && bare.talismanTwice && bare.treePoints[DATA.skills.SECRET] === 12 && bare.treePoints[DATA.skills.BOOST] === 10, "Neset: Skill +2, and through it Double Talisman");
    ok(bare.active.map(a => a.name).sort().join() === "Double Talisman,Skill +2", "Neset: its two skills");
    const withAtk = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: Object.assign({}, ns, { talisman: P(DATA.talismans.pack([[tree("Attack"), 4]], 0)) }) }, DATA);
    ok(withAtk.treePoints[tree("Attack")] === 10 && withAtk.active.some(a => a.name === "Attack Up (S)"), "Neset: a talisman's Attack +4 gives Attack Up (S)");
    const four = SSEngine.compute({ weapon: { slots: 0, decos: [] }, pieces: Object.assign({}, ns, { legs: null, talisman: null }) }, DATA);
    ok(!four.plusTwo && !four.talismanTwice, "four Neset pieces: neither skill");
  }
  // A talisman totalled with armor, and the rule on which talismans pass.
  const TAL = DATA.talismans;
  const one = TAL.pack([[tree("Attack"), 4]], 0);
  const rec = DATA.armor.talisman[one];
  ok(rec && rec.n === "Talisman: Attack +4" && rec.s === 0 && rec.ch.includes("Mystery Charm"), "Attack +4 with no slots: a Mystery Charm can give it");
  const b = { weapon: { slots: 0, decos: [] }, pieces: { head: P(byName("head", "Skull Visage")), chest: P(byName("chest", "Rathalos Mail", 1)), arms: null, waist: null, legs: null, talisman: P(one) } };
  ok(SSEngine.compute(b, DATA).treePoints[tree("Attack")] === 4 && SSEngine.compute(b, DATA).treePoints[tree("Tenderizer")] === 6, "the talisman's points are not doubled by Torso Up");
  const Q4 = o => Object.assign({ want: [], cls: 1, gender: 1, weaponSlots: 0, village: 10, port: 11, noNegative: false, pins: {}, exclude: [], owned: null }, o);
  ok(SSEngine.verify(b, Q4({ talismans: "two" }), DATA).ok, "a talisman a charm can give passes");
  ok(!SSEngine.verify(b, Q4({ talismans: "none" }), DATA).ok, "and fails when no talisman was asked for");
  // Handicraft comes only as a second skill, so never alone.
  const never = TAL.pack([[tree("Handicraft"), 5]], 3);
  ok(DATA.armor.talisman[never] && DATA.armor.talisman[never].ch.length === 0, "Handicraft +5 alone: no charm gives it");
  // The worked example of the ROM notes: Tenderizer +6 / Expert +10 / 3 slots,
  // from an Enduring Charm only, 1 in 68,564,706 appraisals.
  const worked = TAL.chances([[tree("Tenderizer"), 6], [tree("Expert"), 10]], 3);
  ok(worked[0] === 0 && worked[1] === 0 && worked[2] === 0 && Math.round(1 / worked[3]) === 68564706, "Tenderizer +6, Expert +10, 3 slots: 1 in 68,564,706 Enduring Charms");
  const b2 = { weapon: { slots: 0, decos: [] }, pieces: { head: null, chest: null, arms: null, waist: null, legs: null, talisman: P(never) } };
  ok(!SSEngine.verify(b2, Q4({ talismans: "two" }), DATA).ok, "a talisman no charm gives fails");
  ok(SSEngine.verify(b2, Q4({ talismans: "none", pins: { talisman: never } }), DATA).ok, "a pinned talisman is the hunter's own: it passes as it is");
  // The five choices: none, slots only, one skill, two skills, the hunter's own.
  const two = TAL.pack([[tree("Tenderizer"), 6], [tree("Expert"), 10]], 3), any2 = TAL.pack([], 2);
  const withTal = id => ({ weapon: { slots: 0, decos: [] }, pieces: { head: null, chest: null, arms: null, waist: null, legs: null, talisman: P(id) } });
  const passes = (id, o) => SSEngine.verify(withTal(id), Q4(o), DATA).ok;
  ok(DATA.armor.talisman[any2].n === "Any Talisman" && DATA.armor.talisman[any2].ch.length > 0 && DATA.armor.talisman[TAL.pack([], 0)].ch.length === 0, "the stand-in for any talisman with 2 slots");
  ok(passes(any2, { talismans: "slots" }) && passes(any2, { talismans: "one" }) && passes(any2, { talismans: "two" }) && !passes(any2, { talismans: "none" }), "the stand-in passes wherever talismans are asked for");
  ok(!passes(one, { talismans: "slots" }) && passes(one, { talismans: "one" }) && passes(one, { talismans: "two" }), "a one-skill talisman: not with slots only");
  ok(DATA.armor.talisman[two].ch.length > 0 && !passes(two, { talismans: "slots" }) && !passes(two, { talismans: "one" }) && passes(two, { talismans: "two" }), "a two-skill talisman: only with two skills");
  ok(passes(never, { talismans: "user", mine: [never] }) && !passes(one, { talismans: "user", mine: [never] }) && !passes(any2, { talismans: "user", mine: [never] }), "the hunter's own: those and no other");
  ok(DATA.armor.talisman[TAL.pack([[203, 3]], 0)] === undefined && DATA.armor.talisman[TAL.pack([[204, 3]], 0)] === undefined && DATA.armor.talisman[TAL.pack([[tree("Attack"), 0]], 0)] === undefined && DATA.armor.talisman.nothing === undefined, "ids that are not a talisman have no record");
  ok(Object.keys(DATA.armor.talisman).length === 0, "talismans are not listed up front");
  // Talisman levels: a talisman is searched once a charm that can turn into it can be got.
  const CH = globalThis.SS_TALISMAN_RULES.charms;
  ok(CH.map(c => c.n).join() === "Mystery Charm,Shining Charm,Timeworn Charm,Enduring Charm" && CH.map(c => c.a).join() === "11100000000,11111000000,44444400000,88888888880" && TAL.levels.join() === CH.map(c => c.a).join(),
    "charm levels: Mystery Village 3 / Hub 1, Shining Village 5 / Hub 1, Timeworn Village 6 / Hub 4, Enduring Village 10 / G1");
  const T = id => DATA.armor.talisman[id];
  const sample = [one, two, never, any2, TAL.pack([], 1), TAL.pack([], 3), TAL.pack([[tree("Handicraft"), 4], [tree("Attack"), 10]], 0)];
  ok(sample.every(id => { const a = T(id); return a.cw.length === 4 && a.ca === TAL.levels && Math.max(0, ...a.cw) === a.w && a.ch.join() === CH.filter((c, k) => a.cw[k] > 0).map(c => c.n).join(); }), "every talisman: its chance per charm, and the charms' levels");
  ok(T(never).a === "ccccccccccc", "a talisman no charm gives: at no quest level");
  // Which charms give a talisman, by the chances() path.
  const onlyFrom = (sk, slots, k) => { const c = TAL.chances(sk, slots); return c.every((w, i) => (i === k) === (w > 0)); };
  ok(onlyFrom([[tree("Tenderizer"), 6], [tree("Expert"), 10]], 3, 3) && T(two).a === CH[3].a, "an Enduring Charm talisman has that charm's level");
  ok(!passes(two, { talismans: "two", village: 9, port: 7 }) && passes(two, { talismans: "two", village: 10, port: 0 }) && passes(two, { talismans: "two", village: 0, port: 8 }), "an Enduring Charm talisman: Village 10 stars or G1");
  // One only a Timeworn Charm gives, looked for among its first-skill rows.
  let time = null;
  for (const [t, , max] of CH[2].s1) { const sk = [[t, max]]; for (let s = 0; s < 4 && time == null; s++) if (onlyFrom(sk, s, 2)) time = TAL.pack(sk, s); }
  ok(time != null && T(time).a === CH[2].a, "a talisman only a Timeworn Charm gives has that charm's level");
  ok(!passes(time, { talismans: "two", village: 5, port: 3 }) && passes(time, { talismans: "two", village: 6, port: 0 }) && passes(time, { talismans: "two", village: 0, port: 4 }), "a Timeworn Charm talisman: Village 6 stars or Hub 4 stars");
  ok(T(one).a === CH[0].a && !passes(one, { talismans: "one", village: 2, port: 0 }) && passes(one, { talismans: "one", village: 3, port: 0 }) && passes(one, { talismans: "one", village: 0, port: 1 }), "a Mystery Charm talisman: Village 3 stars or Hub 1 star");
  ok(passes(two, { village: 1, port: 0, talismans: "user", mine: [two] }) && SSEngine.verify(withTal(two), Q4({ village: 1, port: 0, talismans: "none", pins: { talisman: two } }), DATA).ok, "the hunter's own talisman, entered or pinned, is theirs at any level");
  // The stand-ins follow the first charm that gives a talisman with that many slots.
  const firstWith = s => { let a = "ccccccccccc"; CH.forEach((c, k) => { let n = 0; TAL.each(k, (sk, row, pr) => { n += pr * c.slots[row][s]; }); if (n > 0) a = Array.from(a, (x, i) => (parseInt(x, 13) <= parseInt(c.a[i], 13) ? x : c.a[i])).join(""); }); return a; };
  ok([1, 2, 3].every(s => T(TAL.pack([], s)).a === firstWith(s)), "the stand-ins: the level of the first charm that gives that many slots");
  ok(!passes(any2, { talismans: "slots", village: 0, port: 0 }), "no stand-in with no quest level");
  // groups(): only the charms that are open give talismans, and only their chances count.
  {
    const trees = [tree("Tenderizer"), tree("Expert")];
    const key = grp => grp.v.join(",") + "|" + grp.slots + "|" + grp.members[0];
    const all = TAL.groups(trees, null, 30, "two"), allOpen = TAL.groups(trees, null, 30, "two", [true, true, true, true]);
    ok(all.length === allOpen.length && all.every((grp, i) => key(grp) === key(allOpen[i]) && grp.w === allOpen[i].w), "groups(): no levels given is every charm");
    ok(TAL.groups(trees, null, 30, "two", [false, false, false, false]).length === 0, "groups(): no charm, no talisman");
    for (const open of [[true, false, false, false], [true, true, false, false], [true, true, true, false], [false, false, false, true]]) {
      const got = TAL.groups(trees, null, 30, "two", open);
      let bad = 0, badW = 0;
      for (const grp of got) {
        for (const id of grp.members) if (!T(id).cw.some((w, k) => w > 0 && open[k])) bad++;
        const m = grp.members[0], u = TAL.unpack(m);
        // a one-member kind with no other skill: its chance is that talisman's, from the open charms
        if (u.sk.length && grp.members.length === 1 && u.sk.every(x => trees.includes(x[0])) && Math.abs(grp.w - Math.max(0, ...T(m).cw.filter((w, k) => open[k]))) > 1e-12) badW++;
        if (!u.sk.length && Math.abs(grp.w - Math.max(0, ...T(m).cw.filter((w, k) => open[k]))) > 1e-12) badW++;
      }
      ok(got.length > 0 && bad === 0, `groups(open ${open.map(Number).join("")}): ${bad} members no open charm gives`);
      ok(badW === 0, `groups(open ${open.map(Number).join("")}): ${badW} chances that count a closed charm`);
    }
    ok(!TAL.groups(trees, null, 30, "two", [true, true, true, false]).some(grp => grp.members.includes(two)) && TAL.groups(trees, null, 30, "two", [false, false, false, true]).some(grp => grp.members.includes(two)), "groups(): the Enduring Charm talisman only with that charm open");
  }
}

// ---- talismans: talismans.js held to a plain simulation of the generator ----
{
  const TAL = DATA.talismans, RULES = globalThis.SS_TALISMAN_RULES;
  const K = RULES.charms.length;
  const wantSets = [[tree("Handicraft"), tree("Attack")], [tree("Hearing")], [tree("Expert"), tree("Tenderizer"), tree("Sharpness")]];
  const kinds = wantSets.map(() => new Map()); // "v|slots" -> chance per charm
  const members = new Set();
  let seed = 12345;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let compared = 0, wrong = 0, outside = 0, wrongOut = 0, total = 0;
  RULES.charms.forEach((c, k) => {
    const sim = simulate(c, TAL.pack);
    total += sim.size;
    const ids = [...sim.keys()];
    // what the simulation gives, chances() must give with the same chance
    for (let i = 0; i < 3000; i++) {
      const id = ids[rnd(ids.length)], t = TAL.unpack(id);
      compared++;
      if (Math.abs(TAL.chances(t.sk, t.slots)[k] - sim.get(id)) > 1e-12) wrong++;
    }
    // and talismans made up from the charm's own trees: a chance exactly when the simulation has them
    for (let i = 0; i < 3000; i++) {
      const r1 = c.s1[rnd(c.s1.length)], sk = [[r1[0], r1[1] - 1 + rnd(r1[2] - r1[1] + 3)]];
      if (c.s2.length && rnd(3)) { const r2 = c.s2[rnd(c.s2.length)]; if (r2[0] !== r1[0]) sk.push([r2[0], r2[1] - 1 + rnd(r2[2] - r2[1] + 3)]); }
      if (sk.some(x => x[1] === 0)) continue;
      const slots = rnd(4), id = TAL.pack(sk, slots);
      outside++;
      const got = TAL.chances(sk, slots)[k];
      if (sim.has(id) ? Math.abs(got - sim.get(id)) > 1e-12 : got !== 0) wrongOut++;
    }
    for (const [id, w] of sim) {
      const t = TAL.unpack(id);
      wantSets.forEach((trees, j) => {
        const v = trees.map(x => { let n = 0; for (const [tt, p] of t.sk) if (tt === x) n += p; return n; });
        const key = v.join(",") + "|" + t.slots;
        let e = kinds[j].get(key);
        if (!e) kinds[j].set(key, e = new Array(K).fill(0));
        e[k] += w;
      });
      members.add(id);
    }
  });
  ok(wrong === 0, `chances(): ${wrong} of ${compared} sampled talismans differ from the simulation`);
  ok(wrongOut === 0, `chances(): ${wrongOut} of ${outside} made-up talismans differ from the simulation`);
  wantSets.forEach((trees, j) => {
    // The stand-ins ("any talisman with 1, 2, 3 slots") come first in every
    // mode; "slots" has nothing else, "one" only one-skill talismans besides.
    const all = TAL.groups(trees, null, 30);
    const isStand = grp => grp.members.length === 1 && TAL.unpack(grp.members[0]).sk.length === 0;
    const stands = all.filter(isStand), groups = all.filter(grp => !isStand(grp));
    ok(stands.length === 3 && stands.every(grp => grp.slots > 0 && grp.v.every(x => x === 0)), "groups(): three stand-ins");
    const slotsOnly = TAL.groups(trees, null, 30, "slots");
    ok(slotsOnly.length === 3 && slotsOnly.every(isStand), "groups(slots): the stand-ins only");
    const ones = TAL.groups(trees, null, 30, "one").filter(grp => !isStand(grp));
    ok(ones.length > 0 && ones.every(grp => grp.members.every(id => TAL.unpack(id).sk.length === 1 && DATA.armor.talisman[id].ch.length)), "groups(one): one-skill talismans only");
    // every one-skill talisman that touches a wanted tree is there
    const oneIds = new Set(ones.flatMap(grp => grp.members));
    let missing = 0;
    for (const id of members) { const t = TAL.unpack(id); if (t.sk.length === 1 && trees.includes(t.sk[0][0]) && !oneIds.has(id)) missing++; }
    ok(missing === 0, `groups(one): ${missing} one-skill talismans on a wanted tree are missing`);
    const seen = new Set();
    let badW = 0, badMember = 0;
    for (const grp of groups) {
      const key = grp.v.join(",") + "|" + grp.slots;
      seen.add(key);
      const e = kinds[j].get(key);
      if (!e || Math.abs(Math.max(...e) - grp.w) > 1e-9) badW++;
      for (const id of grp.members) {
        const a = DATA.armor.talisman[id];
        const v = trees.map(x => { let n = 0; for (const [tt, p] of a.sk) if (tt === x) n += p; return n; });
        if (!members.has(id) || !a.ch.length || a.s !== grp.slots || v.join() !== grp.v.join()) badMember++;
      }
    }
    ok(badW === 0, `groups(${trees.map(t => DATA.skills.trees[t])}): ${badW} groups with a chance the simulation does not give`);
    ok(badMember === 0, `groups(): ${badMember} members that are not of their group`);
    ok(seen.size === groups.length && [...kinds[j].keys()].every(key => seen.has(key)), `groups(): ${groups.length} groups, the simulation has ${kinds[j].size} kinds`);
  });
  console.log(`  talismans: ${total} talisman-and-charm pairs simulated, ${members.size} different talismans`);
}
done("test-engine");
