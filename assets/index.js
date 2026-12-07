/* Register maps index: same shell as a register map (top bar, sidebar, page top, table).
   Read-only: folder selection (#/folder), Ctrl+K search across every register map, and the theme
   are the only controls. Fuzzy matching comes from fuzzy.js, the top bar from shell.js. */
(function () {
  "use strict";
  var SH = window.RegmapShell, esc = SH.esc, icon = SH.icon;
  var INDEX = JSON.parse(document.getElementById("index-data").textContent);
  var GROUPS = INDEX.groups;
  // The Checks column and the dashboard link exist only where their data does: the external
  // index has no anomaly counts and no dashboard entry, so neither can be switched back on.
  var CHECKED = GROUPS.some(function (g) {
    return g.maps.some(function (m) { return m.anomalies != null; });
  });
  var folder = "";

  function $(id) { return document.getElementById(id); }
  function sum(list, key) {
    return list.reduce(function (n, e) { return n + e[key]; }, 0);
  }

  // ---------- the page ----------
  function visible() {
    var out = [];
    GROUPS.forEach(function (g) {
      if (folder && g.name !== folder) { return; }
      g.maps.forEach(function (e) { out.push({ g: g.name, e: e }); });
    });
    return out;
  }
  // Built once: "All register maps", then the site tree (shell.js), so open folders stay open.
  function side() {
    var all = GROUPS.reduce(function (n, g) { return n + g.maps.length; }, 0);
    $("side").innerHTML = '<nav class="side-pages" aria-label="Pages"><a class="nav-item" ' +
      'id="nav-all" href="#/">' + icon("overview", 16) + '<span class="nav-label">All register maps' +
      '</span><span class="cnt">' + all + '</span></a>' +
      (INDEX.dashboard ? '<a class="nav-item" id="nav-admin" href="' + esc(INDEX.dashboard) +
        '">' + icon("print", 16) +
        '<span class="nav-label">Publishing</span></a>' : "") +
      '</nav>' + SH.treeShell("");
  }
  function row(x) {
    var e = x.e, bad = e.anomalies > 0;
    // A single-block register map has nothing to choose on its Overview, so open that block directly.
    var href = e.href + (e.blocks === 1 ? "#/block/0" : "");
    return '<tr data-href="' + esc(href) + '"><td><a class="reg-link" href="' + esc(href) +
      '">' + esc(e.file) + '</a></td><td class="muted clip" title="' + esc(e.name) + '">' +
      esc(e.name) + "</td><td>" + esc(x.g) +
      '</td><td class="num">' + e.blocks.toLocaleString() + '</td><td class="num">' +
      e.registers.toLocaleString() + '</td><td class="num">' + e.fields.toLocaleString() +
      '</td>' + (CHECKED ? '<td><span class="chip ' + (bad ? "warn" : "good") + '">' +
      (bad ? e.anomalies.toLocaleString() + " finding" + (e.anomalies === 1 ? "" : "s") : "clean") +
      "</span></td>" : "") + "</tr>";
  }
  function page() {
    var rows = visible(), list = rows.map(function (x) { return x.e; });
    var bad = list.filter(function (e) { return e.anomalies > 0; }).length;
    var facts = [["Register maps", list.length], ["Registers", sum(list, "registers").toLocaleString()],
                 ["Fields", sum(list, "fields").toLocaleString()]]
      .concat(CHECKED ? [["With findings", bad ? '<span class="warn-text">' + bad + "</span>" : 0]]
        : []);
    $("main").innerHTML = '<div class="page fill">' +
      '<header class="page-top"><div class="pt-title"><h1>' + esc(folder || "All register maps") +
      '</h1></div><dl class="facts pt-facts">' + facts.map(function (f) {
        return "<div><dt>" + f[0] + "</dt><dd>" + f[1] + "</dd></div>";
      }).join("") + '</dl></header><section class="panel grow"><div class="panel-head"><h2>Register maps</h2>' +
      '<span class="muted">click a row to open the register map</span></div><div class="tscroll">' +
      (rows.length ? '<table class="blocks"><thead><tr><th>Register map</th><th>Component</th>' +
        '<th>Folder</th><th class="num">Blocks</th><th class="num">Registers</th>' +
        '<th class="num">Fields</th>' + (CHECKED ? "<th>Checks</th>" : "") + '</tr></thead><tbody>' + rows.map(row).join("") +
        "</tbody></table>" : '<div class="empty">No register maps here.</div>') + "</div></section></div>";
  }
  function render() {
    folder = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    $("nav-all").classList.toggle("active", !folder);
    SH.treeSync({ f: folder || null });
    page();
    document.body.classList.remove("nav-open");
  }

  // ---------- events ----------
  $("main").addEventListener("click", function (ev) {
    var tr = ev.target.closest("tr[data-href]");
    if (tr && !ev.target.closest("a")) { location.href = tr.getAttribute("data-href"); }
  });
  document.addEventListener("keydown", function (ev) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "");
    if (SH.onKey(ev)) { return; }  // the palette took it
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      return SH.palOpen();
    }
    if (!typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === "/") {
      ev.preventDefault();
      return SH.palOpen();
    }
  });
  window.addEventListener("hashchange", render);
  SH.init({
    goTo: function () {
      return [{ k: "Go to", l: "All register maps", s: "", h: "#/" }].concat(GROUPS.map(function (g) {
        return { k: "Go to", l: g.name, s: g.maps.length + " register maps",
                 h: "#/" + encodeURIComponent(g.name) };
      }));
    },
    prefix: "",
    notes: { loading: "Loading the search index…",
             failed: "search-index.js was not found next to this page - run build.py again." }
  });
  side();
  render();
})();
