// engine.js — the checker. Totals ONE finished set from the raw tables and
// says whether it does what was asked. No DOM; loads in Node and in a worker.
//
// It shares no code with search.js on purpose: every set the search returns
// is rebuilt as a plain build and passed through verify() before it is shown,
// so a mistake in the search cannot hide here.
//
// build = {
//   weapon: { slots: 0-3, decos: [itemId...] },
//   pieces: { head|chest|arms|waist|legs|talisman: { id, decos: [itemId...] } | null },
// }
// data = { armor: SS_ARMOR, decos: SS_DECOS, skills: SS_SKILLS }
(function (g) {
  "use strict";

  const SLOTS = ["head", "chest", "arms", "waist", "legs", "talisman"]; // the talisman: data.armor.talisman (talismans.js)

  // The rules below are the game's activation code as read from the ROM
  // (MHGU-Extract/skills-ledger/notes/A-activation.md):
  //   - each piece (weapon, five armor pieces, talisman) has a list of trees:
  //     its own skills and both skills of each decoration in it;
  //   - the chest's list counts 1 + (worn pieces carrying Torso Up) times;
  //   - a tree's total picks its step: <= -20, <= -15, <= -10, >= 10, >= 15,
  //     >= 20; a step with no skill gives nothing;
  //   - Talisman Boost's skill adds the talisman's whole list once more;
  //     Secret Arts' skill adds 2 to every tree on the set (a Soul or Soul X
  //     tree only if it has points). If Talisman Boost is active first it is
  //     applied, then Secret Arts is looked at; otherwise Secret Arts, and
  //     Talisman Boost again after the 2 more points. Each applies once and
  //     the 2 points are never doubled;
  //   - of the active skills only 20 count: highest total first, ties to the
  //     lower skill id.
  function compute(build, data) {
    const S = data.skills, AT = S.STEP_AT;
    const P0 = AT.findIndex(x => x > 0); // the first positive step; P0 - 1 is the first negative one
    const problems = [];
    const deco = (id, what) => {
      const d = data.decos[id];
      if (!d) problems.push(`${what}: unknown decoration ${id}.`);
      return d;
    };

    let torsoCount = 0;
    for (const slot of SLOTS) {
      const p = build.pieces[slot];
      const a = p && data.armor[slot][p.id];
      if (a && a.t) torsoCount++;
    }
    const chestMult = 1 + torsoCount;

    // One list per piece: tree -> points, the piece's and its decorations'.
    const defense = [0, 0];
    const res = [0, 0, 0, 0, 0];
    const slotUse = {};
    const lists = {};
    const listOf = (what, own, decos, total) => {
      const list = {};
      for (const [tree, pts] of own) list[tree] = (list[tree] || 0) + pts;
      let used = 0;
      for (const id of decos || []) {
        const d = deco(id, what);
        if (!d) continue;
        used += d.s;
        for (const [tree, pts] of d.sk) list[tree] = (list[tree] || 0) + pts;
      }
      slotUse[what] = { used, total };
      lists[what] = list;
    };
    for (const slot of SLOTS) {
      const p = build.pieces[slot];
      if (!p) continue;
      const a = data.armor[slot][p.id];
      if (!a) { problems.push(`Unknown ${slot} piece ${p.id}.`); continue; }
      listOf(slot, a.sk, p.decos, a.s);
      defense[0] += a.d[0]; defense[1] += a.d[1];
      for (let i = 0; i < 5; i++) res[i] += a.res[i];
    }
    {
      const w = build.weapon || { slots: 0, decos: [] };
      listOf("weapon", [], w.decos, w.slots || 0);
    }
    for (const [what, u] of Object.entries(slotUse))
      if (u.used > u.total) problems.push(`${what}: ${u.used} slot(s) of decorations in ${u.total}.`);

    // The set-wide sum. has[tree]: some piece gave it points other than 0.
    const treePoints = {}, has = {};
    for (const [what, list] of Object.entries(lists)) {
      const m = what === "chest" ? chestMult : 1;
      for (const tree of Object.keys(list)) {
        treePoints[tree] = (treePoints[tree] || 0) + list[tree] * m;
        if (list[tree] !== 0) has[tree] = true;
      }
    }
    const first = tree => { const row = S.steps[tree]; return row && row[P0] ? AT[P0] : Infinity; };
    const on = tree => !!tree && (treePoints[tree] || 0) >= first(tree);
    let talismanTwice = false, plusTwo = false;
    const twice = () => {
      talismanTwice = true;
      const list = lists.talisman || {};
      for (const tree of Object.keys(list)) { treePoints[tree] += list[tree]; }
    };
    const plus = () => {
      plusTwo = true;
      for (const tree of Object.keys(treePoints)) {
        if (S.soul && S.soul[tree] && !has[tree] && treePoints[tree] === 0) continue; // a Soul tree with no points
        treePoints[tree] += 2;
      }
    };
    if (on(S.BOOST)) { twice(); if (on(S.SECRET)) plus(); }
    else if (on(S.SECRET)) { plus(); if (on(S.BOOST)) twice(); }

    // The skills: each tree on a step that has a skill; the first MAX_ACTIVE
    // of them count, highest total first, ties to the lower skill id.
    const found = [];
    for (const treeStr of Object.keys(S.steps)) {
      const tree = Number(treeStr);
      const pts = treePoints[tree] || 0;
      if (pts > AT[P0 - 1] && pts < AT[P0]) continue;
      const row = S.steps[tree];
      let k = -1;
      if (pts > 0) { for (let i = P0; i < AT.length; i++) if (pts >= AT[i]) k = i; }
      else { for (let i = P0 - 1; i >= 0; i--) if (pts <= AT[i]) k = i; }
      if (!row[k]) continue;
      let at = k; // the first total that gives this same skill
      if (pts > 0) while (at > P0 && row[at - 1] === row[k]) at--;
      else while (at < P0 - 1 && row[at + 1] === row[k]) at++;
      found.push({ tree, points: pts, threshold: AT[at], id: row[k], name: S.names[row[k]], negative: pts < 0 });
    }
    found.sort((a, b) => (b.points - a.points) || (a.id - b.id));
    const active = found.slice(0, S.MAX_ACTIVE), lost = found.slice(S.MAX_ACTIVE);
    active.sort((a, b) => (a.negative - b.negative) || (b.points - a.points) || (b.tree - a.tree));

    let spare = 0;
    for (const u of Object.values(slotUse)) spare += Math.max(0, u.total - u.used);
    return { treePoints, active, lost, entries: found.length, torsoCount, talismanTwice, plusTwo, defense, res, slots: slotUse, spare, problems };
  }

  // query = {
  //   want: [[treeId, threshold], ...], cls: 1 Blademaster | 2 Gunner,
  //   gender: 1 Male | 2 Female, weaponSlots: 0-3,
  //   village: the Village level, 0 none | 1-10,
  //   port: the Hub level, 0 none | 1-7 | 8-11 = G1-G4,
  //   uncraftable: false leaves out armor with no recipe (a piece marked x:
  //     not made at the smithy); anything else, or no value, allows it,
  //   talismans: "none" | "slots" a stand-in for any talisman with that many slots |
  //     "one" also talismans with one skill | "two" any talisman a charm can give |
  //     "user" only the hunter's own, mine: [ids],
  //   noNegative: bool, pins: { slot: id }, exclude: ["slot-id", ...],
  //   owned: null | { armor: { slot: [ids] }, decos: { itemId: count } },
  // }
  // Returns the list of ways the build fails the query; empty means it passes.
  function verify(build, query, data) {
    const r = compute(build, data);
    const fails = r.problems.slice();
    // A wanted skill that has its points but falls past the game's limit of
    // active skills does not fail the set: it is listed in `limited` so the page
    // can flag it.
    const limited = [];
    for (const [tree, thr] of query.want) {
      if ((r.treePoints[tree] || 0) < thr)
        fails.push(`${data.skills.trees[tree]}: ${r.treePoints[tree] || 0} of ${thr} points.`);
      else if (!r.active.some(a => a.tree === tree)) limited.push(tree);
    }
    if (query.noNegative)
      for (const a of r.active) if (a.negative) fails.push(`Negative skill ${a.name}.`);
    if ((build.weapon ? build.weapon.slots || 0 : 0) > query.weaponSlots)
      fails.push("More weapon slots than asked.");
    const excluded = new Set(query.exclude || []);
    const unlocked = a => (query.port == null ? 11 : query.port) >= parseInt(a[query.village == null ? 10 : query.village], 13);
    const used = {};
    for (const id of (build.weapon && build.weapon.decos) || []) used[id] = (used[id] || 0) + 1;
    for (const slot of SLOTS) {
      const p = build.pieces[slot];
      if (!p) continue;
      for (const id of p.decos || []) used[id] = (used[id] || 0) + 1;
      const a = data.armor[slot][p.id];
      if (!a) continue;
      const pinned = query.pins && query.pins[slot] === p.id;
      if (query.pins && query.pins[slot] != null && !pinned) fails.push(`${slot}: not the pinned piece.`);
      if (a.c && a.c !== query.cls) fails.push(`${a.n}: wrong weapon class.`);
      if (a.g && a.g !== query.gender) fails.push(`${a.n}: wrong gender.`);
      if (pinned) continue;
      if (slot === "talisman") {
        const mode = query.talismans;
        if (!mode || mode === "none") fails.push(`${a.n}: talismans were not asked for.`);
        else if (mode === "user") { if (!(query.mine || []).map(Number).includes(Number(p.id))) fails.push(`${a.n}: not one of the hunter's talismans.`); }
        else {
          if (!a.ch.length) fails.push(`${a.n}: no charm gives it.`);
          if (mode === "slots" && a.sk.length) fails.push(`${a.n}: only slots were asked of a talisman.`);
          if (mode === "one" && a.sk.length > 1) fails.push(`${a.n}: two skills where one was asked.`);
        }
      }
      if (excluded.has(`${slot}-${p.id}`)) fails.push(`${a.n}: excluded.`);
      // A talisman's made-when string is that of the charms that can give it
      // (talismans.js). The hunter's own talismans are theirs whatever the level.
      if (!(slot === "talisman" && query.talismans === "user") && !unlocked(a.a)) fails.push(`${a.n}: above the rank limit.`);
      // Armor the smithy cannot make, when the query leaves it out (a pinned piece never gets here).
      if (a.x && query.uncraftable === false) fails.push(`${a.n}: cannot be made at the smithy.`);
      if (query.owned && !(query.owned.armor[slot] || []).includes(p.id)) fails.push(`${a.n}: not owned.`);
    }
    for (const id of Object.keys(used))
      if (data.decos[id] && !unlocked(data.decos[id].a)) fails.push(`${data.decos[id].n}: above the rank limit.`);
    if (query.owned)
      for (const [id, n] of Object.entries(used))
        if (n > (query.owned.decos[id] || 0)) fails.push(`${data.decos[id] ? data.decos[id].n : id}: ${n} used, ${query.owned.decos[id] || 0} owned.`);
    return { ok: fails.length === 0, fails, limited, result: r };
  }

  g.SSEngine = { compute, verify, SLOTS };
})(typeof window !== "undefined" ? window : globalThis);
