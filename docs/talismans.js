// talismans.js — MHGU talismans, as the sixth part of a set.
//
// A talisman is made when a charm is appraised (or melded), by the game's
// roll at 0x14b790 (read from the Switch ROM; MHGU-Extract/charm/charm-roll.md,
// checked there by running the game's own function). For charm k (Mystery,
// Shining, Timeworn, Enduring):
//   skill 1  one row of the charm's first list, each as likely; its points
//            are any of min..max, each as likely. (No first row reaches 0
//            or below; the build checks it.)
//   skill 2  only c2 times in 100; one row of the second list; a row with
//            min <= 0 < max first flips a coin between min..0 and 1..max.
//            0 points is no skill. A second skill in the first skill's tree
//            is erased.
//   score    for each of the two rows picked, points / (the row's max / 10),
//            nothing for points below 0 or an erased skill; summed, held to
//            0..20 and cut to a whole number. Worked here in whole numbers,
//            which the notes show gives the game's row every time.
//   slots    row `score` of the charm's 21 rows: the chances in 100 of
//            0, 1, 2 and 3 slots.
//   a        the charm's made-when string (build-data.mjs): the quest levels
//            it can be got at. A talisman is searched once a charm that can
//            turn into it is available.
// A melded charm rolls the same way without the coin (the plus side only),
// so every melded talisman is also one an appraisal can give.
// The rules (data/talismans.js) are SS_TALISMAN_RULES; make() turns a set of
// rules into:
//   table        id -> a record in the shape of an armor piece, made when
//                asked for (there are millions; none is stored up front).
//                id = the slots and the two skills packed into one number,
//                skills in rising tree order.
//   chances(sk, slots)   per charm, the chance one appraisal gives exactly
//                that talisman — worked out straight from the rules. A
//                record carries the charms that can give it as `ch`; the
//                checker (engine.js) passes a talisman only if `ch` is not
//                empty. It also carries cw (the chance per charm), ca (the
//                made-when string of each charm) and a, its own made-when
//                string: available where any charm that can give it is.
//   groups(...)  for the solver: every kind of talisman that touches the
//                wanted trees, enumerated the other way round (from the
//                rows out), from the charms the caller says are available
//                alone. scripts/test-engine.mjs holds the two to each
//                other and to a plain simulation.
(function (g) {
  "use strict";
  // One row's share of the score, points / (max / 10), kept as a whole
  // number of 1/UNIT (every max up to 16 divides UNIT) so nothing is rounded.
  const UNIT = 720720;
  const part = (p, max) => (p <= 0 ? 0 : p * 10 * UNIT / max);
  const rowOf = (a, b) => { const s = Math.floor((a + b) / UNIT); return s > 20 ? 20 : s; };
  // The chance a row's points come out as p.
  const pointChance = (min, max, p) => {
    if (p < min || p > max) return 0;
    if (max > 0 && min <= 0) return p <= 0 ? 0.5 / (1 - min) : 0.5 / max;
    return 1 / (max - min + 1);
  };

  const pack = (sk, slots) => {
    const s = sk.slice().sort((x, y) => x[0] - y[0]);
    const a = s[0] || [0, -32], b = s[1] || [0, -32];
    return ((((a[0] * 64 + (a[1] + 32)) * 256 + b[0]) * 64 + (b[1] + 32)) * 4) + slots;
  };
  const unpack = id => {
    const slots = id % 4; id = Math.floor(id / 4);
    const pb = id % 64 - 32; id = Math.floor(id / 64);
    const tb = id % 256; id = Math.floor(id / 256);
    const pa = id % 64 - 32, ta = Math.floor(id / 64);
    const sk = [];
    if (ta) sk.push([ta, pa]);
    if (tb) sk.push([tb, pb]);
    return { sk, slots };
  };

  function make(rules, skills) {
    const charms = rules.charms, K = charms.length;
    const okTree = t => skills.trees[t] && t !== skills.TORSO && t !== skills.SECRET && t !== skills.BOOST;

    // ---- straight from the rules: can charm k give exactly (sk, slots)? ----
    function chanceFrom(k, sk, slots) {
      const c = charms[k];
      const gate = c.c2 / 100;
      let total = 0;
      const give = (score1, score2, p) => { total += p * c.slots[rowOf(score1, score2)][slots] / 100; };
      // The ways the second pick leaves no second skill, given the first tree.
      const noSecond = t1 => {
        let p = 1 - gate;
        for (const [t, min, max] of c.s2) p += gate / c.s2.length * (t === t1 ? 1 : pointChance(min, max, 0));
        return p;
      };
      if (sk.length === 0) {
        for (const [, min, max] of c.s1) { const p = pointChance(min, max, 0); if (p) give(0, 0, p / c.s1.length * noSecond(0)); }
      } else if (sk.length === 1) {
        const [t, pts] = sk[0];
        // as the first skill, nothing second
        for (const [t1, min, max] of c.s1) {
          if (t1 !== t) continue;
          const p = pointChance(min, max, pts);
          if (p) give(part(pts, max), 0, p / c.s1.length * noSecond(t));
        }
        // no first skill, this one second
        for (const [, min, max] of c.s1) {
          const p0 = pointChance(min, max, 0);
          if (!p0) continue;
          for (const [t2, min2, max2] of c.s2) {
            if (t2 !== t) continue;
            const p = pointChance(min2, max2, pts);
            if (p) give(0, part(pts, max2), p0 / c.s1.length * gate * p / c.s2.length);
          }
        }
      } else {
        for (const [x, y] of [[sk[0], sk[1]], [sk[1], sk[0]]]) {
          if (x[0] === y[0]) continue;
          for (const [t1, min, max] of c.s1) {
            if (t1 !== x[0]) continue;
            const p1 = pointChance(min, max, x[1]);
            if (!p1) continue;
            for (const [t2, min2, max2] of c.s2) {
              if (t2 !== y[0]) continue;
              const p2 = pointChance(min2, max2, y[1]);
              if (p2) give(part(x[1], max), part(y[1], max2), p1 / c.s1.length * gate * p2 / c.s2.length);
            }
          }
        }
      }
      return total;
    }
    const chances = (sk, slots) => charms.map((_, k) => chanceFrom(k, sk, slots));

    // ---- records ----------------------------------------------------------
    const cache = new Map();
    // A talisman is available where any charm that can give it is: the
    // lesser digit at each Village level. NEVER: at no quest level.
    const levels = charms.map(c => c.a);
    const NEVER = "c".repeat(11);
    const either = (x, y) => Array.from(x, (c, i) => (parseInt(c, 13) <= parseInt(y[i], 13) ? c : y[i])).join("");
    const levelOf = ch => ch.reduce((a, w, k) => (w > 0 ? either(a, levels[k]) : a), NEVER);
    function record(id) {
      let rec = cache.get(id);
      if (rec !== undefined) return rec || undefined;
      rec = null;
      const { sk, slots } = unpack(id);
      if (Number.isSafeInteger(id) && id >= 0 && pack(sk, slots) === id && sk.every(([t, p]) => okTree(t) && p !== 0) && (sk.length < 2 || sk[0][0] !== sk[1][0])) {
        const shown = sk.slice().sort((x, y) => (y[1] - x[1]) || (x[0] - y[0]));
        // No skill and some slots: the stand-in for "any talisman with that
        // many slots", used for its slots alone. Its chance is that of the
        // slot count.
        const standIn = !sk.length && slots > 0;
        if (standIn) ready();
        const ch = standIn ? totals.map(t => t[slots]) : chances(sk, slots);
        rec = {
          n: standIn ? "Any Talisman" : "Talisman" + (shown.length ? ": " + shown.map(([t, p]) => `${skills.trees[t]} ${p > 0 ? "+" : ""}${p}`).join(", ") : ""),
          r: 0, c: 0, g: 0, s: slots, sk, res: [0, 0, 0, 0, 0], d: [0, 0], a: levelOf(ch), v: 0, h: 0,
          ch: charms.map((c, k) => (ch[k] > 0 ? c.n : null)).filter(Boolean), // the charms that can give it
          cw: ch, ca: levels,                                                // the chance per charm; each charm's made-when string
          w: Math.max(0, ...ch),                                             // the best one's chance per appraisal
        };
      }
      if (cache.size > 200000) cache.clear();
      cache.set(id, rec);
      return rec || undefined;
    }
    const table = new Proxy({}, {
      get: (_, key) => (typeof key === "string" && /^\d+$/.test(key) ? record(Number(key)) : undefined),
      has: (_, key) => typeof key === "string" && /^\d+$/.test(key) && !!record(Number(key)),
    });

    // ---- from the rows out: every outcome of an appraisal -------------------
    // Per charm, every (row, points) of each list with its chance and its
    // share of the score.
    const lists = charms.map(c => {
      const opts = (rows, scale) => {
        const out = [];
        for (const [t, min, max] of rows) for (let p = min; p <= max; p++) out.push({ t, p, f: part(p, max), pr: scale / rows.length * pointChance(min, max, p) });
        return out;
      };
      return { one: opts(c.s1, 1), two: opts(c.s2, c.c2 / 100), none: 1 - c.c2 / 100 };
    });
    // each(k, cb): cb(sk, row, chance) for every pair of picks of charm k,
    // the game's two erasures applied. (Tests, and the totals below.)
    function each(k, cb) {
      const L = lists[k];
      for (const a of L.one) {
        const first = a.p ? [[a.t, a.p]] : [];
        if (L.none > 0) cb(first, rowOf(a.f, 0), a.pr * L.none);
        for (const b of L.two) {
          if (!b.p || (a.p && b.t === a.t)) cb(first, rowOf(a.f, 0), a.pr * b.pr);
          else cb(first.concat([[b.t, b.p]]), rowOf(a.f, b.f), a.pr * b.pr);
        }
      }
    }
    // Per charm and slot count: the chance of that many slots at all; and,
    // per slot count, the talismans to offer for their slots alone: those
    // with one skill, likeliest first. Rules small enough to list every
    // talisman (the tests' made-up ones) list them all, so nothing a charm
    // can give is out of the solver's reach there.
    const LIST_ALL = 4000;
    let totals = null, perCharm = null;
    const plains = new Map();
    function ready() {
      if (totals) return;
      totals = charms.map(() => [0, 0, 0, 0]);
      perCharm = [];
      const small = lists.reduce((n, L) => n + L.one.length * (L.two.length + 1), 0) <= LIST_ALL;
      for (let k = 0; k < K; k++) {
        const per = [new Map(), new Map(), new Map(), new Map()];
        each(k, (sk, row, pr) => {
          const ch = charms[k].slots[row];
          for (let s = 0; s < 4; s++) {
            if (!ch[s]) continue;
            const w = pr * ch[s] / 100;
            totals[k][s] += w;
            if (sk.length === 1 || small) { const id = pack(sk, s); per[s].set(id, (per[s].get(id) || 0) + w); }
          }
        });
        perCharm.push(per);
      }
    }
    // The same lists for the charms that are available (open[k]): each
    // talisman with the chance of the best of those charms.
    function plainOf(open) {
      const key = open.map(x => (x ? 1 : 0)).join("");
      let plain = plains.get(key);
      if (plain) return plain;
      const best = [new Map(), new Map(), new Map(), new Map()];
      for (let k = 0; k < K; k++) {
        if (!open[k]) continue;
        for (let s = 0; s < 4; s++) for (const [id, w] of perCharm[k][s]) if (w > (best[s].get(id) || 0)) best[s].set(id, w);
      }
      // one skill before two, no minus points before some, then the likeliest
      const rank = sk => (sk.length > 1 ? 2 : 0) + (sk.some(x => x[1] < 0) ? 1 : 0);
      plain = best.map(m => [...m].map(([id, w]) => { const sk = unpack(id).sk; return { id, ts: sk.map(x => x[0]), rank: rank(sk), w }; })
        .sort((x, y) => (x.rank - y.rank) || (y.w - x.w) || (x.id - y.id)));
      plains.set(key, plain);
      return plain;
    }

    // groups(wantTrees, keep): for the solver. wantTrees: the wanted tree
    // ids in the query's order. Returns the kinds of talisman a charm can
    // give, alike on the wanted trees and in slots:
    //   { v: [points per wanted tree], slots, w, members: [ids] }
    // w is the chance one appraisal of the best charm for that kind gives one
    // of it. Members: those with no other skill first, then no minus points,
    // then the likeliest; at most `cap`. keep(id) -> false leaves a talisman
    // out. Kinds that touch no wanted tree are one group per slot count.
    // mode: "slots" only the stand-ins for any talisman with 1, 2 or 3
    // slots; "one" those and talismans with a single skill; "two" (or none
    // given) every talisman.
    // open: per charm, whether it can be got at the query's quest levels
    // (none given: every charm). Only those charms give talismans here, and
    // only their chances are counted.
    function groups(wantTrees, keep, cap, mode, open) {
      ready();
      if (!open) open = charms.map(() => true);
      const plain = plainOf(open);
      const bestOf = wk => { let w = 0; for (let k = 0; k < K; k++) if (open[k] && wk[k] > w) w = wk[k]; return w; };
      const W = wantTrees.length;
      const index = new Map(wantTrees.map((t, i) => [t, i]));
      const map = new Map(); // key -> { v, slots, wk: [per charm], simple: Map(id -> [per charm]), fill: [] }
      const touched = charms.map(() => [0, 0, 0, 0]);
      const FILL = 8;
      const groupOf = (i1, p1, i2, p2, s) => {
        if (i2 >= 0 && (i1 < 0 || i2 < i1)) { const i = i1, p = p1; i1 = i2; p1 = p2; i2 = i; p2 = p; }
        const key = (((i1 * 64 + p1 + 32) * 4096 + (i2 < 0 ? 0 : i2 * 64 + p2 + 32 + 1)) * 4) + s;
        let grp = map.get(key);
        if (!grp) {
          const v = new Array(W).fill(0);
          v[i1] += p1; if (i2 >= 0) v[i2] += p2;
          map.set(key, grp = { v, slots: s, wk: new Array(K).fill(0), simple: new Map(), fill: [] });
        }
        return grp;
      };
      // One outcome that touches a wanted tree: its wanted skills (i, p),
      // its filler skill if any (ft, fp), its slot row and its chance.
      const add = (k, i1, p1, i2, p2, ft, fp, row, pr) => {
        if (!(pr > 0)) return; // an outcome that never happens (a second skill that always comes, say)
        const ch = charms[k].slots[row];
        for (let s = 0; s < 4; s++) {
          if (!ch[s]) continue;
          const w = pr * ch[s] / 100;
          touched[k][s] += w;
          const grp = groupOf(i1, p1, i2, p2, s);
          grp.wk[k] += w;
          const sk = [[wantTrees[i1], p1]];
          if (i2 >= 0) sk.push([wantTrees[i2], p2]);
          if (ft) {
            // a filler: kept only while it is among the group's likeliest
            const minus = fp < 0 ? 1 : 0;
            const f = grp.fill;
            if (f.length < FILL * 2 || w > f[f.length - 1].w || minus < f[f.length - 1].minus) {
              sk.push([ft, fp]);
              const id = pack(sk, s);
              const old = f.find(x => x.id === id);
              if (old) old.w = Math.max(old.w, w);
              else f.push({ id, w, minus });
              f.sort((x, y) => (x.minus - y.minus) || (y.w - x.w) || (x.id - y.id));
              if (f.length > FILL * 2) f.length = FILL * 2;
            }
          } else {
            const id = pack(sk, s);
            let e = grp.simple.get(id);
            if (!e) grp.simple.set(id, e = new Array(K).fill(0));
            e[k] += w;
          }
        }
      };
      for (let k = 0; k < K; k++) {
        if (!open[k]) continue;
        const L = lists[k];
        // The second pick, sorted out for this query: what leaves no second
        // skill; the wanted rows; the others (fillers) merged by score share
        // and sign, a few of the likeliest kept as examples.
        let nothing2 = L.none;
        const want2 = [], fill2 = new Map(), sameTree = new Map();
        for (const b of L.two) {
          if (!b.p) { nothing2 += b.pr; continue; }
          sameTree.set(b.t, (sameTree.get(b.t) || 0) + b.pr);
          if (index.has(b.t)) { want2.push(b); continue; }
          const key = b.f * 2 + (b.p < 0 ? 1 : 0);
          let e = fill2.get(key);
          if (!e) fill2.set(key, e = { f: b.f, pr: 0, reps: [] });
          e.pr += b.pr;
          if (e.reps.length < FILL || b.pr > e.reps[e.reps.length - 1].pr) { e.reps.push(b); e.reps.sort((x, y) => y.pr - x.pr); if (e.reps.length > FILL) e.reps.length = FILL; }
        }
        let nothing1 = 0;
        const fill1 = new Map();
        for (const a of L.one) {
          if (!a.p) { nothing1 += a.pr; continue; }
          const i = index.has(a.t) ? index.get(a.t) : -1;
          if (i >= 0) {
            // a wanted first skill: alone, with a wanted second, with a filler
            add(k, i, a.p, -1, 0, 0, 0, rowOf(a.f, 0), a.pr * (nothing2 + (sameTree.get(a.t) || 0)));
            for (const b of want2) if (b.t !== a.t) add(k, i, a.p, index.get(b.t), b.p, 0, 0, rowOf(a.f, b.f), a.pr * b.pr);
            // every filler of a share counts toward the group; the examples are members
            for (const e of fill2.values()) {
              const row = rowOf(a.f, e.f);
              const rest = e.pr - e.reps.reduce((n, b) => n + b.pr, 0);
              for (const b of e.reps) add(k, i, a.p, -1, 0, b.t, b.p, row, a.pr * b.pr);
              if (rest > 0) weigh(k, i, a.p, row, a.pr * rest);
            }
            continue;
          }
          const key = a.f * 2 + (a.p < 0 ? 1 : 0);
          let e = fill1.get(key);
          if (!e) fill1.set(key, e = { f: a.f, pr: 0, reps: [] });
          e.pr += a.pr;
          // a filler first skill never shares the second skill's tree here: that one is wanted
          if (e.reps.length < FILL || a.pr > e.reps[e.reps.length - 1].pr) { e.reps.push(a); e.reps.sort((x, y) => y.pr - x.pr); if (e.reps.length > FILL) e.reps.length = FILL; }
        }
        for (const b of want2) {
          const i = index.get(b.t);
          if (nothing1) add(k, i, b.p, -1, 0, 0, 0, rowOf(0, b.f), nothing1 * b.pr);
          for (const e of fill1.values()) {
            const row = rowOf(e.f, b.f);
            const rest = e.pr - e.reps.reduce((n, a) => n + a.pr, 0);
            for (const a of e.reps) add(k, i, b.p, -1, 0, a.t, a.p, row, a.pr * b.pr);
            if (rest > 0) weigh(k, i, b.p, row, rest * b.pr);
          }
        }
      }
      // Fillers past the examples: their chance still counts for the group.
      function weigh(k, i, p, row, pr) {
        const ch = charms[k].slots[row];
        for (let s = 0; s < 4; s++) {
          if (!ch[s]) continue;
          const w = pr * ch[s] / 100;
          touched[k][s] += w;
          groupOf(i, p, -1, 0, s).wk[k] += w;
        }
      }
      const out = [];
      const single = mode === "one";
      for (let s = 1; s < 4; s++) {
        const w = bestOf(totals.map(t => t[s])), id = pack([], s);
        if (w > 0 && (!keep || keep(id))) out.push({ v: new Array(W).fill(0), slots: s, w, members: [id] });
      }
      if (mode !== "slots") for (const grp of map.values()) {
        let simple = [...grp.simple].map(([id, wk]) => ({ id, w: bestOf(wk) })).sort((x, y) => (y.w - x.w) || (x.id - y.id));
        if (single) simple = simple.filter(e => unpack(e.id).sk.length === 1);
        const members = (single ? simple : simple.concat(grp.fill)).map(e => e.id).filter(id => !keep || keep(id)).slice(0, cap);
        if (members.length) out.push({ v: grp.v, slots: grp.slots, w: single ? simple[0].w : bestOf(grp.wk), members });
      }
      if (mode !== "slots") for (let s = 0; s < 4; s++) {
        const members = [];
        for (const e of plain[s]) {
          if (single && e.ts.length !== 1) continue;
          if (e.ts.some(t => index.has(t)) || (keep && !keep(e.id))) continue;
          members.push(e.id);
          if (members.length >= cap) break;
        }
        let w = 0;
        for (let k = 0; k < K; k++) if (open[k]) w = Math.max(w, totals[k][s] - touched[k][s]);
        if (members.length) out.push({ v: new Array(W).fill(0), slots: s, w, members });
      }
      out.sort((x, y) => (y.w - x.w) || (x.members[0] - y.members[0]));
      return out;
    }

    // The trees a talisman can carry and the range of points on each, over
    // every charm and both lists (for entering a hunter's own talisman).
    const range = {};
    for (const c of charms) for (const [t, min, max] of c.s1.concat(c.s2)) {
      const r = range[t] || (range[t] = [min, max]);
      r[0] = Math.min(r[0], min); r[1] = Math.max(r[1], max);
    }
    return { table, record, chances, groups, each, pack, unpack, range, charms: charms.map(c => c.n), levels };
  }

  g.SSTalisman = { make };
  if (g.SS_TALISMAN_RULES && g.SS_SKILLS && g.SS_ARMOR) {
    g.SS_TALISMANS = make(g.SS_TALISMAN_RULES, g.SS_SKILLS);
    g.SS_ARMOR.talisman = g.SS_TALISMANS.table;
  }
})(typeof window !== "undefined" ? window : globalThis);
