/* The shell shared by every page (main.js, index.js, admin.js, search.js): icons, the theme
   button, the top bar's search box (Enter opens search.html) and the sidebar tree of every
   register map. Loaded after fuzzy.js and nav.js and before the page script, which calls init()
   with what is specific to it:

     self             -> this register map ("folder/name"), or nothing elsewhere
     ownRegs(bi)      -> this register map's registers in block bi: [{ i, n, o, a, hay }]
     selfNav()        -> this register map's nav.js entry, used when nav.js is missing (optional)
     index            -> URL of the index, for a page beside it that is not the index (optional)
     prefix           -> the way from this page to the site root ("../" on a register map)
     onSearch(q)      -> run a search in place instead of opening search.html (search.js only) */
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
  var cfg = null, theme = "system", waiting = [], idxState = "idle";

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
      : "moon", 20) + '<span class="btn-label">' + (mode === "system" ? "Auto"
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
    return T.regs && idxState !== "failed" ? T.regs[rep + ":" + bi] || [] : null;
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
        return '<div class="tree-empty">' + (idxState === "failed" ? "Registers unavailable: " +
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
      T.sort + '</button></div>' + (filter ? '<label class="filter-box">' + icon("search", 18) +
      '<input id="side-filter" type="search" placeholder="' + filter + '" autocomplete="off" ' +
      'spellcheck="false" aria-label="Filter the registers in the tree"></label>' : "") +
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
        // Another register map's block (the search page's scope): its registers come from
        // search-index.js, as when its block is opened by hand.
        if (!here(rep) && !T.regs) loadAll(function () { indexRegs(); renderTree(); });
      }
    }
    renderTree();
    var cur = document.querySelector("#tree .active");
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }

  // The other register maps' registers come from search-index.js, a plain script loaded the
  // first time one of their blocks is opened (a script tag works from file://, fetch does not).
  // `done` (optional) runs when it has loaded or failed.
  // A failed load is tried once more before the tree says the registers are unavailable.
  // ponytail: one retry; a real outage still shows "unavailable" until the page is reloaded.
  function loadAll(done) {
    if (done) waiting.push(done);
    if (idxState === "loading") return;
    if (idxState !== "idle") return flush();
    idxState = "loading";
    loadScript(1);
  }
  function loadScript(retries) {
    var s = document.createElement("script");
    s.src = document.body.getAttribute("data-search");
    s.onload = function () { idxState = "ready"; flush(); };
    s.onerror = function () {
      s.remove();
      if (retries) { loadScript(retries - 1); return; }
      idxState = "failed";
      flush();
    };
    document.head.appendChild(s);
  }
  function flush() {
    var w = waiting;
    waiting = [];
    w.forEach(function (f) { f(); });
  }
  // ---------- the top bar's search box ----------
  // A plain form: typing does nothing, Enter opens search.html?q=... (search.js) like any link,
  // so Back returns to the results. The search page can widen the request with its filters.
  // The last HISTORY_MAX searches, newest first, in localStorage (shared by every page); the
  // box suggests them through its datalist.
  var HISTORY_KEY = "regatlas-search-history", HISTORY_MAX = 10;
  function recent() {
    try {
      var list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(list) ? list.slice(0, HISTORY_MAX) : [];
    } catch (e) { return []; }  // file:// may block storage; bad JSON starts over
  }
  function saveHistory(list) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX))); }
    catch (e) { /* file:// may block storage */ }
    $("search-hist").innerHTML = list.map(function (q) {
      return '<option value="' + esc(q) + '"></option>';
    }).join("");
  }
  function remember(q) {
    saveHistory([q].concat(recent().filter(function (x) { return x !== q; })));
  }
  function forget() { saveHistory([]); }
  function focusSearch() {
    var box = $("search-in");
    box.focus();
    box.select();
  }
  function initSearch() {
    $("search-icon").innerHTML = icon("search", 20);
    var list = document.createElement("datalist");
    list.id = "search-hist";
    $("search-form").appendChild(list);
    $("search-in").setAttribute("list", "search-hist");
    saveHistory(recent());
    $("search-form").addEventListener("submit", function (ev) {
      var q = $("search-in").value.trim();
      if (!q) { ev.preventDefault(); return; }
      remember(q);
      if (cfg.onSearch) { ev.preventDefault(); cfg.onSearch(q); }
    });
    // Ctrl+K anywhere, or "/" when not typing, puts the cursor in the box.
    document.addEventListener("keydown", function (ev) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "");
      var ctrlK = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k";
      if (ctrlK || (!typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === "/")) {
        ev.preventDefault();
        focusSearch();
      }
    });
  }

  function init(c) {
    cfg = c;
    try { theme = localStorage.getItem(THEME_KEY) || "system"; } catch (e) { /* ignore */ }
    applyTheme(theme);
    DARK.addEventListener("change", function () { if (theme === "system") applyTheme(theme); });
    $("menu-btn").innerHTML = icon("menu", 18);
    initSearch();
    $("theme-btn").addEventListener("click", function () {
      applyTheme({ system: "light", light: "dark", dark: "system" }[theme]);
    });
    $("menu-btn").addEventListener("click", function () {
      document.body.classList.toggle("nav-open");
    });
    $("backdrop").addEventListener("click", function () {
      document.body.classList.remove("nav-open");
    });
    try { T.sort = localStorage.getItem(SORT_KEY) === "name" ? "name" : "address"; }
    catch (e) { /* ignore */ }
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest("[data-tn],[data-tn-sort]");
      if (t && t.dataset.tn) toggleNode(t.dataset.tn);
      if (t && t.dataset.tnSort) setSort(T.sort === "name" ? "address" : "name");
    });
    document.addEventListener("input", function (ev) {
      if (ev.target.id === "side-filter") { T.filter = ev.target.value; renderTree(); }
    });
  }

  root.RegmapShell = { esc: esc, icon: icon, init: init, focusSearch: focusSearch,
                       treeShell: treeShell, treeSync: treeSync, recent: recent,
                       remember: remember, forget: forget };
})(window);
