// app.js — the page. The search itself runs in search-worker.js; every set
// that reaches this file has already passed the checker (guard.js).
(function () {
  "use strict";

  const DATA = { armor: window.SS_ARMOR, decos: window.SS_DECOS, skills: window.SS_SKILLS, talismans: window.SS_TALISMANS };
  const TAL = DATA.talismans;
  const S = DATA.skills;
  const SLOTS = window.SSEngine.SLOTS;
  const KIND = { head: "Head", chest: "Chest", arms: "Arms", waist: "Waist", legs: "Legs", talisman: "Talisman", weapon: "Weapon" };
  const ICON = { head: "head", chest: "body", arms: "arms", waist: "waist", legs: "legs" };
  const RES = ["Fire", "Water", "Thunder", "Ice", "Dragon"];
  const star = n => n + "\u2605";
  // Quest levels as the game counts them: the Village 1-10 stars; the Hub
  // 1-7 stars, then G1-G4 (levels 8-11).
  const VILLAGE = ["None", ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(star)];
  const PORT = ["None", ...[1, 2, 3, 4, 5, 6, 7].map(star), ...[1, 2, 3, 4].map(n => "G" + star(n))];
  // Which talismans a search may use.
  const TAL_MODES = [["none", "None"], ["slots", "Slotted"], ["one", "1-Skill"], ["two", "2-Skill"], ["user", "User"]];
  const LIMIT = 300;
  const STORE = "mhgu-set-finder-query";
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // ---- state ----------------------------------------------------------
  const state = {
    cls: 1, gender: 1, weaponSlots: 0, village: 10, port: 11, uncraftable: true, talismans: "one", noNegative: true, extras: true,
    mine: [],          // the hunter's own talismans (ids), for the User choice
    want: [],          // [[tree, threshold]]
    pins: {},          // slot -> id
    exclude: [],       // "slot-id"
    sort: "def",
    mats: true,        // show the Materials list on each result
  };
  let results = [], stats = null, running = false, ranQuery = null;
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    if (saved) for (const k of ["cls", "gender", "weaponSlots", "village", "port", "uncraftable", "talismans", "mine", "noNegative", "extras", "want", "pins", "exclude", "sort", "mats"]) if (saved[k] != null) state[k] = saved[k];
    state.uncraftable = state.uncraftable !== false; // a query saved before the option: on
    if (!TAL_MODES.some(m => m[0] === state.talismans)) state.talismans = "two";
    state.mine = (Array.isArray(state.mine) ? state.mine : []).filter(id => DATA.armor.talisman[id]);
    state.want = state.want.filter(([t, thr]) => (S.active[t] || []).some(l => l[0] === thr && thr > 0)).slice(0, S.MAX_ACTIVE);
    for (const slot of Object.keys(state.pins)) if (!DATA.armor[slot] || !DATA.armor[slot][state.pins[slot]]) delete state.pins[slot];
    state.exclude = state.exclude.filter(k => { const [s, id] = k.split("-"); return DATA.armor[s] && DATA.armor[s][id]; });
  } catch { /* a damaged entry is ignored */ }
  const remember = () => {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage may be off */ }
  };

  // Every positive skill: { tree, thr, name }.
  const SKILLS = [];
  for (const t of Object.keys(S.active)) for (const [thr, name] of S.active[t]) if (thr > 0) SKILLS.push({ tree: Number(t), thr, name });
  SKILLS.sort((a, b) => a.name.localeCompare(b.name));
  const skillName = (tree, thr) => (S.active[tree].find(l => l[0] === thr) || [0, "?"])[1];


  // Drop-downs can be stepped through without opening them: with the cursor
  // over one, the mouse wheel moves to the next choice (the page does not
  // scroll meanwhile). The arrow keys do the same for a focused one; a list
  // that is redrawn after a change keeps its focus, so that can go on.
  document.addEventListener("wheel", e => {
    const sel = e.target;
    if (!(sel instanceof HTMLSelectElement) || sel.disabled) return;
    e.preventDefault();
    const dir = e.deltaY > 0 ? 1 : -1;
    let i = sel.selectedIndex + dir;
    while (i >= 0 && i < sel.options.length && sel.options[i].disabled) i += dir;
    if (i < 0 || i >= sel.options.length) return;
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }, { passive: false });
  // Redraw a box of drop-downs and give the focus back to the one that had it.
  function keepFocus(box, redraw) {
    const at = [...box.querySelectorAll("select")].indexOf(document.activeElement);
    redraw();
    if (at >= 0) { const again = box.querySelectorAll("select")[at]; if (again && !again.disabled) again.focus(); }
  }

  function toast(msg) {
    const t = $("toast");
    t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add("hidden"), 3200);
  }

  // ---- the query ------------------------------------------------------
  function query() {
    return {
      want: state.want.map(w => w.slice()), cls: state.cls, gender: state.gender, weaponSlots: state.weaponSlots,
      village: state.village, port: state.port, uncraftable: state.uncraftable, talismans: state.talismans, mine: state.talismans === "user" ? state.mine.slice() : [], noNegative: state.noNegative, extras: state.extras, pins: Object.assign({}, state.pins), exclude: state.exclude.slice(),
      owned: null,
    };
  }
  const fitsHunter = a => (!a.c || a.c === state.cls) && (!a.g || a.g === state.gender);

  function seg(id, options, get, set) {
    const box = $(id);
    box.textContent = "";
    for (const [value, label] of options) {
      const b = el("button", get() === value ? "active" : "", label);
      b.type = "button";
      b.onclick = () => { set(value); changed(); };
      box.appendChild(b);
    }
  }

  // A quest-level limit: one option per star level.
  function levels(id, labels, get, set) {
    const box = $(id);
    box.textContent = "";
    labels.forEach((label, i) => { const o = el("option", "", label); o.value = i; box.appendChild(o); });
    box.value = String(get());
    box.onchange = () => { set(Number(box.value)); changed(); };
  }

  function renderQuery() {
    seg("clsSeg", [[1, "Blademaster"], [2, "Gunner"]], () => state.cls, v => { state.cls = v; dropMisfits(); });
    seg("genderSeg", [[1, "Male"], [2, "Female"]], () => state.gender, v => { state.gender = v; dropMisfits(); });
    seg("slotSeg", [[0, "0"], [1, "1"], [2, "2"], [3, "3"]], () => state.weaponSlots, v => { state.weaponSlots = v; });
    levels("villageSel", VILLAGE, () => state.village, v => { state.village = v; });
    levels("portSel", PORT, () => state.port, v => { state.port = v; });
    // Armor with no recipe (not made at the smithy): searched or left out.
    seg("uncraftSeg", [[true, "Yes"], [false, "No"]], () => state.uncraftable, v => { state.uncraftable = v; });
    {
      const box = $("talSel");
      box.textContent = "";
      for (const [v, label] of TAL_MODES) { const o = el("option", "", label); o.value = v; box.appendChild(o); }
      box.value = state.talismans;
      box.onchange = () => { state.talismans = box.value; keepFocus(box.parentNode, changed); };
    }
    // The hunter's own talismans are entered and listed in their own window.
    seg("negSeg", [[false, "Yes"], [true, "No"]], () => state.noNegative, v => { state.noNegative = v; });
    seg("extraSeg", [[true, "Yes"], [false, "No"]], () => state.extras, v => { state.extras = v; });
    // Display only: the results on screen are kept and nothing is searched again.
    {
      const box = $("matsSeg");
      box.textContent = "";
      for (const [value, label] of [[true, "Yes"], [false, "No"]]) {
        const b = el("button", state.mats === value ? "active" : "", label);
        b.type = "button";
        b.onclick = () => { state.mats = value; remember(); renderQuery(); showMats(); };
        box.appendChild(b);
      }
    }

    // One dropdown per chosen skill and one blank one to add another. A tree
    // chosen in one is greyed out in the others.
    const want = $("wantList");
    want.textContent = "";
    for (let i = 0; i <= state.want.length; i++) {
      const mine = state.want[i] || null;
      const sel = el("select", "q-select skill-select");
      const none = el("option", "", "-None-");
      none.value = "";
      sel.appendChild(none);
      for (const sk of SKILLS) {
        const o = el("option", "", sk.name);
        o.value = sk.tree + ":" + sk.thr;
        o.title = `${S.trees[sk.tree]} ${sk.thr}`;
        if (!(mine && mine[0] === sk.tree) && state.want.some(w => w[0] === sk.tree)) o.disabled = true;
        sel.appendChild(o);
      }
      sel.value = mine ? mine[0] + ":" + mine[1] : "";
      sel.onchange = () => {
        const next = [];
        for (const x of want.querySelectorAll("select")) if (x.value) next.push(x.value.split(":").map(Number));
        state.want = next;
        keepFocus(want, changed);
      };
      want.appendChild(sel);
    }

    const pins = $("pinList");
    pins.textContent = "";
    const pinned = Object.keys(state.pins), list = el("div", "q-list");
    for (const slot of SLOTS) if (state.pins[slot] != null) {
      const a = DATA.armor[slot][state.pins[slot]];
      const chip = el("span", "q-chip");
      chip.title = "Remove the pin";
      chip.append(el("span", "sub", "Pinned"), el("span", "", a.n), el("span", "x", "×"));
      chip.onclick = () => { delete state.pins[slot]; changed(); };
      list.appendChild(chip);
    }
    for (const key of state.exclude) {
      const [slot, id] = key.split("-");
      const chip = el("span", "q-chip");
      chip.title = "Stop excluding";
      chip.append(el("span", "sub", "Excluded"), el("span", "", DATA.armor[slot][id].n), el("span", "x", "×"));
      chip.onclick = () => { state.exclude = state.exclude.filter(k => k !== key); changed(); };
      list.appendChild(chip);
    }
    if (pinned.length || state.exclude.length) pins.appendChild(list);
    else pins.appendChild(el("div", "q-empty", "No pieces pinned or excluded."));

    $("searchBtn").disabled = !state.want.length;
    $("quickBtn").disabled = !state.want.length;
  }

  // A pin or exclusion that the new class or gender cannot wear is dropped.
  function dropMisfits() {
    for (const slot of Object.keys(state.pins)) if (!fitsHunter(DATA.armor[slot][state.pins[slot]])) delete state.pins[slot];
  }
  function changed() { remember(); renderQuery(); renderStatus(); }

  // ---- picker modal (pieces by part) --------------
  const picker = { modal: $("pickerModal"), title: $("pickerTitle"), filters: $("pickerFilters"), list: $("pickerList") };
  const closePicker = () => { picker.modal.classList.add("hidden"); picker.list.classList.remove("fixed"); };
  $("pickerCancel").onclick = closePicker;
  picker.modal.addEventListener("mousedown", e => { if (e.target === picker.modal) closePicker(); });

  function row(name, sub, right, onPick, icon) {
    const r = el("div", "picker-row");
    if (icon) { const i = el("img", "pr-icon"); i.src = icon; i.alt = ""; r.appendChild(i); }
    const main = el("div", "pr-main");
    main.appendChild(el("div", "pr-name", name));
    if (sub) main.appendChild(el("div", "pr-sub", sub));
    r.appendChild(main);
    if (right) { const rr = el("div", "pr-right"); rr.append(...right); r.appendChild(rr); }
    r.onclick = onPick;
    return r;
  }

  const slotsText = n => "O".repeat(n) + "-".repeat(3 - n);
  const skillsText = a => a.t ? "Torso Up" : a.sk.map(([t, p]) => `${S.trees[t]} ${p > 0 ? "+" : ""}${p}`).join(", ");
  const iconFor = (slot, a) => (ICON[slot] ? `assets/icons/icon_armor_${ICON[slot]}_r${a.r > 10 ? "X" : a.r}.png` : "assets/icons/icon_talisman.png");
  // The charms that can give a talisman.
  const charmsText = a => (a.ch.length ? a.ch.join(", ") : "No charm gives this talisman.");

  // A hunter's own talisman is entered, not picked from a list (there are
  // millions): up to two skills with their points, and the slots. The row
  // under the form is the talisman as entered; clicking it adds or pins it.
  // Only a talisman some charm can give is accepted.
  const own = { t1: 0, p1: 0, t2: 0, p2: 0, slots: 0 };
  const TAL_TREES = Object.keys(TAL.range).map(Number).sort((a, b) => S.trees[a].localeCompare(S.trees[b]));
  function talismanForm(box, onPick, stay) {
    box.textContent = "";
    const form = el("div", "tal-form");
    const line = (label, tk, pk) => {
      const r = el("div", "q-row");
      r.appendChild(el("span", "q-label", label));
      const tree = el("select", "q-select skill-select");
      const none = el("option", "", "-None-"); none.value = "0"; tree.appendChild(none);
      for (const t of TAL_TREES) { const o = el("option", "", S.trees[t]); o.value = t; if (t === own[tk === "t1" ? "t2" : "t1"]) o.disabled = true; tree.appendChild(o); }
      tree.value = String(own[tk]);
      const pts = el("select", "q-select");
      if (own[tk]) {
        const [min, max] = TAL.range[own[tk]];
        for (let p = max; p >= min; p--) if (p) { const o = el("option", "", (p > 0 ? "+" : "") + p); o.value = p; pts.appendChild(o); }
        if (!own[pk] || own[pk] < min || own[pk] > max) own[pk] = max > 0 ? Math.max(1, min) : max;
        pts.value = String(own[pk]);
      } else { pts.disabled = true; own[pk] = 0; }
      tree.onchange = () => { own[tk] = Number(tree.value); own[pk] = 0; keepFocus(box, () => talismanForm(box, onPick, stay)); };
      pts.onchange = () => { own[pk] = Number(pts.value); keepFocus(box, () => talismanForm(box, onPick, stay)); };
      r.append(tree, pts);
      form.appendChild(r);
    };
    line("Skill 1", "t1", "p1");
    line("Skill 2", "t2", "p2");
    {
      const r = el("div", "q-row");
      r.appendChild(el("span", "q-label", "Slots"));
      const s = el("span", "seg");
      for (let n = 0; n <= 3; n++) { const b = el("button", own.slots === n ? "active" : "", String(n)); b.type = "button"; b.onclick = () => { own.slots = n; talismanForm(box, onPick, stay); }; s.appendChild(b); }
      r.appendChild(s);
      form.appendChild(r);
    }
    box.appendChild(form);
    const sk = [];
    if (own.t1) sk.push([own.t1, own.p1]);
    if (own.t2) sk.push([own.t2, own.p2]);
    const id = TAL.pack(sk, own.slots), a = DATA.armor.talisman[id];
    if (!a || !sk.length) box.appendChild(el("div", "picker-note", "Choose a skill."));
    else if (!a.ch.length) box.appendChild(el("div", "picker-note bad", `${a.n.replace(/^Talisman: /, "")} ${slotsText(a.s)}: no charm gives this talisman.`));
    else box.appendChild(row(a.n, charmsText(a), [el("span", "pr-slots", slotsText(a.s))], () => { onPick("talisman", id); if (!stay) closePicker(); }, iconFor("talisman", a)));
  }

  // mode "pin" | "exclude"; onlyIds (optional) restricts to the given ids of one part.
  function browsePieces(mode, fixedSlot, onlyIds, onPick) {
    let slot = fixedSlot || "head", text = "";
    picker.title.textContent = mode === "pin" ? "Pin a piece" : mode === "exclude" ? "Exclude a piece" : "Pieces alike for this search";
    const draw = () => {
      picker.filters.textContent = "";
      const entering = slot === "talisman" && !onlyIds; // the hunter's own talisman is entered, not listed
      const box = el("input"); box.type = "text"; box.placeholder = "Search by name or skill…"; box.value = text;
      box.oninput = () => { text = box.value; list(); };
      if (!entering) picker.filters.appendChild(box);
      if (!fixedSlot) for (const s of SLOTS) {
        if (s === "talisman" && mode !== "pin") continue; // only a pin names a talisman
        const b = el("button", "nav-btn" + (slot === s ? " active" : ""), KIND[s]);
        b.onclick = () => { slot = s; draw(); };
        picker.filters.appendChild(b);
      }
      list();
    };
    const list = () => {
      picker.list.textContent = "";
      if (slot === "talisman" && !onlyIds) { talismanForm(picker.list, onPick); return; }
      const q = text.trim().toLowerCase();
      const ids = (onlyIds || Object.keys(DATA.armor[slot]).map(Number)).filter(id => id != null);
      const rows = [];
      for (const id of ids) {
        const a = DATA.armor[slot][id];
        if (!fitsHunter(a)) continue;
        const sk = skillsText(a);
        if (q && !a.n.toLowerCase().includes(q) && !sk.toLowerCase().includes(q)) continue;
        rows.push([id, a, sk]);
      }
      if (slot === "talisman") rows.sort((x, y) => (y[1].w - x[1].w) || (x[0] - y[0])); // likeliest first
      else rows.sort((x, y) => (y[1].r - x[1].r) || x[1].n.localeCompare(y[1].n));
      for (const [id, a, sk] of rows.slice(0, 400)) {
        const right = slot === "talisman" ? [el("span", "pr-slots", slotsText(a.s))]
          : [el("span", "pr-slots", slotsText(a.s)), el("span", "", `Def ${a.d[0]}–${a.d[1]}`), el("span", `rarity-badge rarity-${Math.min(a.r, 10)}`, `R${a.r}`)];
        picker.list.appendChild(row(a.n, slot === "talisman" ? charmsText(a) : sk || "No skill points", right, () => { onPick(slot, id); closePicker(); }, iconFor(slot, a)));
      }
      if (rows.length > 400) picker.list.appendChild(el("div", "picker-note", `${rows.length - 400} more — narrow the search.`));
      if (!rows.length) picker.list.appendChild(el("div", "picker-note", "No piece matches."));
    };
    draw();
    picker.modal.classList.remove("hidden");
  }

  // The hunter's own talismans: one tab to enter them, one to see and remove them.
  function openMine(tab) {
    picker.title.textContent = "Talisman Entry";
    picker.list.classList.add("fixed"); // one size for both tabs; a long list scrolls
    picker.filters.textContent = "";
    for (const [key, label] of [["add", "Add a Talisman"], ["list", `User Talismans (${state.mine.length})`]]) {
      const b = el("button", "nav-btn" + (tab === key ? " active" : ""), label);
      b.onclick = () => openMine(key);
      picker.filters.appendChild(b);
    }
    picker.list.textContent = "";
    if (tab === "add") {
      // Adding keeps the window open, so several can be entered in a row.
      talismanForm(picker.list, (slot, id) => {
        if (state.mine.includes(id)) toast(`${DATA.armor.talisman[id].n} is already entered.`);
        else { state.mine.push(id); toast(`${DATA.armor.talisman[id].n} added.`); }
        changed();
        openMine("add");
      }, true);
    } else {
      for (const id of state.mine) {
        const a = DATA.armor.talisman[id];
        const x = el("span", "x", "×");
        const r = row(a.n, charmsText(a), [el("span", "pr-slots", slotsText(a.s)), x], () => { state.mine = state.mine.filter(v => v !== id); changed(); openMine("list"); }, iconFor("talisman", a));
        r.title = "Remove this talisman";
        picker.list.appendChild(r);
      }
      if (!state.mine.length) picker.list.appendChild(el("div", "picker-note", "No talismans entered."));
    }
    picker.modal.classList.remove("hidden");
  }
  $("mineBtn").onclick = () => openMine("list");
  $("pinBtn").onclick = () => browsePieces("pin", null, null, (slot, id) => { state.pins[slot] = id; state.exclude = state.exclude.filter(k => k !== `${slot}-${id}`); changed(); });
  $("excludeBtn").onclick = () => browsePieces("exclude", null, null, (slot, id) => {
    const key = `${slot}-${id}`;
    if (!state.exclude.includes(key)) state.exclude.push(key);
    if (state.pins[slot] === id) delete state.pins[slot];
    changed();
  });

  // ---- searching ------------------------------------------------------
  let worker = null;
  let extraMore = 0; // sets the Extra Skills search finds that are not in this list (0 until counted)
  function startWorker() {
    worker = new Worker("search-worker.js?v=3");
    worker.onmessage = e => {
      const msg = e.data;
      if (msg.type === "count") { if (!running) { const have = new Set(results.map(r => SSGuard.keyOf(r.build))); extraMore = msg.keys.filter(k => !have.has(k)).length; renderStatus(); } return; }
      stats = msg.stats;
      if (msg.type === "results") { for (const r of msg.items) results.push(r); renderSoon(); }
      if (msg.type === "done") {
        running = false; renderResults();
        // Count, in the background, the sets the Extra Skills search finds
        // that are not in this list.
        if (!ranQuery.extras && !quick) worker.postMessage({ type: "count", query: Object.assign({}, ranQuery, { extras: true }), limit: LIMIT });
      }
      renderStatus();
    };
    worker.onerror = e => { running = false; toast("The search stopped on an error: " + e.message); renderStatus(); };
  }
  // Quick Search: the plain search only, and its first QUICK_LIMIT sets.
  // Negative skills are allowed (ruling them out is the slow part) and the
  // Extra Skills search is not run, whatever the two switches say; the lines
  // about more sets do not show.
  const QUICK_LIMIT = 100;
  let quick = false;
  const asRun = q => (quick ? Object.assign(q, { noNegative: false, extras: false }) : q);
  function search(isQuick) {
    if (!state.want.length) return;
    quick = isQuick === true;
    if (!worker) startWorker();
    results = []; stats = null; running = true; extraName = ""; extraMore = 0;
    ranQuery = asRun(query());
    worker.postMessage({ type: "run", query: ranQuery, limit: quick ? QUICK_LIMIT : LIMIT });
    renderResults(); renderStatus();
  }
  function stop() {
    if (!running) return;
    worker.postMessage({ type: "stop" });
    running = false;
    if (stats) stats.stopped = true;
    renderStatus();
  }
  $("searchBtn").onclick = () => search(false);
  $("quickBtn").onclick = () => search(true);
  $("stopBtn").onclick = stop;

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function renderStatus() {
    const s = $("status");
    s.textContent = "";
    $("stopBtn").disabled = !running;
    if (!ranQuery) { s.textContent = state.want.length ? "Ready to search." : "Choose at least one skill."; return; }
    const st = stats || {};
    const parts = [];
    if (running) parts.push(`Searching… ${results.length} found so far.`);
    else if (st.stopped) parts.push(`Stopped. ${results.length} sets found before the stop; there may be more.`);
    else if (st.capped) parts.push(`${results.length} sets found; there are more.`);
    else parts.push(results.length ? `${results.length} set${results.length === 1 ? "" : "s"} found.` : "No set gives those skills.");
    if (extraName) parts.push(`${visible().length} with ${extraName}.`);
    if (visible().length > LIMIT) parts.push(`The first ${LIMIT} by the chosen sort are listed.`);
    s.appendChild(el("span", "", parts.join(" ")));
    const note = (cls, text) => { s.append(" ", el("span", cls, text)); };
    const flagged = results.filter(r => r.limited && r.limited.length).length;
    if (flagged) note("warn", `${flagged} of them ${flagged === 1 ? "has" : "have"} more skills than the game activates, so a wanted skill does not activate; ${flagged === 1 ? "it is" : "they are"} marked and listed last.`);
    if (st.dropped) note("bad", `${st.dropped} set${st.dropped === 1 ? "" : "s"} failed the second check and ${st.dropped === 1 ? "was" : "were"} not shown.`);
    if (!running && !same(ranQuery, asRun(query()))) note("warn", "The search settings have changed since this list was made.");
    // Known once the background count is in.
    if (!running && !st.stopped && !ranQuery.extras && extraMore > 0) s.appendChild(el("div", "good", `Enable Display Sets with Extra Skills for ${extraMore} more set${extraMore === 1 ? "" : "s"}`));
    if (st.rejected && !quick) { const more = el("div", "bad", `Enable Display Sets with Negative Skills for ${st.rejected} more set${st.rejected === 1 ? "" : "s"}`); s.appendChild(more); } // on its own line, below the rest
  }

  // ---- results --------------------------------------------------------
  const SORTS = {
    def: ["Max defense", r => r.check.defense[1]],
    base: ["Base defense", r => r.check.defense[0]],
    spare: ["Spare slots", r => r.check.spare],
    // Positive skills the set activates beyond the ones asked for.
    extra: ["Extra skills", r => r.check.active.filter(a => !a.negative && !ranQuery.want.some(w => w[0] === a.tree)).length],
    r0: ["Fire Res", r => r.check.res[0]], r1: ["Water Res", r => r.check.res[1]], r2: ["Thunder Res", r => r.check.res[2]],
    r3: ["Ice Res", r => r.check.res[3]], r4: ["Dragon Res", r => r.check.res[4]],
  };
  {
    const sel = $("sortSelect");
    for (const [k, [label]] of Object.entries(SORTS)) { const o = el("option", "", label); o.value = k; sel.appendChild(o); }
    if (!SORTS[state.sort]) state.sort = "def";
    sel.value = state.sort;
    sel.onchange = () => { state.sort = sel.value; remember(); renderResults(); };
  }

  // A result is one compact row: its number in the list as sorted, what the
  // set gives beyond what was asked for, and its defense. Clicking it opens the detail:
  // decorations per piece, resistances, point totals and the piece actions.
  // Results show open; this holds the ones the user has collapsed.
  const shut = new Set();
  const setAll = collapse => {
    for (const c of document.querySelectorAll("#resultsList .set-card")) {
      c.classList.toggle("open", !collapse);
      if (collapse) shut.add(c.dataset.key); else shut.delete(c.dataset.key);
    }
  };
  $("expandBtn").onclick = () => setAll(false);
  $("collapseBtn").onclick = () => setAll(true);
  const idOf = r => SLOTS.map(s => (r.build.pieces[s] ? r.build.pieces[s].id : "-")).join("/");
  const decoNames = ids => {
    const count = new Map();
    for (const id of ids) count.set(id, (count.get(id) || 0) + 1);
    return [...count].map(([id, n]) => DATA.decos[id].n + (n > 1 ? ` ×${n}` : "")).join(", ");
  };
  function card(r, n) {
    const q = ranQuery;
    const wantTrees = new Set(q.want.map(w => w[0]));
    const key = idOf(r);
    const c = el("div", "set-card" + (shut.has(key) ? "" : " open"));
    c.dataset.key = key;

    const head = el("div", "set-head");
    head.title = "Show or hide the details";
    const names = el("div", "set-names", `Result #${n}`);
    const side = el("div", "set-side");
    const num = (box, k, v, cls) => { const s = el("span"); s.append(el("span", "k", k), el("b", cls || "", String(v))); box.appendChild(s); };
    if (/^r\d$/.test(state.sort)) { const i = Number(state.sort[1]), v = r.check.res[i]; num(side, RES[i], v > 0 ? "+" + v : v, v > 0 ? "pos" : v < 0 ? "neg" : ""); side.lastChild.firstChild.className = "k el-" + RES[i].toLowerCase(); }
    if (state.sort === "extra") num(side, "Extra skills", SORTS.extra[1](r));
    if (r.check.spare) num(side, "Spare slots", r.check.spare);
    head.append(names, side);
    // Copy All: the whole card as text. Copy Equipment: the pieces and
    // their decorations alone.
    for (const [label, title, all] of [["Copy All", "Copy this set as text, with its skills, defense, resistances and materials", true], ["Copy Equipment", "Copy this set's pieces and decorations as text", false]]) {
      const copy = el("button", "link-btn copy-btn", label);
      copy.title = title;
      copy.onclick = e => {
        e.stopPropagation();
        const done = () => toast(`Result #${n} copied.`), failed = () => toast("Could not copy.");
        const text = setText(r, n, all);
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, failed);
        else failed();
      };
      side.appendChild(copy);
    }
    head.onclick = () => { if (shut.has(key)) shut.delete(key); else shut.add(key); c.classList.toggle("open"); };
    c.appendChild(head);

    // Only what the set adds to the request: other skills, negative skills,
    // Torso Up. The wanted skills are the same on every card.
    const extra = el("div", "card-skills");
    for (const a of r.check.active) {
      if (!a.negative && wantTrees.has(a.tree)) continue;
      const chip = el("span", "skill-chip" + (a.negative ? " neg" : " extra"), a.name);
      chip.title = `${S.trees[a.tree]} ${a.points}`;
      extra.appendChild(chip);
    }
    if (extra.children.length) c.appendChild(extra);
    if (r.limited && r.limited.length) {
      const lost = r.limited.map(t => (r.check.lost.find(a => a.tree === t) || { name: S.trees[t] }).name);
      c.classList.add("limited");
      c.appendChild(el("div", "set-flag", `Does not activate: ${lost.join(", ")}. This set has ${r.check.entries} skills and a hunter can have at most ${S.MAX_ACTIVE}.`));
    }

    const more = el("div", "set-more");
    const grid = el("div", "set-pieces");
    // The weapon's slots come first.
    if (q.weaponSlots) {
      grid.append(el("span"), el("span", "p-name p-weapon", KIND.weapon), el("span", "p-slots", slotsText(q.weaponSlots)), el("span", "p-decos", decoNames(r.build.weapon.decos)), el("span", "p-acts"));
    }
    for (const slot of SLOTS) {
      const p = r.build.pieces[slot];
      const a = p ? DATA.armor[slot][p.id] : null;
      if (slot === "talisman" && !a) continue; // the set needs no talisman
      const icon = el("img", "p-icon"); icon.alt = "";
      icon.src = a ? iconFor(slot, a) : `assets/icons/icon_armor_${ICON[slot]}.png`;
      const name = el("span", "p-name" + (a ? "" : " empty"), a ? a.n : "Nothing fits");
      if (a) name.title = slot === "talisman" ? charmsText(a) : skillsText(a) || "No skill points";
      const acts = el("span", "p-acts");
      if (a) {
        const alike = r.alts[slot].filter(id => id != null && id !== p.id);
        if (alike.length) {
          const b = el("button", "link-btn", `${alike.length} alike`);
          b.title = "Pieces with the same slots and the same points in the wanted skills";
          b.onclick = () => browsePieces("alike", slot, r.alts[slot], (s, id) => swap(r, s, id));
          acts.appendChild(b);
        }
      }
      grid.append(icon, name, el("span", "p-slots", a ? slotsText(a.s) : ""), el("span", "p-decos", p ? decoNames(p.decos) : ""), acts);
    }
    more.appendChild(grid);

    // Two small grids: the skills the set activates, and its resistances.
    // Trees with points but no skill are not listed.
    const grids = el("div", "set-grids");
    const grid2 = (title, rows) => {
      const box = el("div", "set-grid");
      box.appendChild(el("div", "g-title", title));
      const t = el("div", "g-rows");
      for (const [k, v, cls, kcls] of rows) t.append(el("span", "g-k " + (kcls || cls || ""), k), el("span", "g-v" + (cls ? " " + cls : ""), v));
      box.appendChild(t);
      return box;
    };
    const signed = v => (v > 0 ? "+" + v : String(v));
    // Skill name, the tree its points are in, the points.
    {
      const box = el("div", "set-grid");
      box.appendChild(el("div", "g-title", "Active Skills"));
      const t = el("div", "g-rows three");
      for (const a of r.check.active)
        t.append(el("span", "g-k" + (a.negative ? " neg" : ""), a.name), el("span", "g-t", S.trees[a.tree]), el("span", "g-v " + (a.points > 0 ? "pos" : "neg"), signed(a.points)));
      box.appendChild(t);
      grids.appendChild(box);
    }
    const resBox = grid2("Resistances", r.check.res.map((v, i) => [RES[i], signed(v), v > 0 ? "pos" : v < 0 ? "neg" : "", "el-" + RES[i].toLowerCase()]));
    // Defense sits above the resistances, in the same block.
    const def = el("div", "g-rows g-def");
    def.append(el("span", "g-k", `${r.check.defense[0]} – ${r.check.defense[1]}`));
    resBox.prepend(el("div", "g-title", "Defense"), def);
    grids.appendChild(resBox);
    // What each piece is made from.
    {
      const rows = matsOf(r);
      if (rows.length) {
        const box = el("div", "set-grid set-mats");
        box.appendChild(el("div", "g-title", "Materials"));
        const cols = el("div", "mat-pieces");
        for (const [name, list] of rows) {
          const one = el("div", "mat-piece");
          one.appendChild(el("div", "mat-name", name));
          const t = el("div", "g-rows");
          if (!list) t.append(el("span", "g-k", "N/A"));
          else for (const [item, qty] of list) t.append(el("span", "g-k", item), el("span", "g-v", "×" + qty));
          one.appendChild(t);
          cols.appendChild(one);
        }
        box.appendChild(cols);
        grids.appendChild(box);
      }
    }
    more.appendChild(grids);
    if (r.check.torsoCount) more.appendChild(el("div", "set-note", `Torso Up ×${r.check.torsoCount}`));
    c.appendChild(more);
    return c;
  }

  const showMats = () => $("resultsList").classList.toggle("no-mats", !state.mats);
  showMats();

  // What each piece of a result is made from: [piece name, [[item, quantity], ...]],
  // or [piece name, null] for a piece the smithy has no recipe for.
  function matsOf(r) {
    const M = window.SS_MATERIALS, rows = [];
    for (const slot of SLOTS) {
      const p = r.build.pieces[slot];
      if (!p || !M || !M[slot]) continue; // a talisman is not made at the smithy
      const list = M[slot][p.id];
      if (!list) { rows.push([DATA.armor[slot][p.id].n, null]); continue; }
      const parts = [];
      for (let i = 0; i < list.length; i += 2) parts.push([M.items[list[i]], list[i + 1]]);
      rows.push([DATA.armor[slot][p.id].n, parts]);
    }
    return rows;
  }

  // A result as plain text, for the Copy buttons: the pieces and their
  // decorations, and with `all` everything else the card shows.
  function setText(r, n, all) {
    const q = ranQuery, signed = v => (v > 0 ? "+" + v : String(v));
    const lines = [`Result #${n}`];
    if (q.weaponSlots) { const d = decoNames(r.build.weapon.decos); lines.push(`${KIND.weapon} ${slotsText(q.weaponSlots)}` + (d ? ` [${d}]` : "")); }
    for (const slot of SLOTS) {
      const p = r.build.pieces[slot];
      if (!p) continue;
      const a = DATA.armor[slot][p.id], d = decoNames(p.decos);
      lines.push(a.n + (slot === "talisman" ? " " + slotsText(a.s) : "") + (d ? ` [${d}]` : ""));
    }
    if (!all) return lines.join("\n");
    lines.push("", "Active Skills");
    for (const a of r.check.active) lines.push(`${a.name} (${S.trees[a.tree]} ${signed(a.points)})`);
    if (r.limited && r.limited.length) lines.push(`Does not activate: ${r.limited.map(t => (r.check.lost.find(a => a.tree === t) || { name: S.trees[t] }).name).join(", ")}`);
    lines.push("", `Defense ${r.check.defense[0]} – ${r.check.defense[1]}`);
    lines.push(r.check.res.map((v, i) => `${RES[i]} ${signed(v)}`).join(", "));
    const mats = state.mats ? matsOf(r) : [];
    if (mats.length) lines.push("", "Materials");
    for (const [name, list] of mats) { lines.push(name); if (!list) lines.push("  N/A"); else for (const [item, qty] of list) lines.push(`  ${item} ×${qty}`); }
    return lines.join("\n");
  }

  // Swap one piece for one alike. The set is fitted and checked again here.
  function swap(r, slot, id) {
    const ids = {};
    for (const s of SLOTS) ids[s] = r.build.pieces[s] ? r.build.pieces[s].id : null;
    ids[slot] = id;
    const build = window.SSSearch.fitOne(DATA, ranQuery, ids);
    const v = build && window.SSEngine.verify(build, ranQuery, DATA);
    if (!v || !v.ok) {
      toast(`${DATA.armor[slot][id].n} does not work here: ${v ? v.fails[0] : "the set would no longer meet the search."}`);
      return;
    }
    r.build = build; r.check = v.result; r.limited = v.limited;
    renderResults();
  }

  // While a search runs the list is redrawn at most twice a second.
  let drawTimer = 0;
  function renderSoon() {
    if (drawTimer) return;
    drawTimer = setTimeout(() => { drawTimer = 0; renderResults(); renderStatus(); }, 500);
  }
  // With Extra Skills on, a drop-down lists the extra skills the sets found
  // have; choosing one narrows the list to the sets with it.
  let extraName = "";
  const extrasOf = r => r.check.active.filter(a => !a.negative && !ranQuery.want.some(w => w[0] === a.tree)).map(a => a.name);
  const visible = () => (extraName ? results.filter(r => extrasOf(r).includes(extraName)) : results);
  function renderExtraPick() {
    const on = !!(ranQuery && ranQuery.extras);
    $("extraPick").classList.toggle("hidden", !on);
    if (!on) { extraName = ""; return; }
    const names = [...new Set(results.flatMap(extrasOf))].sort((a, b) => a.localeCompare(b));
    const sel = $("extraSelect");
    const sig = names.join("|");
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.textContent = "";
      const any = el("option", "", "Any"); any.value = ""; sel.appendChild(any);
      for (const n of names) { const o = el("option", "", n); o.value = n; sel.appendChild(o); }
    }
    if (!names.includes(extraName)) extraName = "";
    sel.value = extraName;
  }
  $("extraSelect").onchange = () => { extraName = $("extraSelect").value; renderResults(); renderStatus(); };
  function renderResults() {
    if (drawTimer) { clearTimeout(drawTimer); drawTimer = 0; }
    renderExtraPick();
    const list = $("resultsList");
    list.textContent = "";
    if (!ranQuery) { list.appendChild(el("div", "results-empty", "Choose skills on the left, then Search.")); return; }
    if (!results.length) { if (!running) list.appendChild(el("div", "results-empty", "Nothing to show.")); return; }
    const key = SORTS[state.sort][1];
    const flag = r => (r.limited && r.limited.length ? 1 : 0);
    const sorted = visible().slice().sort((a, b) => (flag(a) - flag(b)) || (key(b) - key(a)) || (b.check.defense[1] - a.check.defense[1]));
    const frag = document.createDocumentFragment();
    sorted.slice(0, LIMIT).forEach((r, i) => frag.appendChild(card(r, i + 1))); // a longer list is cut here, after the sort
    list.appendChild(frag);
  }

  // ---- modals ---------------------------------------------------------
  for (const [btn, modal, close] of [["linksBtn", "linksModal", "linksClose"], ["themeBtn", "themeModal", "themeClose"], ["aboutBtn", "aboutModal", "aboutClose"]]) {
    $(btn).onclick = () => $(modal).classList.remove("hidden");
    $(close).onclick = () => $(modal).classList.add("hidden");
    $(modal).addEventListener("mousedown", e => { if (e.target === $(modal)) $(modal).classList.add("hidden"); });
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") for (const m of document.querySelectorAll(".modal")) m.classList.add("hidden");
  });
  renderQuery(); renderResults(); renderStatus();
})();
