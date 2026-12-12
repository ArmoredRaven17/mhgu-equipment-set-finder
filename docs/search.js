// search.js — the solver. Pure: no DOM, no engine.js. Loads in Node (tests)
// and in a worker (search-worker.js).
//
// HOW IT STAYS COMPLETE
//   1. Pieces of one body part that are identical for this query — the same
//      points on every wanted tree, the same slot count, the same Torso Up
//      flag — are MERGED into a group. Nothing is ever dropped as "worse".
//   2. The four non-chest parts are walked depth-first, the chest last (its
//      points depend on how many Torso Up pieces are worn), then the
//      talisman (it counts twice under Talisman Boost). A branch is cut
//      only when a wanted tree cannot reach its threshold even if every
//      remaining part and every remaining slot gave its best on that tree
//      alone — an optimistic bound, so no valid set is behind a cut.
//   3. Decorations are fitted exactly by fitDecos(): while some tree is under
//      its bound, a jewel that raises that tree MUST still be placed, so the
//      search branches over exactly those jewels and where they can go.
//   4. Secret Arts and Talisman Boost (the Neset pieces) are decided by the
//      armor alone: no decoration or talisman carries either tree (the data
//      build checks it). So for a chosen five pieces it is known whether
//      every tree gets 2 more points and whether the talisman counts twice;
//      before that, the bounds take both as given whenever the parts still
//      to come could bring them.
//   scripts/test-search.mjs holds this to a brute force on small tables.
//
// Every set that leaves here is checked again by engine.js (see run()).
(function (g) {
  "use strict";

  // The talisman is the sixth part of a set: a record of data.armor.talisman
  // (talismans.js, made when asked for) with slots and up to two skills,
  // never a Torso Up piece.
  const SLOTS = ["head", "chest", "arms", "waist", "legs", "talisman"];
  const OTHER = ["head", "arms", "waist", "legs"]; // walk order; then the chest, then the talisman
  const CONT = ["head", "arms", "waist", "legs", "talisman"]; // every part but the chest
  const NT = 256; // tree ids are < 256

  // ---- which pieces may be used -------------------------------------
  // Can a piece or decoration be made at the query's quest levels? `a` is
  // its made-when string (build-data.mjs): per Village level 0..10, the least
  // Hub level (0..11) that unlocks it. query.village is the Village level,
  // query.port the Hub level (8-11 = G1-G4).
  // A piece marked x has no recipe: it cannot be made at the smithy. Such
  // pieces are searched unless query.uncraftable is false (a query without
  // the option searches them). A pinned piece is the hunter's choice: neither
  // the quest levels nor this option hold it back.
  const unlocked = (a, query) =>
    (query.port == null ? 11 : query.port) >= parseInt(a[query.village == null ? 10 : query.village], 13);

  function candidates(data, query, slot) {
    const table = data.armor[slot];
    const fits = a => (!a.c || a.c === query.cls) && (!a.g || a.g === query.gender);
    const pin = query.pins ? query.pins[slot] : null;
    if (pin != null) return table[pin] && fits(table[pin]) ? [Number(pin)] : [];
    const excluded = new Set(query.exclude || []);
    const owned = query.owned ? new Set(query.owned.armor[slot] || []) : null;
    const out = [];
    for (const key of Object.keys(table)) {
      const id = Number(key), a = table[key];
      if (!fits(a)) continue;
      if (excluded.has(`${slot}-${id}`)) continue;
      if (!unlocked(a.a, query)) continue;
      if (a.x && query.uncraftable === false) continue;
      if (owned && !owned.has(id)) continue;
      out.push(id);
    }
    return out;
  }

  // ---- decorations ----------------------------------------------------
  // Per tree: the jewels that raise it, cleanest and smallest first; and the
  // most one container of 0-3 slots can add to that tree alone.
  function jewelIndex(data, query) {
    const limits = query.owned ? query.owned.decos : null;
    const byTree = [];
    const best = [];
    for (let t = 0; t < NT; t++) { byTree.push([]); best.push([0, 0, 0, 0]); }
    for (const key of Object.keys(data.decos)) {
      const id = Number(key), d = data.decos[key];
      if (limits && !(limits[id] > 0)) continue;
      if (!unlocked(d.a, query)) continue;
      const neg = d.sk.reduce((n, [, p]) => n + (p < 0 ? -p : 0), 0);
      for (const [t, p] of d.sk) if (p > 0) byTree[t].push({ id, s: d.s, sk: d.sk, pts: p, neg });
    }
    for (let t = 0; t < NT; t++) {
      byTree[t].sort((a, b) => (a.neg - b.neg) || (a.s - b.s) || (b.pts - a.pts) || (a.id - b.id));
      for (let c = 1; c <= 3; c++) {
        let m = best[t][c - 1];
        for (const j of byTree[t]) if (j.s <= c) m = Math.max(m, j.pts + best[t][c - j.s]);
        best[t][c] = m;
      }
    }
    return { byTree, best, limits };
  }

  // Exact decoration fit. sums[t] are the points before decorations; low[t]
  // is the least each tree must end on (-Infinity where nothing is required).
  // caps[k] are the free slots of each container and muls[k] how many times
  // what is put in it counts (the chest under Torso Up, the talisman under
  // Talisman Boost; 1 otherwise). Returns the decorations per container
  // (aligned with caps) or null when no placement exists.
  function fitDecos(jx, sums, low, caps, muls, used0) {
    const s = Int32Array.from(sums);
    const free = caps.slice();
    const N = free.length;
    const placed = caps.map(() => []);
    const used = Object.assign({}, used0); // jewels already in the set count against what is owned
    const dead = new Set();
    const watched = [];
    for (let t = 0; t < NT; t++) if (low[t] > -Infinity) watched.push(t);

    function rec() {
      let pick = -1;
      for (const t of watched) {
        if (s[t] >= low[t]) continue;
        let reach = 0;
        for (let k = 0; k < N; k++) reach += muls[k] * jx.best[t][free[k]];
        if (s[t] + reach < low[t]) return false; // out of reach on this tree alone
        if (pick < 0 || jx.byTree[t].length < jx.byTree[pick].length) pick = t;
      }
      if (pick < 0) return true;
      const sig = [];
      for (let k = 0; k < N; k++) sig.push(muls[k] * 4 + free[k]);
      let key = sig.sort().join(",") + "|";
      for (const t of watched) key += s[t] + ",";
      if (jx.limits) key += JSON.stringify(used);
      if (dead.has(key)) return false;

      for (const j of jx.byTree[pick]) {
        if (jx.limits && (used[j.id] || 0) >= jx.limits[j.id]) continue;
        // One container per distinct (free slots, times counted): equal ones
        // are interchangeable.
        const seen = new Set();
        for (let k = 0; k < N; k++) {
          const cap = free[k];
          if (cap < j.s) continue;
          const kind = muls[k] * 4 + cap;
          if (seen.has(kind)) continue;
          seen.add(kind);
          const m = muls[k];
          for (const [t, p] of j.sk) s[t] += p * m;
          free[k] -= j.s; placed[k].push(j.id);
          used[j.id] = (used[j.id] || 0) + 1;
          if (rec()) return true;
          used[j.id]--;
          if (!used[j.id]) delete used[j.id];
          free[k] += j.s; placed[k].pop();
          for (const [t, p] of j.sk) s[t] -= p * m;
        }
      }
      dead.add(key);
      return false;
    }
    return rec() ? placed : null;
  }

  // ---- shared set-up ----------------------------------------------------
  function prepare(data, query) {
    const jx = jewelIndex(data, query);
    const want = query.want.map(([t, thr]) => [Number(t), Number(thr)]);
    const lowWant = new Float64Array(NT).fill(-Infinity);
    for (const [t, thr] of want) lowWant[t] = Math.max(lowWant[t], thr);
    // With "no negative skills", every tree must also stay above its first
    // negative threshold.
    const lowAll = Float64Array.from(lowWant);
    const negThr = new Float64Array(NT).fill(-Infinity);
    for (const key of Object.keys(data.skills.active)) {
      let first = -Infinity;
      for (const [pts] of data.skills.active[key]) if (pts < 0 && pts > first) first = pts;
      negThr[key] = first;
      if (first > -Infinity) lowAll[key] = Math.max(lowAll[key], first + 1);
    }
    const P0 = data.skills.STEP_AT.findIndex(x => x > 0); // the first positive step
    const S = data.skills, FIRST = S.STEP_AT[P0];
    return { data, query, jx, want, lowWant, lowAll, negThr, P0, SA: S.SECRET || 0, TB: S.BOOST || 0, FIRST, cache: new Map() };
  }

  // Secret Arts and Talisman Boost from the armor's own points on their two
  // trees (sa, tb; the chest's already multiplied). The game applies Talisman
  // Boost first if it is active, then Secret Arts; otherwise Secret Arts,
  // and Talisman Boost if the 2 more points bring it to its skill. Returns
  // [every tree gets 2 more points, how many times the talisman counts].
  function special(ctx, sa, tb) {
    const s2 = !!ctx.SA && sa >= ctx.FIRST;
    const dt = !!ctx.TB && (tb >= ctx.FIRST || (s2 && tb + 2 >= ctx.FIRST));
    return [s2, dt ? 2 : 1];
  }

  // The points of a set before its decorations: the armor (the chest `mult`
  // times), the talisman `tmult` times, and 2 more on every tree under
  // Secret Arts. (The game adds those 2 only to a tree with points on the
  // set; a tree with none stays far from any skill either way.)
  function armorSums(ctx, ids) {
    const sums = new Int32Array(NT);
    let torso = 0;
    for (const slot of SLOTS) {
      const a = ids[slot] != null ? ctx.data.armor[slot][ids[slot]] : null;
      if (a && a.t) torso++;
    }
    const mult = 1 + torso;
    for (const slot of SLOTS) {
      if (slot === "talisman") continue;
      const a = ids[slot] != null ? ctx.data.armor[slot][ids[slot]] : null;
      if (!a) continue;
      for (const [t, p] of a.sk) sums[t] += p * (slot === "chest" ? mult : 1);
    }
    const [s2, tmult] = special(ctx, sums[ctx.SA], sums[ctx.TB]);
    const tal = ids.talisman != null ? ctx.data.armor.talisman[ids.talisman] : null;
    if (tal) for (const [t, p] of tal.sk) sums[t] += p * tmult;
    if (s2) for (let t = 1; t < NT; t++) sums[t] += 2;
    return { sums, mult, tmult, s2 };
  }

  // The containers of a concrete set: [name, slots, times counted], the
  // ones that count more than once first, then largest first.
  function containersOf(ctx, ids, mult, tmult) {
    const list = [];
    for (const slot of SLOTS) {
      const a = ids[slot] != null ? ctx.data.armor[slot][ids[slot]] : null;
      if (a && a.s > 0) list.push([slot, a.s, slot === "chest" ? mult : slot === "talisman" ? tmult : 1]);
    }
    if (ctx.query.weaponSlots > 0) list.push(["weapon", ctx.query.weaponSlots, 1]);
    return list.sort(byContainer);
  }
  const byContainer = (a, b) => (b[2] - a[2]) || (b[1] - a[1]);

  function toBuild(ctx, ids, cont, sol) {
    const build = { weapon: { slots: ctx.query.weaponSlots, decos: [] }, pieces: {} };
    for (const slot of SLOTS) build.pieces[slot] = ids[slot] != null ? { id: ids[slot], decos: [] } : null;
    cont.forEach(([name], k) => {
      if (name === "weapon") build.weapon.decos = sol[k].slice();
      else build.pieces[name].decos = sol[k].slice();
    });
    return build;
  }

  // The decorations that bring the wanted trees to their points, for sets
  // that look the same on the wanted trees (kept, so each is worked out once).
  function solveWanted(ctx, sums, cont) {
    let key = "";
    for (const c of cont) key += c[2] + ":" + c[1] + " ";
    key += "|";
    for (const [t] of ctx.want) key += sums[t] + ",";
    let sol = ctx.cache.get(key);
    if (sol === undefined) {
      sol = fitDecos(ctx.jx, sums, ctx.lowWant, cont.map(c => c[1]), cont.map(c => c[2]));
      ctx.cache.set(key, sol);
    }
    return sol;
  }

  // Exact answer for ONE concrete set of pieces: a build that meets the
  // query, or null when no decoration placement does.
  function fitTuple(ctx, ids) {
    const { sums, mult, tmult } = armorSums(ctx, ids);
    const cont = containersOf(ctx, ids, mult, tmult);
    // Wanted trees only first.
    const sol = solveWanted(ctx, sums, cont);
    if (!sol) return null;
    const a = judge(ctx, sums, cont, sol);
    if (a === 0) return toBuild(ctx, ids, cont, sol);
    // That placement leaves a negative skill that is not wanted, or pushes a
    // wanted skill past the limit of active skills. Fit again with every tree
    // held above its first negative step.
    const sol2 = fitDecos(ctx.jx, sums, ctx.lowAll, cont.map(c => c[1]), cont.map(c => c[2]));
    const b = sol2 ? judge(ctx, sums, cont, sol2) : 2;
    if (b === 0) return toBuild(ctx, ids, cont, sol2);
    // A set that reaches the points but loses a wanted skill to the limit is
    // still returned: the checker names the skill and the page flags it.
    if (a === 1) return toBuild(ctx, ids, cont, sol);
    return b === 1 ? toBuild(ctx, ids, cont, sol2) : null;
  }

  // Counts the totals out in full and lists the skills the way the game
  // does: every tree on a step that has a skill, highest total first (ties:
  // the lower skill id), the first MAX_ACTIVE only. Returns 0 when every
  // wanted skill is active (and, when asked, no negative one is), 1 when the
  // only fault is a wanted skill past the limit, 2 when a negative skill
  // rules the set out. The set is kept in case 1; only the one retry above
  // looks for a placement that avoids the flag.
  function judge(ctx, sums, cont, sol) {
    const full = Int32Array.from(sums);
    cont.forEach((c, k) => { for (const id of sol[k]) for (const [t, p] of ctx.data.decos[id].sk) full[t] += p * c[2]; });
    return judgeTotals(ctx, full);
  }
  function judgeTotals(ctx, full) {
    const S = ctx.data.skills, AT = S.STEP_AT, P0 = ctx.P0;
    const list = [];
    for (const key of Object.keys(S.steps)) {
      const t = Number(key), pts = full[t];
      if (pts > AT[P0 - 1] && pts < AT[P0]) continue;
      let k = -1;
      if (pts > 0) { for (let i = P0; i < AT.length; i++) if (pts >= AT[i]) k = i; }
      else { for (let i = P0 - 1; i >= 0; i--) if (pts <= AT[i]) k = i; }
      const id = S.steps[t][k];
      if (id) list.push([pts, id, t]);
    }
    if (list.length > S.MAX_ACTIVE) list.sort((a, b) => (b[0] - a[0]) || (a[1] - b[1]));
    let lost = 0;
    for (let i = 0; i < list.length; i++) {
      const counts = i < S.MAX_ACTIVE;
      if (!counts && ctx.lowWant[list[i][2]] > -Infinity) lost = 1; // a wanted skill past the limit
      if (counts && ctx.query.noNegative && list[i][0] < 0) return 2;
    }
    return lost;
  }

  // ---- extra skills ---------------------------------------------------
  // With query.extras on, the slots a finished set has left over are spent on
  // decorations that bring one more tree to its first positive skill, one
  // tree at a time, nearest first. An addition is kept only if, after it:
  //   - every wanted tree still has its points;
  //   - every skill the set already had keeps its step;
  //   - no tree drops to a negative step it was not already on;
  //   - judgeTotals() is no worse (no wanted skill pushed past the limit).
  // It changes the build in place. It is a best effort, not a search for the
  // most extra skills: guard.js checks the result like any other set.
  function extend(ctx, build) {
    const data = ctx.data, D = data.decos, S = data.skills, AT = S.STEP_AT, P0 = ctx.P0;
    const ids = {};
    for (const slot of SLOTS) ids[slot] = build.pieces[slot] ? build.pieces[slot].id : null;
    const { sums, mult, tmult } = armorSums(ctx, ids);
    const s = Int32Array.from(sums);
    const used = {};
    const size = list => list.reduce((n, id) => n + D[id].s, 0);
    const conts = []; // [the container's decoration list, free slots, times counted]
    const take = (list, total, m) => {
      for (const id of list) { for (const [t, p] of D[id].sk) s[t] += p * m; used[id] = (used[id] || 0) + 1; }
      conts.push([list, total - size(list), m]);
    };
    for (const slot of SLOTS) {
      const p = build.pieces[slot];
      if (p) take(p.decos, data.armor[slot][p.id].s, slot === "chest" ? mult : slot === "talisman" ? tmult : 1);
    }
    if (ctx.query.weaponSlots > 0) take(build.weapon.decos, ctx.query.weaponSlots, 1);
    const before = judgeTotals(ctx, s);
    const trees = Object.keys(S.steps).map(Number).filter(t => t !== S.TORSO && S.steps[t][P0]);

    for (;;) {
      if (conts.reduce((n, c) => n + c[1], 0) === 0) return build;
      // What must hold after an addition.
      const low = new Float64Array(NT).fill(-Infinity);
      for (const key of Object.keys(S.steps)) {
        const t = Number(key), v = s[t];
        if (v >= AT[P0]) { for (let i = P0; i < AT.length; i++) if (v >= AT[i]) low[t] = AT[i]; } // keeps its step
        else if (v <= AT[P0 - 1]) low[t] = v;      // already on a negative step: no lower
        else low[t] = AT[P0 - 1] + 1;              // stays off the negative steps
      }
      for (const [t, thr] of ctx.want) low[t] = Math.max(low[t], thr);
      const cands = [];
      for (const t of trees) {
        if (s[t] >= AT[P0] || !ctx.jx.byTree[t].length) continue;
        let reach = 0;
        for (const c of conts) reach += c[2] * ctx.jx.best[t][c[1]];
        if (s[t] + reach >= AT[P0]) cands.push(t);
      }
      cands.sort((x, y) => (s[y] - s[x]) || (x - y));
      let added = false;
      for (const t of cands) {
        const keep = low[t];
        low[t] = AT[P0];
        const sol = fitDecos(ctx.jx, s, low, conts.map(c => c[1]), conts.map(c => c[2]), used);
        low[t] = keep;
        if (!sol) continue;
        const next = Int32Array.from(s);
        sol.forEach((l, k) => { for (const id of l) for (const [tt, p] of D[id].sk) next[tt] += p * conts[k][2]; });
        if (judgeTotals(ctx, next) > before) continue; // it would cost a wanted skill, or show a negative one
        sol.forEach((l, k) => { for (const id of l) { conts[k][0].push(id); conts[k][1] -= D[id].s; used[id] = (used[id] || 0) + 1; } });
        s.set(next);
        added = true;
        break;
      }
      if (!added) return build;
    }
  }

  // ---- grouping -------------------------------------------------------
  function groupsFor(ctx, slot) {
    const table = ctx.data.armor[slot];
    const ids = candidates(ctx.data, ctx.query, slot);
    const map = new Map();
    for (const id of ids) {
      const a = table[id];
      const v = ctx.want.map(([t]) => { let n = 0; for (const [tt, p] of a.sk) if (tt === t) n += p; return n; });
      // Pieces alike also on Secret Arts and Talisman Boost: those decide
      // rules of the whole set.
      let sa = 0, tb = 0;
      for (const [tt, p] of a.sk) { if (tt === ctx.SA) sa += p; else if (tt === ctx.TB) tb += p; }
      const key = v.join(",") + "|" + a.s + "|" + (a.t ? 1 : 0) + "|" + sa + "|" + tb;
      let grp = map.get(key);
      if (!grp) map.set(key, grp = { v, slots: a.s, t: a.t ? 1 : 0, sa, tb, members: [] });
      grp.members.push(id);
    }
    const list = [...map.values()];
    for (const grp of list) grp.members.sort((x, y) => (table[y].d[1] - table[x].d[1]) || (x - y));
    list.sort((x, y) => (table[y.members[0]].d[1] - table[x.members[0]].d[1]) || (x.members[0] - y.members[0]));
    // A part with nothing to wear is left empty rather than ending the search.
    if (!list.length) list.push({ v: ctx.want.map(() => 0), slots: 0, t: 0, sa: 0, tb: 0, members: [null] });
    return list;
  }

  // ---- talismans ------------------------------------------------------
  // query.talismans: "none"; "slots" any talisman, for its slots alone;
  // "one" talismans with one skill; "two" any talisman a charm can give;
  // "user" only the hunter's own, query.mine = [ids] (whatever they are).
  // data.talismans (talismans.js) lists the kinds of talisman that touch the
  // wanted trees: those alike for this query — the same points on every
  // wanted tree and the same slots — are one group, as with armor, and the
  // groups come likeliest first (after "no talisman"). A group keeps its
  // first TAL_MEMBERS members: those with no other skill, then no minus
  // points, then the likeliest. A pinned talisman is the hunter's own.
  // Only the charms that can be got at the query's quest levels give
  // talismans (data.talismans.levels: each charm's made-when string), and
  // "likeliest" counts those charms alone. The hunter's own talismans are
  // theirs whatever the level.
  const TAL_MEMBERS = 30;
  function talismanGroups(ctx) {
    const q = ctx.query, T = ctx.data.armor.talisman || {};
    const vOf = a => ctx.want.map(([t]) => { let n = 0; for (const [tt, p] of a.sk) if (tt === t) n += p; return n; });
    const none = { v: ctx.want.map(() => 0), slots: 0, t: 0, members: [null] };
    const pin = q.pins ? q.pins.talisman : null;
    if (pin != null) return T[pin] ? [{ v: vOf(T[pin]), slots: T[pin].s, t: 0, members: [Number(pin)] }] : [none];
    const mode = q.talismans;
    if (!mode || mode === "none" || !ctx.data.talismans) return [none];
    const excluded = new Set(q.exclude || []);
    const owned = q.owned ? new Set(q.owned.armor.talisman || []) : null;
    const keep = id => !excluded.has("talisman-" + id) && (!owned || owned.has(id));
    if (mode === "user") {
      // The hunter's own talismans, alike ones together, in the order given.
      const map = new Map();
      for (const raw of q.mine || []) {
        const id = Number(raw), a = T[id];
        if (!a || !keep(id)) continue;
        const v = vOf(a), key = v.join(",") + "|" + a.s;
        let grp = map.get(key);
        if (!grp) map.set(key, grp = { v, slots: a.s, t: 0, members: [] });
        if (!grp.members.includes(id)) grp.members.push(id);
      }
      return [none, ...map.values()];
    }
    const open = ctx.data.talismans.levels.map(a => unlocked(a, q));
    const groups = ctx.data.talismans.groups(ctx.want.map(w => w[0]), keep, TAL_MEMBERS, mode, open);
    for (const grp of groups) grp.t = 0;
    return [none, ...groups];
  }

  // ---- the walk -------------------------------------------------------
  // Yields { groups: {slot: group} } for every combination of groups that can
  // reach every wanted skill, and `null` now and then so a caller can pause.
  function* combos(ctx, stats) {
    const W = ctx.want.length;
    const T = ctx.want.map(w => w[1]);
    const gain = c => ctx.want.map(([t]) => ctx.jx.best[t][c]);
    const gains = [gain(0), gain(1), gain(2), gain(3)];
    const G = {};
    for (const slot of OTHER) G[slot] = groupsFor(ctx, slot);
    G.chest = groupsFor(ctx, "chest");
    const TG = talismanGroups(ctx);
    // The most any talisman adds to each wanted tree, its slots included.
    const talGain = new Array(W).fill(0);
    for (const tg of TG) for (let i = 0; i < W; i++) talGain[i] = Math.max(talGain[i], tg.v[i] + gains[tg.slots][i]);

    // remSA / remTB: the most the parts still to come can add to Secret Arts
    // and Talisman Boost (chestSA / chestTB: the chest, at up to a multiplier).
    const remBest = [], remTorso = [], remSA = [], remTB = [];
    for (let d = OTHER.length; d >= 0; d--) {
      remBest[d] = new Array(W).fill(0); remTorso[d] = 0; remSA[d] = 0; remTB[d] = 0;
      if (d === OTHER.length) continue;
      let torsoHere = 0, sa = 0, tb = 0;
      for (const grp of G[OTHER[d]]) { if (grp.t) torsoHere = 1; sa = Math.max(sa, grp.sa); tb = Math.max(tb, grp.tb); }
      for (let i = 0; i < W; i++) {
        let m = -Infinity;
        for (const grp of G[OTHER[d]]) m = Math.max(m, grp.v[i] + gains[grp.slots][i]);
        remBest[d][i] = remBest[d + 1][i] + m;
      }
      remTorso[d] = remTorso[d + 1] + torsoHere;
      remSA[d] = remSA[d + 1] + sa; remTB[d] = remTB[d + 1] + tb;
    }
    const chestSA = [], chestTB = [];
    for (let m = 1; m <= 6; m++) {
      chestSA[m] = 0; chestTB[m] = 0;
      for (const grp of G.chest) { chestSA[m] = Math.max(chestSA[m], m * grp.sa); chestTB[m] = Math.max(chestTB[m], m * grp.tb); }
    }
    const chestSelfTorso = G.chest.some(grp => grp.t) ? 1 : 0;
    const chestBest = []; // [mult][i]: the most the chest can give at up to that multiplier
    for (let m = 1; m <= 6; m++) {
      chestBest[m] = new Array(W).fill(-Infinity);
      for (let i = 0; i < W; i++)
        for (const grp of G.chest) for (let k = 1; k <= m; k++)
          chestBest[m][i] = Math.max(chestBest[m][i], k * (grp.v[i] + gains[grp.slots][i]));
    }
    const weaponGain = gains[ctx.query.weaponSlots];
    const chosen = {};

    // The shared-slot bound. The bound above lets every wanted tree use every
    // slot for itself; this one makes them share. Weight tree i by
    // y_i = 1 / (the most points per slot any jewel gives it). Then no jewel
    // adds more than its own size to the weighted total of ANY subset A of
    // the wanted trees (its minus points only lower it), so a set that works
    // must have, for every A:
    //     sum over A of y_i * (armor points on i)  +  slots  >=  sum over A of y_i * T_i
    // with the chest's points and slots counted `mult` times. It is a sum of
    // the conditions "points + jewels >= threshold", so it never cuts a set
    // that works, and each part adds to it on its own.
    let share = 1; // the most wanted trees one jewel raises at once
    const seen = new Map();
    ctx.want.forEach(([t]) => { for (const j of ctx.jx.byTree[t]) seen.set(j.id, (seen.get(j.id) || 0) + 1); });
    for (const n of seen.values()) share = Math.max(share, n);
    const y = ctx.want.map(([t]) => {
      let r = 0;
      for (const j of ctx.jx.byTree[t]) r = Math.max(r, j.pts / j.s);
      return r > 0 ? 1 / (r * share) : 1;
    });
    const masks = [];
    for (let m = 1; m < (1 << W); m++) {
      let bits = 0;
      for (let i = 0; i < W; i++) if (m >> i & 1) bits++;
      if (bits >= 2 && (W <= 6 || bits === 2 || bits === W)) masks.push(m);
    }
    const M = masks.length;
    const phiOf = grp => masks.map(m => { let f = grp.slots; for (let i = 0; i < W; i++) if (m >> i & 1) f += y[i] * grp.v[i]; return f; });
    for (const slot of [...OTHER, "chest"]) for (const grp of G[slot]) grp.phi = phiOf(grp);
    for (const tg of TG) tg.phi = phiOf(tg);
    const talPhi = new Array(M).fill(-Infinity);
    for (const tg of TG) for (let a = 0; a < M; a++) talPhi[a] = Math.max(talPhi[a], tg.phi[a]);
    const tau = masks.map(m => { let f = 0; for (let i = 0; i < W; i++) if (m >> i & 1) f += y[i] * T[i]; return f - 1e-9; });
    // Under Secret Arts every tree needs 2 fewer points of its own.
    const tau2 = masks.map(m => { let f = 0; for (let i = 0; i < W; i++) if (m >> i & 1) f += y[i] * (T[i] - 2); return f - 1e-9; });
    const remPhi = [];
    for (let d = OTHER.length; d >= 0; d--) {
      remPhi[d] = new Array(M).fill(0);
      if (d === OTHER.length) continue;
      for (let a = 0; a < M; a++) {
        let m = -Infinity;
        for (const grp of G[OTHER[d]]) m = Math.max(m, grp.phi[a]);
        remPhi[d][a] = remPhi[d + 1][a] + m;
      }
    }
    const chestPhi = [];
    for (let m = 1; m <= 6; m++) {
      chestPhi[m] = new Array(M).fill(-Infinity);
      for (let a = 0; a < M; a++)
        for (const grp of G.chest) for (let k = 1; k <= m; k++) chestPhi[m][a] = Math.max(chestPhi[m][a], k * grp.phi[a]);
    }
    const weaponPhi = ctx.query.weaponSlots;

    function* rec(d, cur, torso, curPhi, curSA, curTB) {
      if (d === OTHER.length) {
        for (const cg of G.chest) {
          stats.nodes++;
          const mult = 1 + torso + cg.t;
          // The armor is chosen: Secret Arts and Talisman Boost are known.
          const [s2, tmult] = special(ctx, curSA + mult * cg.sa, curTB + mult * cg.tb);
          const need = s2 ? tau2 : tau;
          let reach = true;
          for (let a = 0; a < M; a++) if (curPhi[a] + mult * cg.phi[a] + weaponPhi + tmult * talPhi[a] < need[a]) { reach = false; break; }
          if (!reach) continue;
          const ids = { talisman: null };
          for (const slot of OTHER) ids[slot] = chosen[slot].members[0];
          ids.chest = cg.members[0];
          // fitTuple on the first members decides the whole combination when
          // negatives are not in play (all members look alike on wanted trees).
          const base = armorSums(ctx, ids).sums;
          const baseCont = containersOf(ctx, ids, mult, tmult);
          // The talisman groups, likeliest first. resultsOf() sets ctx.skip
          // once this armor has a set, and the rest are passed over: one
          // result per combination of armor, with the likeliest kind of
          // talisman that completes it (or none, when none is needed).
          const leaf = {};
          ctx.skip = false;
          for (const tg of TG) {
            if ((++stats.nodes & 1023) === 0) yield null;
            let fits = true;
            for (let a = 0; a < M; a++) if (curPhi[a] + mult * cg.phi[a] + weaponPhi + tmult * tg.phi[a] < need[a]) { fits = false; break; }
            if (!fits) continue;
            const sums = Int32Array.from(base);
            for (let i = 0; i < W; i++) sums[ctx.want[i][0]] += tmult * tg.v[i];
            const cont = tg.slots ? baseCont.concat([["talisman", tg.slots, tmult]]).sort(byContainer) : baseCont;
            if (!solveWanted(ctx, sums, cont)) continue;
            yield { leaf, groups: Object.assign({ chest: cg, talisman: tg }, chosen) };
            if (ctx.skip) break;
          }
        }
        return;
      }
      const slot = OTHER[d];
      for (const grp of G[slot]) {
        stats.nodes++;
        if ((stats.nodes & 1023) === 0) yield null;
        const ntorso = torso + grp.t;
        const mMax = Math.min(6, 1 + ntorso + remTorso[d + 1] + chestSelfTorso);
        // Could the parts still to come bring Secret Arts, or Talisman Boost?
        // If so the bounds allow for it.
        const nSA = curSA + grp.sa, nTB = curTB + grp.tb;
        const [s2, tmult] = special(ctx, nSA + remSA[d + 1] + chestSA[mMax], nTB + remTB[d + 1] + chestTB[mMax]);
        const less = s2 ? 2 : 0, need = s2 ? tau2 : tau;
        // The talisman may count twice, not must: take the better of the two
        // (they differ in sign for a pinned talisman with minus points).
        const twice = x => (tmult === 2 ? Math.max(x, 2 * x) : x);
        let ok = true;
        // cur[] is the best the chosen parts can still reach: their points
        // plus the most their own slots could add to that tree.
        const ncur = new Array(W);
        for (let i = 0; i < W; i++) {
          ncur[i] = cur[i] + grp.v[i] + gains[grp.slots][i];
          if (ncur[i] + remBest[d + 1][i] + chestBest[mMax][i] + weaponGain[i] + twice(talGain[i]) < T[i] - less) ok = false;
        }
        if (!ok) continue;
        const nphi = new Array(M);
        for (let a = 0; a < M; a++) {
          nphi[a] = curPhi[a] + grp.phi[a];
          if (nphi[a] + remPhi[d + 1][a] + chestPhi[mMax][a] + weaponPhi + twice(talPhi[a]) < need[a]) { ok = false; break; }
        }
        if (!ok) continue;
        chosen[slot] = grp;
        yield* rec(d + 1, ncur, ntorso, nphi, nSA, nTB);
      }
      chosen[slot] = undefined;
    }
    yield* rec(0, new Array(W).fill(0), 0, new Array(M).fill(0), 0, 0);
  }

  // Every concrete set of a combination, best max defence first per part.
  function* tuplesOf(combo) {
    const lists = SLOTS.map(s => combo.groups[s].members);
    const idx = lists.map(() => 0);
    for (;;) {
      const ids = {};
      SLOTS.forEach((s, i) => { ids[s] = lists[i][idx[i]]; });
      yield ids;
      let i = SLOTS.length - 1;
      while (i >= 0 && ++idx[i] === lists[i].length) idx[i--] = 0;
      if (i < 0) return;
    }
  }

  // ---- public ---------------------------------------------------------
  // One result per combination of groups: the best-defence set of it that
  // meets the query, plus the interchangeable pieces of each part. Yields
  // { build, alts } and `null` ticks.
  function* resultsOf(ctx, stats, budget) {
    // An armor combination is counted once, whatever talismans were tried:
    // 0 nothing yet, 1 every set leaves a negative skill, 2 not fully tried, 3 has a set.
    let leaf = null, state = 0;
    const close = () => { if (state === 1) stats.rejected++; else if (state === 2) stats.unresolved++; };
    for (const combo of combos(ctx, stats)) {
      if (!combo) { yield null; continue; }
      if (combo.leaf !== leaf) { close(); leaf = combo.leaf; state = 0; }
      stats.combos++;
      let build = null, tried = 0, exhausted = true;
      for (const ids of tuplesOf(combo)) {
        if (tried++ >= budget) { exhausted = false; break; }
        build = fitTuple(ctx, ids);
        if (build) break;
      }
      if (!build) {
        // Reaches the wanted points, but every set of it tried leaves a
        // negative skill.
        state = Math.max(state, exhausted ? 1 : 2);
        continue;
      }
      state = 3; ctx.skip = true;
      const alts = {};
      for (const slot of SLOTS) alts[slot] = combo.groups[slot].members.slice();
      yield { build, alts };
    }
    close();
  }

  // opts: { limit, memberBudget, perExtra, extraLimit }. Yields results and
  // `null` ticks; the stats object is filled in as it goes.
  //
  // With query.extras on, the search is thorough and slow. Before the plain
  // search, it looks for sets that give the wanted skills AND others, level by
  // level: first every other tree's first positive skill is added to the
  // wanted ones, one tree at a time, and the same exact search is run; then
  // every pair of trees whose single searches both found a set; then triples,
  // and so on up to the game's limit of active skills. (If a group of extra
  // skills fits a set, so does every smaller group of them, so a group is
  // tried only when all of those were found.) Each search that finds sets
  // keeps its first `perExtra` (fewer for larger groups). A set whose extra skill comes from the armor
  // is found this way; spare slots alone (extend) cannot find it, and it may
  // lie past the plain search's result limit. Every set of either pass still
  // has its spare slots spent by extend().
  function* search(data, query, opts, stats) {
    opts = opts || {};
    const limit = opts.limit || 300;
    const budget = opts.memberBudget || 200;
    const perExtra = opts.perExtra || 10;
    const extraLimit = opts.extraLimit || 3000;
    Object.assign(stats, { nodes: 0, combos: 0, shown: 0, rejected: 0, unresolved: 0, capped: false, extraLevel: 0 });
    if (!query.want.length) return;
    const ctx = prepare(data, query);
    const seen = new Set();
    const keyOf = build => SLOTS.map(s => (build.pieces[s] ? build.pieces[s].id : "")).join(",");
    // The same pieces with other decorations are another set in the first pass.
    const fullOf = build => keyOf(build) + "|" + SLOTS.map(s => (build.pieces[s] ? build.pieces[s].decos.slice().sort() : "")).join("/") + "/" + build.weapon.decos.slice().sort();
    const seenFull = new Set();
    let plainLimit = limit;
    if (query.extras) {
      const S = data.skills, AT = S.STEP_AT;
      const wanted = new Set(ctx.want.map(w => w[0]));
      const first = new Map(); // tree -> the points of its first positive skill
      for (const key of Object.keys(S.steps)) {
        const t = Number(key);
        if (t === S.TORSO || wanted.has(t)) continue;
        const k = AT.findIndex((x, i) => x > 0 && S.steps[t][i]);
        if (k >= 0) first.set(t, AT[k]);
      }
      const trees = [...first.keys()].sort((x, y) => x - y);
      let level = [[]], found = new Set([""]);
      const deepest = S.MAX_ACTIVE - wanted.size;
      outer:
      for (let depth = 1; depth <= deepest && level.length; depth++) {
        stats.extraLevel = depth;
        const next = [], nextFound = new Set();
        for (const group of level) {
          for (const t of trees) {
            if (group.length && t <= group[group.length - 1]) continue;
            const cand = group.concat([t]);
            // Every group one smaller must have been found.
            if (depth > 1 && cand.some((_, i) => !found.has(cand.filter((__, j) => j !== i).join(",")))) continue;
            const ctx2 = prepare(data, Object.assign({}, query, { want: query.want.concat(cand.map(x => [x, first.get(x)])) }));
            const side = { nodes: 0, combos: 0, rejected: 0, unresolved: 0 };
            let n = 0, any = false;
            for (const r of resultsOf(ctx2, side, budget)) {
              if (!r) { yield null; continue; }
              any = true;
              extend(ctx, r.build);
              const id = fullOf(r.build);
              if (!seenFull.has(id)) {
                seenFull.add(id);
                seen.add(keyOf(r.build));
                stats.shown++;
                yield r;
                if (stats.shown >= extraLimit) { stats.capped = true; stats.nodes += side.nodes; break outer; }
              }
              if (++n >= Math.max(2, Math.floor(perExtra / depth))) { stats.capped = true; break; }
            }
            stats.nodes += side.nodes;
            if (any) { next.push(cand); nextFound.add(cand.join(",")); }
          }
        }
        level = next; found = nextFound;
      }
      plainLimit = stats.shown + limit;
    }
    for (const r of resultsOf(ctx, stats, budget)) {
      if (!r) { yield null; continue; }
      const id = keyOf(r.build);
      if (seen.has(id)) continue;
      seen.add(id);
      if (query.extras) extend(ctx, r.build);
      stats.shown++;
      yield r;
      if (stats.shown >= plainLimit) { stats.capped = true; return; }
    }
  }

  // Every concrete set that meets the query (tests; small tables only).
  function* all(data, query) {
    if (!query.want.length) return;
    const ctx = prepare(data, query);
    const stats = { nodes: 0 };
    for (const combo of combos(ctx, stats)) {
      if (!combo) continue;
      for (const ids of tuplesOf(combo)) {
        const build = fitTuple(ctx, ids);
        if (build) yield query.extras ? extend(ctx, build) : build;
      }
    }
  }

  // One concrete set, as the UI needs when a piece is swapped by hand.
  function fitOne(data, query, ids) {
    const ctx = prepare(data, query);
    const build = fitTuple(ctx, ids);
    return build && query.extras ? extend(ctx, build) : build;
  }

  g.SSSearch = { search, all, fitOne, candidates, SLOTS };
})(typeof window !== "undefined" ? window : globalThis);
