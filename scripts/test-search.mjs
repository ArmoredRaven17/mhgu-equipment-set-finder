// test-search.mjs — the solver held to a brute force, then run on the real data.
//   node scripts/test-search.mjs [cases] [part: 1 or 2]
//
// PART 1  Random small tables. A brute force that shares nothing with
//   search.js lists every set of five pieces for which SOME decoration
//   (and one talisman of those the made-up charm rules give) for which SOME
//   decoration placement meets the query (the checker holds a talisman to
//   the quest levels of the charms that give it). The solver must list exactly the same sets:
//   one too many is a wrong set, one too few is a missed set. Some pieces
//   are marked uncraftable (x) and some queries leave those out; the brute
//   force knows that only through the checker.
// PART 2  Real data. A fixed list of requests; every result is re-checked by
//   the checker, and nothing may be dropped by the guard.
import { DATA, SSEngine, SSSearch, SSGuard, SSTalisman, makeSkills, simulate, ok, done } from "./load.mjs";

const SLOTS = SSEngine.SLOTS;
// ---- a small seeded generator -------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int, pick: list => list[int(0, list.length - 1)], chance: p => next() < p };
}
import { region, all, encode, withTop } from "./ranks.mjs";
// made-when strings, as build-data.mjs writes them
const MASKS = [region(1, 1), region(1, 1), region(3, 2), region(4, 0), region(7, 6), region(0, 7), region(9, 0), region(0, 8), region(10, 10),
  all(region(2, 5), region(8, 3)), region(0, 0)].map(r => encode(withTop(r)));
const TREES = [2, 3, 4, 5, 6, 7];
// Two more trees, on armor only, as in the game: Secret Arts and Talisman Boost.
const SECRET = 8, BOOST = 9;
// Small steps (3 / 5 / 7 where the game has 10 / 15 / 20) keep the brute
// force small; the checker and the solver both read the steps from the table.
const STEPS = [-7, -5, -3, 3, 5, 7];
// X: a second generator, for what was added later (the uncraftable mark and
// option), so the cases of each seed stay the ones they were.
function makeTables(R, maxActive, X) {
  const rows = [], names = {};
  let id = 0;
  for (const t of TREES) {
    const p1 = ++id, p2 = R.chance(0.6) ? ++id : p1, p3 = R.chance(0.3) ? ++id : p2;
    const n1 = R.chance(0.7) ? ++id : 0, n2 = n1 && R.chance(0.4) ? ++id : n1, n3 = n2;
    rows.push([t, n3, n2, n1, R.chance(0.15) ? 0 : p1, p2, p3]);
  }
  const special = R.chance(0.7);
  if (special) { rows.push([SECRET, 0, 0, 0, ++id, id, id]); rows.push([BOOST, 0, 0, 0, ++id, id, id]); }
  for (let i = 1; i <= id; i++) names[i] = "S" + i;
  const skills = makeSkills(rows, names, STEPS, maxActive || 6);
  if (special) { skills.SECRET = SECRET; skills.BOOST = BOOST; }
  const armor = {};
  for (const slot of SLOTS) {
    if (slot === "talisman") continue;
    armor[slot] = {};
    const n = R.int(2, 3);
    for (let id = 1; id <= n; id++) {
      const torso = slot !== "chest" && R.chance(0.15);
      const sk = [];
      if (!torso) for (const t of TREES) if (R.chance(0.4)) sk.push([t, R.pick([-3, -2, -1, 1, 1, 2, 2, 3, 4])]);
      if (!torso && special) for (const t of [SECRET, BOOST]) if (R.chance(0.35)) sk.push([t, R.pick([1, 1, 1, 2, 2, 3])]);
      armor[slot][id] = {
        n: `${slot}${id}`, r: 1, c: R.pick([0, 0, 0, 1, 2]), g: R.pick([0, 0, 0, 1, 2]),
        s: torso ? 0 : R.int(0, 3), sk, res: [0, 0, 0, 0, 0], d: [R.int(1, 9), R.int(10, 40)],
        k: 0, a: R.pick(MASKS), ...(torso ? { t: 1 } : {}),
      };
      if (X.chance(0.3)) armor[slot][id].x = 1; // no recipe: not made at the smithy

    }
  }
  // Made-up charm rules, small enough that a charm gives only a handful of
  // talismans: one or two charms; one or two first-skill rows; a second
  // skill sometimes; slot rows that mostly allow one slot count.
  const rules = { charms: [] };
  for (let k = R.chance(0.2) ? 2 : 1; k > 0; k--) {
    // a row: [tree, min, max] with one or two point values
    const row = (lo, hi) => { const max = R.int(1, hi), min = Math.max(lo, max - R.int(0, 1)); return [R.pick(TREES), Math.min(min, max), max]; };
    const s1 = [row(1, 4)]; if (R.chance(0.25)) s1.push(row(0, 3));
    const s2 = R.chance(0.5) ? [row(-1, 3)] : [];
    const slots = [];
    for (let i = 0; i < 21; i++) { const r = [0, 0, 0, 0], x = R.int(0, 3); if (R.chance(0.15)) { const y = R.int(0, 3); r[x] += 60; r[y] += 40; } else r[x] = 100; slots.push(r); }
    // each charm is got from some quest level on (a made-when string)
    rules.charms.push({ n: "charm" + k, a: R.pick(MASKS), s1, c2: s2.length ? R.pick([30, 100]) : 0, s2, slots });
  }
  const talismans = SSTalisman.make(rules, skills);
  armor.talisman = talismans.table;
  // Every talisman the rules give, from the simulation (load.mjs), not from talismans.js.
  const talIds = [...new Set(rules.charms.flatMap(c => [...simulate(c, talismans.pack).keys()]))].sort((x, y) => x - y);
  const decos = {};
  const nd = R.int(3, 6);
  for (let i = 0; i < nd; i++) {
    const s = R.int(1, 3);
    const up = R.pick(TREES);
    const sk = [[up, R.int(1, 2) + (s - 1) * R.int(1, 2)]];
    if (R.chance(0.6)) { let down; do down = R.pick(TREES); while (down === up); sk.push([down, -R.int(1, 2)]); }
    decos[100 + i] = { n: "J" + i, s, sk, a: R.pick(MASKS) };
  }
  return { skills, armor, decos, talismans, talIds, rules };
}
function makeQuery(R, T, X) {
  const want = [];
  const trees = TREES.slice().sort(() => R.next() - 0.5).slice(0, R.int(1, 3));
  for (const t of trees) { const ups = T.skills.active[t].filter(l => l[0] > 0); if (ups.length) want.push([t, R.pick(ups)[0]]); }
  if (!want.length) want.push([TREES[0], (T.skills.active[TREES[0]].find(l => l[0] > 0) || [STEPS[4]])[0]]);
  const q = { want, cls: R.int(1, 2), gender: R.int(1, 2), weaponSlots: R.int(0, 3), village: R.pick([0, 1, 3, 4, 7, 8, 9, 10, 10]), port: R.pick([0, 1, 2, 3, 5, 6, 7, 8, 10, 11, 11]), talismans: R.pick(["none", "none", "slots", "one", "two", "two", "user"]), mine: [],
    noNegative: R.chance(0.5), pins: {}, exclude: [], owned: null };
  // The ids of a part; for the talisman, now and then one no charm gives
  // (a pin is the hunter's own talisman, whatever it is).
  const idsOf = s => (s === "talisman" ? T.talIds : Object.keys(T.armor[s]).map(Number));
  if (R.chance(0.2)) {
    const s = R.pick(SLOTS);
    q.pins[s] = s === "talisman" && R.chance(0.3) ? T.talismans.pack([[R.pick(TREES), R.int(1, 6)]], R.int(0, 3)) : R.pick(idsOf(s));
  }
  // The hunter's own: some the charms give, now and then one they do not.
  q.mine = T.talIds.filter(() => R.chance(0.5));
  if (R.chance(0.4)) q.mine.push(T.talismans.pack([[R.pick(TREES), R.int(1, 5)]], R.int(0, 3)));
  if (R.chance(0.3)) { const s = R.pick(SLOTS); q.exclude.push(`${s}-${R.pick(idsOf(s))}`); }
  if (R.chance(0.3)) {
    q.owned = { armor: {}, decos: {} };
    for (const s of SLOTS) q.owned.armor[s] = idsOf(s).filter(() => R.chance(0.75));
    for (const id of Object.keys(T.decos)) q.owned.decos[id] = R.pick([0, 1, 1, 2, 3, 9]);
  }
  // Uncraftable armor: left out in about half the cases; in some of the
  // others the option is not given at all (an older query), which allows it.
  const u = X.pick([false, false, false, true, true, undefined]);
  if (u !== undefined) q.uncraftable = u;
  return q;
}

// ---- the brute force ------------------------------------------------------
// Every way to fill one container of `cap` slots (multisets of jewels).
function fills(T, cap) {
  const ids = Object.keys(T.decos).map(Number);
  const out = [];
  (function rec(start, left, cur) {
    out.push(cur.slice());
    for (let i = start; i < ids.length; i++) if (T.decos[ids[i]].s <= left) { cur.push(ids[i]); rec(i, left - T.decos[ids[i]].s, cur); cur.pop(); }
  })(0, cap, []);
  return out;
}
// Does some placement make the set pass the checker? Tries every placement,
// container by container, keeping one placement per distinct (totals, jewels
// used) — those are all the checker reads. Each survivor is then verified as
// a real build.
function bruteOne(T, q, ids) {
  const conts = [...SLOTS.filter(s => ids[s] != null).map(s => [s, T.armor[s][ids[s]].s]), ["weapon", q.weaponSlots]];
  const build = { weapon: { slots: q.weaponSlots, decos: [] }, pieces: {} };
  for (const s of SLOTS) build.pieces[s] = ids[s] != null ? { id: ids[s], decos: [] } : null;
  // What one container's fill adds, read off the checker itself. Without the
  // 2 points of Secret Arts (given once to a tree that is on the set at all)
  // the totals are linear in the decorations, so each fill is totalled once,
  // on its own; which trees are on the set is kept beside the totals.
  const vecOf = r => TREES.map(t => (t in r.treePoints ? r.treePoints[t] - (r.plusTwo ? 2 : 0) : 0));
  const baseRun = SSEngine.compute(build, T);
  const baseVec = vecOf(baseRun);
  let states = new Map([["", { vec: baseVec, on: TREES.filter(t => t in baseRun.treePoints), uses: {}, placement: [] }]]);
  for (const [name, cap] of conts) {
    const target = name === "weapon" ? build.weapon : build.pieces[name];
    const options = fills(T, cap).map(f => {
      target.decos = f;
      const run = SSEngine.compute(build, T);
      const v = vecOf(run);
      target.decos = [];
      return { f, delta: v.map((x, i) => x - baseVec[i]), on: TREES.filter(t => t in run.treePoints) };
    });
    const next = new Map();
    for (const [, st] of states) for (const o of options) {
      const vec = st.vec.map((x, i) => x + o.delta[i]);
      const uses = Object.assign({}, st.uses);
      for (const id of o.f) uses[id] = (uses[id] || 0) + 1;
      const on = [...new Set(st.on.concat(o.on))].sort();
      const sig = JSON.stringify([vec, on, Object.keys(uses).sort().map(k => [k, uses[k]])]);
      if (!next.has(sig)) next.set(sig, { vec, on, uses, placement: st.placement.concat([[name, o.f]]) });
    }
    states = next;
  }
  // 1: some placement passes. 2: one passes, but only because a negative
  // skill falls past the limit of active skills (with negative skills
  // hidden, the solver does not look for those: see judge() in search.js).
  let answer = 0;
  for (const [, st] of states) {
    for (const [n, list] of st.placement) (n === "weapon" ? build.weapon : build.pieces[n]).decos = list;
    const v = SSEngine.verify(build, q, T);
    if (!v.ok) continue;
    if (!v.result.lost.some(a => a.negative)) return 1;
    answer = 2;
  }
  return answer;
}
// The talismans a query may use, from the simulation's list: the stand-ins
// for "any talisman with 1, 2 or 3 slots" where some talisman has that many;
// with "one" also the one-skill talismans; with "two" all of them; with
// "user" the hunter's own and nothing else.
function talismansFor(T, q) {
  if (q.talismans === "none") return [];
  if (q.talismans === "user") return [...new Set(q.mine)];
  const un = id => T.talismans.unpack(id);
  const stand = [1, 2, 3].filter(s => T.talIds.some(id => un(id).slots === s)).map(s => T.talismans.pack([], s));
  const rest = q.talismans === "slots" ? [] : T.talIds.filter(id => q.talismans === "two" || un(id).sk.length <= 1);
  return [...new Set([...stand, ...rest])];
}
function brute(T, q) {
  // A part with a piece to wear is never left empty; the talisman is the
  // exception: "none" is always a choice unless one is pinned.
  const opts = SLOTS.map(s => s === "talisman" ? (q.pins.talisman != null ? [q.pins.talisman] : [null, ...talismansFor(T, q)])
    : SSSearch.candidates(T, q, s).length ? Object.keys(T.armor[s]).map(Number) : [null]);
  const found = new Set();
  found.byLimit = new Set(); // valid only through a negative skill past the limit
  (function rec(i, ids) {
    if (i === SLOTS.length) {
      const a = bruteOne(T, q, ids), k = SLOTS.map(s => ids[s]).join("/");
      if (a) found.add(k);
      if (a === 2) found.byLimit.add(k);
      return;
    }
    for (const id of opts[i]) { ids[SLOTS[i]] = id; rec(i + 1, ids); }
  })(0, {});
  return found;
}
const keyOf = b => SLOTS.map(s => (b.pieces[s] ? b.pieces[s].id : null)).join("/");

// ---- part 1 -----------------------------------------------------------
const ONLY = process.argv[3];
const CASES = ONLY === "2" ? 0 : Number(process.argv[2] || 200);
let nonEmpty = 0, totalSets = 0, withPlus = 0, withTwice = 0, byLimit = 0, offCases = 0, offSets = 0, offMore = 0, pinnedX = 0;
const FROM = Number(process.env.SS_FROM || 1);
for (let seed = FROM; seed < FROM + CASES; seed++) {
  if (process.env.SS_PROGRESS) console.log("seed", seed, new Date().toISOString().slice(11, 19));
  const R = rng(seed), X = rng(seed ^ 0x5eed5eed);
  const T = makeTables(R, 0, X);
  const q = makeQuery(R, T, X);
  if (process.env.SS_PROGRESS) console.log("  query", JSON.stringify(q), "pieces", SLOTS.map(x => x === "talisman" ? T.talIds.length : Object.keys(T.armor[x]).length).join(), "decos", Object.keys(T.decos).length);
  const want = brute(T, q);
  if (process.env.SS_PROGRESS) console.log("  brute done", want.size, new Date().toISOString().slice(11, 19));
  const got = new Set();
  let allOk = true;
  for (const b of SSSearch.all(T, q)) {
    got.add(keyOf(b));
    if (!SSEngine.verify(b, q, T).ok) allOk = false;
    const c = SSEngine.compute(b, T);
    if (c.plusTwo) withPlus++;
    if (c.talismanTwice && b.pieces.talisman) withTwice++;
  }
  // Excused, with negative skills hidden only: a set that passes solely
  // because a negative skill falls past the limit of active skills.
  const excused = k => q.noNegative && want.byLimit.has(k);
  byLimit += [...want].filter(k => !got.has(k) && excused(k)).length;
  const missed = [...want].filter(k => !got.has(k) && !excused(k)), extra = [...got].filter(k => !want.has(k));
  ok(allOk, `seed ${seed}: a set from all() fails the checker`);
  // Uncraftable armor left out: no set has such a piece unless it is the
  // pinned one — in the brute force's list and in the solver's alike.
  if (q.uncraftable === false) {
    offCases++; offSets += want.size;
    const bad = set => [...set].filter(k => k.split("/").some((v, i) => { const s = SLOTS[i]; return s !== "talisman" && v !== "" && v !== "null" && T.armor[s][v].x && q.pins[s] !== Number(v); })).length;
    ok(bad(want) === 0 && bad(got) === 0, `seed ${seed}: an unpinned uncraftable piece in a set with the option off`);
    for (const k of want) if (k.split("/").some((v, i) => SLOTS[i] !== "talisman" && v !== "" && v !== "null" && T.armor[SLOTS[i]][v].x)) pinnedX++;
    // The same query with the option on finds every one of those sets too.
    const on = new Set();
    for (const b of SSSearch.all(T, Object.assign({}, q, { uncraftable: true }))) on.add(keyOf(b));
    // (a part whose only pieces are uncraftable is left empty with the option off: those sets have no match)
    const emptied = SLOTS.some(s => s !== "talisman" && q.pins[s] == null && !SSSearch.candidates(T, q, s).length && SSSearch.candidates(T, Object.assign({}, q, { uncraftable: true }), s).length);
    if (!emptied) ok([...got].every(k => on.has(k)), `seed ${seed}: a set found with uncraftable armor left out is missing with it allowed`);
    offMore += [...on].filter(k => !got.has(k)).length;
  }
  if (process.env.SS_SHOW) for (const k of missed) {
    const ids = {}; k.split("/").forEach((v, i) => { ids[SLOTS[i]] = v === "null" || v === "" ? null : Number(v); });
    console.log("MISSED", k);
    for (const x of SLOTS) if (ids[x] != null) console.log(" ", x, JSON.stringify(T.armor[x][ids[x]]));
    console.log("  decos", JSON.stringify(T.decos)); console.log("  steps", JSON.stringify(T.skills.steps), T.skills.SECRET, T.skills.BOOST, T.skills.MAX_ACTIVE);
  }
  ok(!missed.length, `seed ${seed}: missed ${missed.length} set(s), e.g. ${missed[0]}`);
  ok(!extra.length, `seed ${seed}: ${extra.length} wrong set(s), e.g. ${extra[0]}`);
  // search(): the grouped results the app shows. Each passes the guard, and
  // together their interchangeable pieces cover every brute-force set.
  // One result per armor combination (with the first talisman group that
  // completes it), so the cover is of the armor.
  const armorOf = k => k.split("/").slice(0, 5).join("/");
  const wantArmor = new Set([...want].filter(k => got.has(k) || !excused(k)).map(armorOf));
  const stats = {};
  const covered = new Set(), coveredArmor = new Set();
  for (const r of SSGuard.checked(SSSearch.search(T, q, { limit: 1e9, memberBudget: 1e9 }, stats), q, T, stats)) {
    if (!r) continue;
    ok(want.has(keyOf(r.build)), `seed ${seed}: search() showed a set the brute force rejects`);
    (function rec(i, cur) {
      if (i === SLOTS.length) { covered.add(cur.join("/")); coveredArmor.add(armorOf(cur.join("/"))); return; }
      for (const id of r.alts[SLOTS[i]]) rec(i + 1, cur.concat([id]));
    })(0, []);
  }
  ok(stats.dropped === 0, `seed ${seed}: the guard dropped ${stats.dropped}`);
  ok([...wantArmor].every(k => coveredArmor.has(k)), `seed ${seed}: search() results do not cover every armor combination`);
  if (!q.noNegative) ok([...covered].every(k => want.has(k)), `seed ${seed}: alternatives include a set that is not valid`);
  if (want.size) nonEmpty++;
  totalSets += want.size;
}
console.log(`  uncraftable armor left out in ${offCases} cases: ${offSets} sets (${pinnedX} with a pinned uncraftable piece); allowing it adds ${offMore}`);
console.log(`part 1: ${CASES} random cases, ${nonEmpty} with at least one set, ${totalSets} sets compared (${withPlus} under Secret Arts, ${withTwice} with a talisman under Talisman Boost; ${byLimit} not found that pass only through a negative skill past the limit, allowed)`);

// ---- part 1b: the limit on active skills, made tight ------------------------------
// With the limit cut to 3 it binds often. A set that has the points but
// loses a wanted skill to the limit is still a result (flagged), so the
// solver must return exactly the brute force's sets here too. The solver may
// flag a set that some other placement would clear; that count is printed.
{
  let sets = 0, missed = 0, missedNeg = 0, flagged = 0, cases = Math.floor(CASES / 4);
  for (let seed = 1; seed <= cases; seed++) {
    const R = rng(100000 + seed), X = rng((100000 + seed) ^ 0x5eed5eed);
    const T = makeTables(R, 3, X);
    const q = makeQuery(R, T, X);
    const want = brute(T, q);
    const got = new Set();
    for (const b of SSSearch.all(T, q)) { got.add(keyOf(b)); const v = SSEngine.verify(b, q, T); if (v.limited.length) flagged++; ok(v.ok, `limit seed ${seed}: a set from all() fails the checker`); }
    ok([...got].every(k => want.has(k)), `limit seed ${seed}: a wrong set under the tight limit`);
    sets += want.size; for (const k of want) if (!got.has(k)) { if (q.noNegative && want.byLimit.has(k)) missedNeg++; else missed++; }
    if (process.env.SS_SHOW) for (const k of want) if (!got.has(k)) {
      const ids = {}; k.split("/").forEach((v, i) => { ids[SLOTS[i]] = v === "null" || v === "" ? null : Number(v); });
      console.log("MISSED seed", seed, JSON.stringify(q), k);
      for (const s of SLOTS) if (ids[s] != null) console.log(" ", s, JSON.stringify(T.armor[s][ids[s]]));
      console.log("  decos", JSON.stringify(T.decos)); console.log("  steps", JSON.stringify(T.skills.steps));
    }
  }
  // Allowed to be missed, with negative skills hidden only: a set that
  // passes solely because a negative skill falls past the limit (see
  // judge() in search.js). The brute force marks exactly those.
  ok(missed === 0, `part 1b: ${missed} sets not found under the tight limit`);
  console.log(`part 1b: ${cases} cases with the limit at 3: ${sets} sets, ${missed} not found, ${missedNeg} not found with negative skills hidden (allowed), ${flagged} returned flagged`);
}

// ---- part 2 -----------------------------------------------------------
const tree = name => Number(Object.keys(DATA.skills.trees).find(t => DATA.skills.trees[t] === name));
const skill = name => {
  for (const t of Object.keys(DATA.skills.active)) for (const [pts, n] of DATA.skills.active[t]) if (n === name) return [Number(t), pts];
  throw new Error("no skill " + name);
};
const REQUESTS = [
  { names: ["Attack Up (L)"], cls: 1 },
  { names: ["Attack Up (L)", "Sharpness +2"], cls: 1, weaponSlots: 1 },
  { names: ["Attack Up (L)", "Sharpness +2"], cls: 1, weaponSlots: 1, talismans: "two" },
  { names: ["Attack Up (L)", "Sharpness +1", "HG Earplugs"], cls: 1, weaponSlots: 1, noNegative: true, talismans: "two" },
  { names: ["Earplugs", "Evasion +2"], cls: 2, gender: 2, weaponSlots: 2 },
  { names: ["HG Earplugs", "Sharpness +1", "Attack Up (S)"], cls: 1, weaponSlots: 2, talismans: "one" },
  { names: ["Guard +2", "Attack Up (M)"], cls: 1, weaponSlots: 1, noNegative: true },
  { names: ["Attack Up (S)"], cls: 1, village: 0, port: 2 },
  { names: ["Attack Up (S)"], cls: 1, village: 4, port: 0 },
  { names: ["Attack Up (M)", "Evasion +1"], cls: 1, village: 0, port: 0, talismans: "two" },
  { names: ["Attack Up (M)", "Evasion +1"], cls: 1, village: 2, port: 0, talismans: "two" },
  { names: ["Attack Up (M)", "Evasion +1"], cls: 1, village: 4, port: 0, talismans: "two" },
  { names: ["Attack Up (M)", "Evasion +1"], cls: 1, village: 0, port: 7, talismans: "two" },
  { names: ["Attack Up (M)", "Evasion +1"], cls: 1, village: 0, port: 8, talismans: "one" },
  { names: ["Skill +2"], cls: 1 },
  { names: ["Double Talisman", "Attack Up (L)"], cls: 2, weaponSlots: 1, talismans: "one" },
  { names: ["Skill +2", "Double Talisman", "Weakness Exploit", "Critical Eye +2"], cls: 1, weaponSlots: 2, talismans: "two" },
  { names: ["Dreadking Soul", "Sharpness +2"], cls: 1, weaponSlots: 2, talismans: "one" },
  { names: ["Attack Up (L)", "Evasion +2", "Sharpness +2", "Razor Sharp", "HG Earplugs"], cls: 1, weaponSlots: 3, talismans: "two" },
];
for (const req of ONLY === "1" ? [] : REQUESTS) {
  let want;
  try { want = req.names.map(skill); } catch (e) { ok(false, `${e.message} (the request list uses the ladders' own names)`); continue; }
  const q = { want, cls: req.cls, gender: req.gender || 1, weaponSlots: req.weaponSlots || 0, village: req.village == null ? 10 : req.village, port: req.port == null ? 11 : req.port, talismans: req.talismans || "none",
    noNegative: !!req.noNegative, pins: {}, exclude: [], owned: null };
  const stats = {};
  const t0 = Date.now();
  let n = 0, nTal = 0;
  for (const r of SSGuard.checked(SSSearch.search(DATA, q, { limit: 300 }, stats), q, DATA, stats)) {
    if (!r) continue;
    n++;
    for (const [t, thr] of want) ok(r.check.treePoints[t] >= thr, `${req.names}: a shown set is short on ${DATA.skills.trees[t]}`);
    const tp = r.build.pieces.talisman;
    if (tp) {
      nTal++;
      const a = DATA.armor.talisman[tp.id];
      ok(q.port >= parseInt(a.a[q.village], 13), `${req.names}: a shown talisman is above the quest level`);
      ok(a.cw.some((w, k) => w > 0 && q.port >= parseInt(a.ca[k][q.village], 13)), `${req.names}: no charm of the quest level gives a shown talisman`);
    }
  }
  if (q.village === 0 && q.port === 0) ok(nTal === 0, `${req.names}: a talisman shown with no quest level`);
  ok(stats.dropped === 0, `${req.names}: the guard dropped ${stats.dropped}`);
  console.log(`  ${req.names.join(" + ")}: ${n} shown (${nTal} with a talisman)${stats.capped ? " (capped)" : ""}, ${stats.combos} combinations, ${stats.rejected} rejected, ${stats.unresolved} unresolved, ${stats.nodes} nodes, ${Date.now() - t0} ms`);
}

// Extra skills: for a request, every other tree that some set can add to the
// wanted skills must show up as an extra skill in the list.
for (const names of ONLY === "1" ? [] : [["Sharpness +1", "Earplugs"], ["Evasion +1", "Guard +1"]]) {
  const want = names.map(skill), wanted = new Set(want.map(w => w[0]));
  const base = { want, cls: 1, gender: 1, weaponSlots: 1, village: 10, port: 11, talismans: "none", noNegative: false, pins: {}, exclude: [], owned: null };
  const got = new Set(), stats = {};
  const q = Object.assign({}, base, { extras: true });
  for (const r of SSGuard.checked(SSSearch.search(DATA, q, { limit: 300 }, stats), q, DATA, stats))
    if (r) for (const a of r.check.active) if (a.points > 0 && !wanted.has(a.tree)) got.add(a.tree);
  ok(stats.dropped === 0, `${names} with extras: the guard dropped ${stats.dropped}`);
  let can = 0;
  for (const t of Object.keys(DATA.skills.steps).map(Number)) {
    if (t === DATA.skills.TORSO || wanted.has(t)) continue;
    const k = DATA.skills.STEP_AT.findIndex((x, i) => x > 0 && DATA.skills.steps[t][i]);
    if (k < 0) continue;
    const q4 = Object.assign({}, base, { want: want.concat([[t, DATA.skills.STEP_AT[k]]]) });
    let found = false;
    for (const r of SSGuard.checked(SSSearch.search(DATA, q4, { limit: 300 }, {}), q4, DATA, {})) if (r && !r.limited.length) { found = true; break; }
    if (!found) continue;
    can++;
    ok(got.has(t), `${names} with extras: no set shown adds ${DATA.skills.trees[t]}, though one exists`);
  }
  console.log(`  ${names.join(" + ")} with extras: ${got.size} extra trees shown, ${can} possible`);
}
// Uncraftable armor on the real data: with it left out no such piece is a
// candidate or in a shown set, and a pinned one stays.
if (ONLY !== "1") {
  const want = [skill("Attack Up (S)")];
  const base = { want, cls: 1, gender: 1, weaponSlots: 0, village: 10, port: 11, talismans: "none", noNegative: false, pins: {}, exclude: [], owned: null };
  const run = q => { const stats = {}, out = []; for (const r of SSGuard.checked(SSSearch.search(DATA, q, { limit: 300 }, stats), q, DATA, stats)) if (r) out.push(r); return { out, stats }; };
  const isX = (s, id) => id != null && s !== "talisman" && !!DATA.armor[s][id].x;
  const usesX = r => SLOTS.some(s => r.alts[s].some(id => isX(s, id)));
  const off = run(Object.assign({}, base, { uncraftable: false }));
  const nX = q => SLOTS.filter(s => s !== "talisman").reduce((n, s) => n + SSSearch.candidates(DATA, q, s).filter(id => isX(s, id)).length, 0);
  const nOn = nX(Object.assign({}, base, { uncraftable: true }));
  ok(nOn > 0 && nX(base) === nOn && nX(Object.assign({}, base, { uncraftable: false })) === 0, "uncraftable armor is a candidate when the option is on or not given, and not when it is off");
  ok(off.stats.dropped === 0 && off.out.length > 0 && !off.out.some(usesX), "with the option off no shown set, and no piece alike, is uncraftable");
  // Pin one such piece: it is in every set, and no other uncraftable piece is.
  let slot = null, pin = null;
  for (const s of SLOTS) if (s !== "talisman" && pin == null) for (const id of Object.keys(DATA.armor[s])) { const a = DATA.armor[s][id]; if (a.x && (!a.c || a.c === 1) && (!a.g || a.g === 1)) { slot = s; pin = Number(id); break; } }
  const q = Object.assign({}, base, { uncraftable: false, pins: { [slot]: pin } });
  const pinned = run(q);
  ok(pin != null && pinned.stats.dropped === 0 && pinned.out.length > 0 && pinned.out.every(r => r.build.pieces[slot].id === pin && SLOTS.every(s => r.alts[s].every(id => !isX(s, id) || (s === slot && id === pin)))), "a pinned uncraftable piece is used with the option off, and no other");
  ok(!SSEngine.verify(pinned.out[0].build, Object.assign({}, q, { pins: {} }), DATA).ok, "the checker rejects that set once the pin is gone");
  console.log(`  uncraftable armor: ${nOn} such pieces a Blademaster can wear; ${off.out.length} shown without them, ${pinned.out.length} with ${DATA.armor[slot][pin].n} pinned`);
}
done("test-search");
