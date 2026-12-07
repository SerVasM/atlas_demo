/* The shell shared by the register map viewer (main.js) and the index (index.js): icons,
   the theme button, the sidebar tree of every register map and the Ctrl+K palette that searches
   every register map. Loaded after fuzzy.js and nav.js and before the page script, which calls
   init() with what is specific to it:

     self             -> this register map ("folder/name"), or nothing on the index
     ownRegs(bi)      -> this register map's registers in block bi: [{ i, n, o, a, hay }]
     selfNav()        -> this register map's nav.js entry, used when nav.js is missing (optional)
     index            -> URL of the index, for a page beside it that is not the index (optional)
     goTo()           -> palette entries shown before anything is typed
     own()            -> this page's own entries, ranked ahead of the other register maps (optional)
     prefix, self     -> href prefix for search-index.js rows, and a register map to leave out
     notes            -> { loading, failed } lines shown above the results
     go(hash)         -> how to follow a "#/..." result (default: set location.hash) */
(function (root) {
  "use strict";
  var FZ = root.RegmapFuzzy;
  var ICONS = {
    overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" ' +
      'height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/>' +
      '<rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    map: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14"/><path d="M15 6v14"/>',
    warning: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4"/><path d="M12 17.5h.01"/>',
    help: '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.3"/><path d="M12 17h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 ' +
      '14h10v7H7z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 ' +
      '1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    ruler: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M8 12l2 2M11 9l2 2M14 6l2 2"/>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    x: '<path d="M18 6L6 18"/><path d="M6 6l12 12"/>',
    maximize: '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/>' +
      '<path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
    minimize: '<path d="M4 14h6v6"/><path d="M20 10h-6V4"/>' +
      '<path d="M14 10l7-7"/><path d="M3 21l7-7"/>',
    chevUp: '<path d="M18 15l-6-6-6 6"/>',
    chevDown: '<path d="M6 9l6 6 6-6"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
    block: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
    register: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M9 7v10M15 7v10"/>',
    field: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M9 7v10"/>' +
      '<rect x="9" y="7" width="6" height="10" fill="currentColor" opacity=".25"/>',
    enum: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    tree: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" ' +
      'height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/>' +
      '<path d="M12 8v4M6 16v-4h12v4"/>'
  };
  ICONS.chev = ICONS.right;
  var THEME_KEY = "regmap-theme";  // one key for every register map and the index
  var DARK = root.matchMedia("(prefers-color-scheme: dark)");
  var KIND_CAP = { "Register": 20, "Field": 20, "Enum value": 10, "Block": 6, "Register map": 8 };
  var KIND_ORDER = ["Go to", "Register map", "Register", "Field", "Enum value", "Block"];
  var KIND_ICON = { "Go to": "right", "Register map": "overview", "Register": "register",
                    "Field": "field", "Enum value": "enum", "Block": "block" };
  var cfg = null, theme = "system", waiting = [];
  var palResults = [], palIndex = 0, palAll = null, palState = "idle";

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function icon(name, size) {
    return '<svg class="i" width="' + (size || 14) + '" height="' + (size || 14) +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || "") + '</svg>';
  }

  // ---------- theme: Auto -> Light -> Dark ----------
  function applyTheme(mode) {
    theme = mode;
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) { /* file:// may block storage */ }
    var dark = mode === "dark" || (mode === "system" && DARK.matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    $("theme-btn").innerHTML = icon(mode === "system" ? "monitor" : mode === "light" ? "sun"
      : "moon", 16) + '<span class="btn-label">' + (mode === "system" ? "Auto"
      : mode === "light" ? "Light" : "Dark") + '</span>';
    $("theme-btn").title = "Theme: " + mode + " - click to change";
  }

  // ---------- sidebar tree: folder > register map > block > register, for the whole site ----------
  // nav.js (written with the register maps) lists every folder, register map and block. Registers come
  // from this register map's own data (cfg.ownRegs), or from search-index.js the first time another
  // register map's block is opened. Each open level's row sticks to the top of the sidebar (CSS), so
  // the path to the current page stays in view, and every level of that path is highlighted.
  var SORT_KEY = "regmap-side-sort";
  var T = { open: {}, path: {}, filter: "", sort: "address", regs: null };
  function navTree() { return root.REGMAP_NAV || (cfg.selfNav ? cfg.selfNav() : []); }
  function here(rep) { return rep === cfg.self; }
  function linkTo(rep, hash) {
    return here(rep) ? hash
      : cfg.prefix + rep.split("/").map(encodeURIComponent).join("/") + ".html" + hash;
  }
  // Folders open on the index: in place there, by its URL (cfg.index) from any other page.
  function folderHref(f) {
    var index = cfg.index != null ? cfg.index : cfg.self ? cfg.prefix + "index.html" : "";
    return index + "#/" + encodeURIComponent(f);
  }
  // By name (numbers compared as numbers) or by address; ties keep the source order.
  function ordered(items, byAddress) {
    var byName = !byAddress || T.sort === "name";
    return items.slice().sort(function (x, y) {
      return byName ? x.n.localeCompare(y.n, undefined, { numeric: true }) || x.i - y.i
        : x.a - y.a || x.i - y.i;
    });
  }
  // [{ i, n, o, a, hay }] for one block, or null while search-index.js has not loaded.
  function regsOf(rep, bi) {
    if (here(rep)) return cfg.ownRegs(bi);
    return T.regs && palState !== "failed" ? T.regs[rep + ":" + bi] || [] : null;
  }
  function indexRegs() {
    T.regs = {};
    (root.REGMAP_SEARCH || []).forEach(function (w) {
      var k = w[0] + ":" + w[2];
      (T.regs[k] = T.regs[k] || []).push({ i: w[3], n: w[4], o: w[5], a: parseInt(w[5], 16) });
    });
  }
  // A row's number counts its children: register maps in a folder, address blocks in a
  // register map, registers in a block. The tooltip names what is counted.
  function count(n, what, shown) {
    return '<span class="cnt" title="' + n + " " + what + (n === 1 ? "" : "s") + '">' +
      (shown || n) + '</span>';
  }
  // A folder's tooltip: the IP-XACT libraries of its register maps (cscb/ holds pf-2-mss).
  function libraries(reps) {
    var seen = {};
    reps.forEach(function (r) { if (r[3]) seen[r[3]] = true; });
    var names = Object.keys(seen).sort();
    return names.length ? "IP-XACT librar" + (names.length === 1 ? "y " : "ies ") +
      names.join(", ") : "";
  }
  function node(key, d, label, href, cnt, state, open, kids, title) {
    return '<div class="tn' + (open ? " open" : "") + '"><div class="tn-row d' + d + state +
      '" style="--d:' + d + '"><button class="twisty" data-tn="' + esc(key) + '" ' +
      'aria-expanded="' + !!open + '" aria-label="' + (open ? "Collapse " : "Expand ") +
      esc(label) + '">' + icon("chev", 14) + '</button><a class="tn-link" href="' + esc(href) +
      '"' + (state === " active" ? ' aria-current="page"' : "") + (title ? ' title="' +
      esc(title) + '"' : "") + '><span class="tn-name">' + esc(label) + '</span>' + cnt +
      '</a></div>' + (open ? '<div class="tn-kids">' + kids() +
      '</div>' : "") + '</div>';
  }
  function renderTree() {
    var el = $("tree"), p = T.path, tk = FZ.query(T.filter), hits = 0;
    if (!el) return;
    var deep = p.r != null ? 3 : p.b != null ? 2 : p.rep ? 1 : p.f ? 0 : -1;
    function st(level, on) { return !on ? "" : level === deep ? " active" : " on-path"; }
    function match(r) { return !tk.length || FZ.score(tk, r.hay, true) >= 0; }
    function regRows(rep, bi) {
      var list = regsOf(rep, bi);
      if (!list) {
        return '<div class="tree-empty">' + (palState === "failed" ? "Registers unavailable: " +
          "search-index.js not found" : "Loading registers…") + '</div>';
      }
      return ordered(list.filter(match), true).map(function (r) {
        var on = p.rep === rep && p.b === bi && p.r === r.i;
        return '<a class="tn-leaf' + st(3, on) + '" href="' + esc(linkTo(rep, "#/reg/" + bi +
          "/" + r.i)) + '"' + (on ? ' aria-current="page"' : "") + '><span class="tn-name">' +
          esc(r.n) + '</span><span class="tr-off mono">' + esc(r.o) + '</span></a>';
      }).join("");
    }
    function blocks(rep, list) {
      return ordered(list.map(function (b, i) {
        return { i: i, n: b[0], a: parseInt(b[1], 16), c: b[2] };
      }), true).map(function (b) {
        var key = "b:" + rep + ":" + b.i;
        var n = tk.length ? cfg.ownRegs(b.i).filter(match).length : b.c;
        hits += n;
        if (tk.length && !n) return "";
        return node(key, 2, b.n, linkTo(rep, "#/block/" + b.i),
          tk.length ? count(n, "matching register", n + "/" + b.c) : count(b.c, "register"),
          st(2, p.rep === rep && p.b === b.i), tk.length || T.open[key],
          function () { return regRows(rep, b.i); });
      }).join("");
    }
    function maps(f, list) {
      return ordered(list.map(function (r, i) { return { i: i, n: r[0], r: r }; }))
        .map(function (x) {
          var rep = f + "/" + x.n, key = "r:" + rep, bl = x.r[2];
          if (tk.length && !here(rep)) return "";
          // A one-block register map opens straight on its block, as the index does.
          return node(key, 1, x.n, linkTo(rep, here(rep) ? "#/overview" : bl.length === 1
            ? "#/block/0" : ""), count(bl.length, "address block"),
            st(1, p.rep === rep), tk.length || T.open[key],
            function () { return blocks(rep, bl); }, x.r[1]);
        }).join("");
    }
    var html = ordered(navTree().map(function (fo, i) { return { i: i, n: fo[0], r: fo[1] }; }))
      .map(function (fo) {
        var key = "f:" + fo.n;
        if (tk.length && !fo.r.some(function (r) { return here(fo.n + "/" + r[0]); })) return "";
        return node(key, 0, fo.n, folderHref(fo.n), count(fo.r.length, "register map"),
          st(0, p.f === fo.n),
          tk.length || T.open[key], function () { return maps(fo.n, fo.r); },
          libraries(fo.r));
      }).join("");
    el.classList.toggle("filtering", tk.length > 0);
    el.innerHTML = tk.length && !hits ? '<div class="tree-empty">No matching registers</div>'
      : html;
  }
  function toggleNode(key) {
    T.open[key] = !T.open[key];
    var rep = key.slice(2, key.lastIndexOf(":"));
    if (T.open[key] && key.charAt(0) === "b" && !here(rep) && !T.regs) {
      loadAll(function () { indexRegs(); renderTree(); });
    }
    renderTree();
  }
  function setSort(mode) {
    T.sort = mode;
    try { localStorage.setItem(SORT_KEY, mode); } catch (e) { /* file:// may block storage */ }
    $("side-sort").textContent = "Sort: " + mode;
    renderTree();
  }
  // The tree's label row with the sort switch, an optional filter box, and the scroll box.
  function treeShell(filter) {
    return '<div class="side-label">Register maps<button class="side-sort" id="side-sort" ' +
      'data-tn-sort="1" title="Order blocks and registers by address or by name">Sort: ' +
      T.sort + '</button></div>' + (filter ? '<label class="filter-box">' + icon("filter", 14) +
      '<input id="side-filter" type="search" placeholder="' + filter + '" autocomplete="off" ' +
      'spellcheck="false" aria-label="' + filter + '"></label>' : "") +
      '<div class="tree" id="tree"></div>';
  }
  // Called by the page on every navigation with { f } (index) or { rep, b, r } (register map):
  // highlights that path and opens every level of it, a one-block register map's block included.
  function treeSync(path) {
    var rep = path.rep, entry = null;
    T.path = path;
    if (rep) path.f = rep.slice(0, rep.lastIndexOf("/"));
    if (path.f) T.open["f:" + path.f] = true;
    if (rep) {
      T.open["r:" + rep] = true;
      navTree().forEach(function (fo) {
        fo[1].forEach(function (r) { if (fo[0] + "/" + r[0] === rep) entry = r; });
      });
      if (path.b != null || (entry && entry[2].length === 1)) {
        T.open["b:" + rep + ":" + (path.b != null ? path.b : 0)] = true;
      }
    }
    renderTree();
    var cur = document.querySelector("#tree .active");
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }

  // ---------- Ctrl+K: search every register map ----------
  // The other register maps' rows come from search-index.js, a plain script loaded the first time
  // the palette opens (a script tag works from file://, fetch does not).
  function expand(rows) {
    var out = [], seen = {};
    rows.forEach(function (w) {
      var rep = w[0], page = cfg.prefix + rep.split("/").map(encodeURIComponent).join("/") +
        ".html";
      if (rep === cfg.self) return;
      if (!seen[rep]) {
        seen[rep] = true;
        out.push({ k: "Register map", l: rep.split("/").pop(), s: w[1], h: page,
                   t: (rep + " " + w[1]).toLowerCase() });
      }
      var h = page + "#/reg/" + w[2] + "/" + w[3], where = rep.split("/").pop() + " · ";
      out.push({ k: "Register", l: w[4], s: where + w[5] + " · " + w[6], h: h,
                 t: (w[4] + " " + w[5] + " " + w[6]).toLowerCase() });
      w[7].forEach(function (f) {
        out.push({ k: "Field", l: f[0], s: where + w[4], h: h, t: f[0].toLowerCase() });
        if (f[1]) {
          f[1].split("|").forEach(function (e) {
            out.push({ k: "Enum value", l: e, s: where + w[4] + "." + f[0], h: h,
                       t: e.toLowerCase() });
          });
        }
      });
    });
    return out;
  }
  // Loads search-index.js once; `done` (optional) runs when it has loaded or failed.
  function loadAll(done) {
    if (done) waiting.push(done);
    if (palState === "loading") return;
    if (palState !== "idle") return flush();
    palState = "loading";
    var s = document.createElement("script");
    s.src = document.body.getAttribute("data-search");
    s.onload = function () { palAll = expand(root.REGMAP_SEARCH || []); palState = "ready"; refresh(); };
    s.onerror = function () { palState = "failed"; refresh(); };
    document.head.appendChild(s);
  }
  function flush() {
    var w = waiting;
    waiting = [];
    w.forEach(function (f) { f(); });
  }
  function refresh() {
    flush();
    if (!$("pal").hidden) palUpdate($("pal-in").value);
  }
  // Fuzzy rank: better token matches first, then shorter labels; each kind is capped so one
  // big category cannot crowd the others out. This page's own hits sort ahead of the rest.
  function rankInto(list, tk, own, hits) {
    var typo = tk.join("").length >= 4;
    list.forEach(function (e) {
      var sc = FZ.score(tk, e.t, typo);
      if (sc >= 0) hits.push({ e: e, score: (own ? 0 : 100000) + sc * 1000 + e.l.length });
    });
  }
  function search(text) {
    var tk = FZ.query(text), hits = [], used = {}, out = [];
    if (!tk.length) return cfg.goTo();
    loadAll();
    if (cfg.own) rankInto(cfg.own(), tk, true, hits);
    if (palAll) rankInto(palAll, tk, false, hits);
    hits.sort(function (a, c) { return a.score - c.score; });
    hits.forEach(function (x) {
      used[x.e.k] = (used[x.e.k] || 0) + 1;
      if (used[x.e.k] <= KIND_CAP[x.e.k]) out.push(x.e);
    });
    return out.sort(function (a, c) { return KIND_ORDER.indexOf(a.k) - KIND_ORDER.indexOf(c.k); });
  }
  // Highlight the characters that matched: whole runs for substrings, single letters for a
  // subsequence match such as "tldbg" in "TLDebug".
  function mark(label, tk) {
    var spans = tk.length ? FZ.marks(tk, label) : [], out = "", at = 0;
    if (!spans.length) return esc(label);
    spans.forEach(function (m) {
      out += esc(label.slice(at, m[0])) + "<mark>" + esc(label.slice(m[0], m[1])) + "</mark>";
      at = m[1];
    });
    return out + esc(label.slice(at));
  }
  function palRender() {
    var box = $("pal-res"), text = $("pal-in").value, tk = FZ.query(text);
    var note = palState === "failed" ? cfg.notes.failed
      : palState === "loading" && tk.length ? cfg.notes.loading : "";
    var noteHtml = note ? '<div class="pal-note">' + esc(note) + '</div>' : "";
    if (!palResults.length) {
      // Without own rows, an empty list while loading only means "not yet".
      box.innerHTML = noteHtml + (tk.length && (cfg.own || palState !== "loading")
        ? '<div class="pal-empty">Nothing matches “' + esc(text.trim()) + '” in any register map.</div>'
        : "");
      return;
    }
    var last = null;
    box.innerHTML = noteHtml + palResults.map(function (e, i) {
      var head = e.k !== last ? '<div class="pal-group">' + e.k + '</div>' : "";
      last = e.k;
      return head + '<a class="pal-item' + (i === palIndex ? " on" : "") + '" id="pi-' + i +
        '" role="option" aria-selected="' + (i === palIndex) + '" href="' + esc(e.h) + '">' +
        icon(KIND_ICON[e.k], 15) + '<span class="pl">' + mark(e.l, tk) +
        '</span><span class="ps">' + mark(e.s, tk) + '</span></a>';
    }).join("");
    $("pal-in").setAttribute("aria-activedescendant", "pi-" + palIndex);
    $("pi-" + palIndex).scrollIntoView({ block: "nearest" });
  }
  function palUpdate(q) {
    palResults = search(q);
    palIndex = Math.min(palIndex, Math.max(0, palResults.length - 1));
    palRender();
  }
  function palOpen() {
    $("pal").hidden = false;
    $("pal-in").value = "";
    palIndex = 0;
    palUpdate("");
    loadAll();
    $("pal-in").focus();
  }
  function palClose() {
    $("pal").hidden = true;
    var tip = $("tip");  // the register map's hover card; the index has none
    if (tip) tip.style.display = "none";
  }
  function palMove(d) {
    palIndex = Math.max(0, Math.min(palResults.length - 1, palIndex + d));
    palRender();
  }

  // The page's keydown calls this first; true means the key belonged to the palette.
  function onKey(ev) {
    if (!$("pal").hidden) {
      if (ev.key === "Escape") { ev.preventDefault(); palClose(); }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        palMove(ev.key === "ArrowDown" ? 1 : -1);
      }
      if (ev.key === "Enter" && palResults[palIndex]) {
        ev.preventDefault();
        palClose();
        var dest = palResults[palIndex].h;
        // "#/..." stays on this page; anything else is another page.
        if (dest.charAt(0) === "#") cfg.go(dest); else location.href = dest;
      }
      return true;
    }
    return false;
  }

  function init(c) {
    cfg = c;
    cfg.go = cfg.go || function (h) { location.hash = h; };
    try { theme = localStorage.getItem(THEME_KEY) || "system"; } catch (e) { /* ignore */ }
    applyTheme(theme);
    DARK.addEventListener("change", function () { if (theme === "system") applyTheme(theme); });
    $("menu-btn").innerHTML = icon("menu", 18);
    $("pal-icon").innerHTML = icon("search", 18);
    $("search-btn").innerHTML = icon("search", 15) +
      '<span class="st-label">Search every register map…</span><kbd>Ctrl K</kbd>';
    $("theme-btn").addEventListener("click", function () {
      applyTheme({ system: "light", light: "dark", dark: "system" }[theme]);
    });
    $("search-btn").addEventListener("click", palOpen);
    $("menu-btn").addEventListener("click", function () {
      document.body.classList.toggle("nav-open");
    });
    $("backdrop").addEventListener("click", function () {
      document.body.classList.remove("nav-open");
    });
    // A click on the backdrop or on a result closes the palette (the link itself navigates).
    $("pal").addEventListener("click", function (ev) {
      if (ev.target === $("pal") || ev.target.closest(".pal-item")) palClose();
    });
    try { T.sort = localStorage.getItem(SORT_KEY) === "name" ? "name" : "address"; }
    catch (e) { /* ignore */ }
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest("[data-tn],[data-tn-sort]");
      if (t && t.dataset.tn) toggleNode(t.dataset.tn);
      if (t && t.dataset.tnSort) setSort(T.sort === "name" ? "address" : "name");
    });
    document.addEventListener("input", function (ev) {
      var t = ev.target;
      if (t.id === "pal-in") { palIndex = 0; palUpdate(t.value); }
      if (t.id === "side-filter") { T.filter = t.value; renderTree(); }
    });
  }

  root.RegmapShell = { esc: esc, icon: icon, init: init, palOpen: palOpen, onKey: onKey,
                       treeShell: treeShell, treeSync: treeSync };
})(window);
