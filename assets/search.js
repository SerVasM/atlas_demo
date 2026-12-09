/* Search results page (search.html). The query and every filter live in the URL
   (q, t kind, in scope, on match-in, acc access, cs case, w whole words, p page), so a result
   link followed by Back returns to the same results, scrolled where they were.

   The text searched comes from search-data/<folder>/<map>.js, one script per register map,
   loaded only for the maps in scope (script tags: fetch does not work from file://).

   Query: words must all match (anywhere in the chosen texts); "a phrase" is one word. A word
   with * ? [ ] | ^ $ is a pattern: * is any run of letters, digits and _ (within a word),
   ? and . any one character. Elsewhere . is a dot. /regex/ is a JavaScript regular expression. 0x36 also
   matches 0x0036. */
(function () {
  "use strict";
  var SH = window.RegmapShell, esc = SH.esc, icon = SH.icon;
  var PER_PAGE = 50, SCROLL_KEY = "regatlas-search-scroll:";
  var KINDS = [["", "All"], ["map", "Register maps"], ["block", "Address blocks"],
               ["reg", "Registers"], ["field", "Fields"], ["enum", "Enum values"]];
  var KIND = { map: ["Register map", "map", 0], block: ["Address block", "block", 1],
               reg: ["Register", "register", 2], field: ["Field", "field", 3],
               enum: ["Enum value", "enum", 4] };
  var ACCESS = ["read-write", "read-only", "write-only", "read-writeOnce", "writeOnce"];
  var ON = ["name", "desc", "value"];
  var NAV = window.REGMAP_NAV || [];
  var TEXT = {}, ITEMS = {}, LOAD = {}, waitFor = null;

  function $(id) { return document.getElementById(id); }
  function plural(n, w) { return n.toLocaleString() + " " + w + (n === 1 ? "" : "s"); }
  function pageOf(key) { return key.split("/").map(encodeURIComponent).join("/") + ".html"; }

  // ---------- the URL <-> the search ----------
  function params() {
    var u = new URLSearchParams(location.search), on = {}, any = false;
    (u.get("on") || ON.join(",")).split(",").forEach(function (k) {
      if (ON.indexOf(k) >= 0) { on[k] = true; any = true; }
    });
    if (!any) ON.forEach(function (k) { on[k] = true; });  // nothing ticked means everything
    return { q: (u.get("q") || "").trim(), t: KIND[u.get("t")] ? u.get("t") : "",
             scope: u.get("in") || "", on: on, acc: u.get("acc") || "",
             cs: u.get("cs") === "1", w: u.get("w") === "1",
             p: Math.max(1, parseInt(u.get("p"), 10) || 1) };
  }
  function toQuery(s) {
    var u = new URLSearchParams(), on = ON.filter(function (k) { return s.on[k]; });
    u.set("q", s.q);
    if (s.t) u.set("t", s.t);
    if (s.scope) u.set("in", s.scope);
    if (on.length < ON.length) u.set("on", on.join(","));
    if (s.acc) u.set("acc", s.acc);
    if (s.cs) u.set("cs", "1");
    if (s.w) u.set("w", "1");
    if (s.p > 1) u.set("p", String(s.p));
    return "?" + u.toString();
  }
  function with_(s, change) {
    var o = {}, k;
    for (k in s) o[k] = s[k];
    for (k in change) o[k] = change[k];
    return o;
  }

  // ---------- the query -> regular expressions ----------
  function termSource(t) {
    var hex = /^0x0*([0-9a-f]+)$/i.exec(t);
    if (hex) return "0x0*" + hex[1];
    if (!/[*?[\]|^$]/.test(t)) return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return t.replace(/[+{}()\\]/g, "\\$&").replace(/\*/g, "\\w*").replace(/[?.]/g, ".");
  }
  function regex(src, s, hex) {
    if (s.w) src = "\\b(?:" + src + ")\\b";
    var flags = s.cs && !hex ? "" : "i";
    return { re: new RegExp(src, flags), all: new RegExp(src, flags + "g") };
  }
  // { terms: [{ re, all }] } or { error } for a regex that does not compile.
  function compile(s) {
    var m = /^\/(.+)\/([a-z]*)$/.exec(s.q), out = [], tok, word = /"([^"]*)"|(\S+)/g;
    try {
      if (m) {
        return { terms: [regex(m[1], with_(s, { cs: s.cs && m[2].indexOf("i") < 0 }), false)] };
      }
      while ((tok = word.exec(s.q))) {
        var t = tok[1] != null ? tok[1] : tok[2];
        if (t) out.push(regex(termSource(t), s, /^0x/i.test(t)));
      }
    } catch (e) {
      return { error: e.message };
    }
    return { terms: out };
  }

  // ---------- every searchable item of one register map ----------
  function add(out, k, href, path, name, desc, vals, acc, internal) {
    out.push({ k: k, href: href, path: path, name: String(name), desc: desc || "",
               vals: vals.filter(function (v) { return v[1] !== "" && v[1] != null; }),
               acc: acc || "", internal: internal || "" });
  }
  function fieldItems(out, f, fi, r, rh, rp) {
    var fh = rh + "/" + fi, fp = rp.concat(r[0]), acc = f[3] || r[4], why = f[7] || r[8];
    add(out, "field", fh, fp, f[0], f[1], [["Bits", f[2]], ["Access", f[3]],
        ["Write", f[4]], ["Reset", f[5]]], acc, why);
    f[6].forEach(function (e) {
      add(out, "enum", fh, fp.concat(f[0]), e[0], e[2], [["Value", e[1]]], acc, why);
    });
  }
  function blockItems(out, b, bi, href, path) {
    add(out, "block", href + "#/block/" + bi, path, b[0], "",
        [["Base", b[1]], ["Range", b[2]]]);
    b[3].forEach(function (r, ri) {
      var rh = href + "#/reg/" + bi + "/" + ri, rp = path.concat(b[0]);
      add(out, "reg", rh, rp, r[0], r[1], [["Offset", r[2]], ["Address", r[3]],
          ["Access", r[4]], ["Size", r[5] + " bits"], ["Reset", r[6]]], r[4], r[8]);
      r[7].forEach(function (f, fi) { fieldItems(out, f, fi, r, rh, rp); });
    });
  }
  function itemsOf(key) {
    if (ITEMS[key] || !TEXT[key]) return ITEMS[key] || [];
    var d = TEXT[key], at = key.lastIndexOf("/"), href = pageOf(key), out = [];
    var path = [key.slice(0, at), key.slice(at + 1)];
    add(out, "map", href, [path[0]], path[1], "", [["Component", d.c[0]],
        ["Library", d.c[2]], ["Vendor", d.c[1]], ["Version", d.c[3]]]);
    d.b.forEach(function (b, bi) { blockItems(out, b, bi, href, path); });
    return (ITEMS[key] = out);
  }

  // ---------- matching and ranking ----------
  function texts(it, on) {
    var t = on.name ? [it.name] : [];
    if (on.desc && it.desc) t.push(it.desc);
    if (on.value) it.vals.forEach(function (v) { t.push(String(v[1])); });
    return t;
  }
  function matches(it, terms, on) {
    var t = texts(it, on);
    return terms.every(function (x) { return t.some(function (s) { return x.re.test(s); }); });
  }
  // Exact name, then name prefix, then name contains, then elsewhere; then by kind and length.
  function rank(it, terms) {
    var m = terms[0].re.exec(it.name);
    return !m ? 3 : m[0].length === it.name.length ? 0 : m.index === 0 ? 1 : 2;
  }
  // Every match of every kind, ranked, with counts per kind and the time the search took.
  function searchAll(s, terms, keys, ms) {
    var hits = [], counts = { "": 0 };
    keys.forEach(function (key) {
      itemsOf(key).forEach(function (it) {
        if ((s.acc && it.acc !== s.acc) || !matches(it, terms, s.on)) return;
        counts[it.k] = (counts[it.k] || 0) + 1;
        counts[""]++;
        hits.push({ it: it, r: rank(it, terms) });
      });
    });
    hits.sort(function (a, b) {
      return a.r - b.r || KIND[a.it.k][2] - KIND[b.it.k][2] ||
        a.it.name.length - b.it.name.length || a.it.name.localeCompare(b.it.name);
    });
    return { hits: hits, counts: counts, secs: (Date.now() - ms) / 1000 };
  }
  // The kind tab and the page only choose what to show, so switching them reuses the last
  // search (and its time) instead of searching again.
  var LAST = { key: null, r: null };
  function search(s, terms, keys, ms) {
    var key = JSON.stringify([s.q, s.scope, s.on, s.acc, s.cs, s.w]);
    if (LAST.key !== key) LAST = { key: key, r: searchAll(s, terms, keys, ms) };
    var r = LAST.r;
    return { counts: r.counts, secs: r.secs, hits: s.t ? r.hits.filter(function (x) {
      return x.it.k === s.t;
    }) : r.hits };
  }

  // ---------- highlighting ----------
  function ranges(text, terms) {
    var out = [];
    terms.forEach(function (x) {
      var m, g = x.all;
      g.lastIndex = 0;
      while ((m = g.exec(text))) {
        if (!m[0].length) { g.lastIndex++; continue; }
        out.push([m.index, m.index + m[0].length]);
      }
    });
    return out.sort(function (a, b) { return a[0] - b[0]; });
  }
  function mark(text, terms) {
    var html = "", at = 0;
    text = String(text);
    ranges(text, terms).forEach(function (r) {
      var from = Math.max(r[0], at);
      if (r[1] <= from) return;
      html += esc(text.slice(at, from)) + "<mark>" + esc(text.slice(from, r[1])) + "</mark>";
      at = r[1];
    });
    return html + esc(text.slice(at));
  }
  // A long description is cut to the part around its first match.
  function snippet(text, terms) {
    var rs = ranges(text, terms), from = 0, LIM = 260;
    if (text.length > LIM && rs.length && rs[0][0] > 120) {
      from = text.lastIndexOf(" ", rs[0][0] - 60) + 1;
    }
    var cut = text.slice(from, from + LIM);
    return (from ? "…" : "") + mark(cut, terms) + (from + LIM < text.length ? "…" : "");
  }

  // ---------- the page ----------
  function scopeOptions(scope) {
    function opt(v, label) {
      return '<option value="' + esc(v) + '"' + (v === scope ? " selected" : "") + '>' +
        esc(label) + '</option>';
    }
    return opt("", "Every register map") + NAV.map(function (fo) {
      return '<optgroup label="' + esc(fo[0]) + '">' + opt(fo[0], "All of " + fo[0] + "/") +
        fo[1].map(function (r) { return opt(fo[0] + "/" + r[0], r[0]); }).join("") +
        '</optgroup>';
    }).join("");
  }
  // A toggle chip (checkbox or radio) that keeps the native input, so keyboard and screen
  // readers work as usual; CSS draws the chip.
  function pill(type, name, value, on, label) {
    return '<label class="s-pill"><input type="' + type + '" name="' + name + '" value="' +
      esc(value) + '"' + (on ? " checked" : "") + '><span>' +
      (type === "checkbox" ? icon("check", 12) : "") + esc(label) + '</span></label>';
  }
  function toggle(name, on, label) {
    return '<label class="s-switch"><span>' + label + '</span><input type="checkbox" ' +
      'role="switch" name="' + name + '" value="1"' + (on ? " checked" : "") + '></label>';
  }
  function group(label, body) {
    return '<fieldset class="s-group"><legend class="s-lab">' + label + '</legend>' + body +
      '</fieldset>';
  }
  function filters(s) {
    return '<form class="s-card s-form" id="s-form" aria-label="Search filters">' +
      '<div class="s-card-head"><h2>Refine</h2><a class="s-reset" data-go="1" href="' +
      esc(toQuery({ q: s.q, p: 1, on: { name: true, desc: true, value: true } })) + '">' +
      icon("reset", 12) + 'Reset</a></div>' +
      '<div class="s-group"><label class="s-lab" for="s-in">Look in</label><div ' +
      'class="s-select"><select id="s-in" name="in">' + scopeOptions(s.scope) +
      '</select>' + icon("chevDown", 14) + '</div></div>' +
      group("Match in", '<div class="s-pills">' + pill("checkbox", "on", "name", s.on.name,
        "Names") + pill("checkbox", "on", "desc", s.on.desc, "Descriptions") +
        pill("checkbox", "on", "value", s.on.value, "Values") + '</div>') +
      group("Access", '<div class="s-pills">' + pill("radio", "acc", "", !s.acc, "Any") +
        ACCESS.map(function (a) { return pill("radio", "acc", a, a === s.acc, a); }).join("") +
        '</div>') +
      group("Options", toggle("cs", s.cs, "Match case") + toggle("w", s.w, "Whole words")) +
      '</form>';
  }
  // Collapsed while there are results to look at; open on an empty search.
  function help(open) {
    return '<details class="s-card s-help"' + (open ? " open" : "") + '><summary class="' +
      's-card-head"><h2>Search syntax</h2>' + icon("chevDown", 14) + '</summary><dl>' + [
      ["uart ctrl", "all words match, any order"],
      ['"baud rate"', "exact phrase"],
      ["CTRL*", "<code>*</code> any run within a word"],
      ["ST?T  C.RL*", "in a pattern, <code>?</code> <code>.</code> are one character"],
      ["UART.CTRL", "otherwise a dot is just a dot"],
      ["^EN$  TX|RX", "anchors, alternatives, <code>[RT]X</code> sets"],
      ["/^IRQ_\\d+$/", "a full regular expression"],
      ["0x36", "values; leading zeros ignored"]
    ].map(function (r) {
      return '<div><dt><code>' + esc(r[0]) + '</code></dt><dd>' + r[1] + '</dd></div>';
    }).join("") + '</dl></details>';
  }
  // The last 10 searches (shell.js keeps them), each rerun with the current filters.
  function recentCard(s) {
    var list = SH.recent();
    return '<section class="s-card" aria-label="Recent searches"><div class="s-card-head"><h2>' +
      'Recent</h2>' + (list.length ? '<button type="button" class="s-reset" data-s-clear="1">' +
        icon("x", 12) + 'Clear</button>' : "") + '</div>' + (list.length
        ? '<ul class="s-recent">' + list.map(function (q) {
          return '<li><a data-go="1" class="' + (q === s.q ? "on" : "") + '" href="' +
            esc(toQuery(with_(s, { q: q, p: 1 }))) + '"' + (q === s.q ? ' aria-current="page"'
            : "") + '>' + icon("reset", 13) + '<span class="mono">' + esc(q) + '</span></a></li>';
        }).join("") + '</ul>'
        : '<p class="s-empty-note">Your last 10 searches show here.</p>') + '</section>';
  }
  function shell(s) {
    $("main").innerHTML = '<div class="page s-page"><header class="page-top"><div ' +
      'class="pt-title"><h1>' + (s.q ? "Search results" : "Search") + '</h1></div>' +
      '<span class="muted" id="s-sum" role="status"></span></header><div class="s-layout">' +
      '<div class="s-main"><nav class="s-tabs" id="s-tabs" aria-label="Result kind"></nav>' +
      '<section id="s-results"></section></div><aside class="s-side">' + filters(s) +
      '<div id="s-recent">' + recentCard(s) + '</div>' + help(!s.q) + '</aside></div></div>';
  }
  function tabs(s, counts) {
    $("s-tabs").innerHTML = KINDS.map(function (k) {
      var on = s.t === k[0], n = counts[k[0]] || 0;
      return '<a class="s-tab' + (on ? " active" : "") + (n ? "" : " none") + '" data-go="1" ' +
        'href="' + esc(toQuery(with_(s, { t: k[0], p: 1 }))) + '"' +
        (on ? ' aria-current="page"' : "") + '>' + k[1] + ' <span class="cnt">' +
        n.toLocaleString() + '</span></a>';
    }).join("");
  }
  function crumbs(path) {
    return path.map(function (p) { return '<span>' + esc(p) + '</span>'; }).join(" › ");
  }
  function hit(x, s, terms) {
    var it = x.it, kd = KIND[it.k], none = [];
    return '<li class="s-hit"><div class="s-path">' + icon(kd[1], 13) + crumbs(it.path) +
      '</div><div class="s-head"><a class="s-title mono" href="' + esc(it.href) + '">' +
      mark(it.name, s.on.name ? terms : none) + '</a><span class="chip">' + kd[0] + '</span>' +
      (it.internal ? '<span class="chip internal" title="' + esc(it.internal) + '">Internal ' +
        'only</span>' : "") + '</div>' + (it.desc ? '<p class="s-desc">' +
        snippet(it.desc, s.on.desc ? terms : none) + '</p>' : "") +
      (it.vals.length ? '<dl class="s-vals">' + it.vals.map(function (v) {
        return '<div><dt>' + v[0] + '</dt><dd class="mono">' +
          mark(v[1], s.on.value ? terms : none) + '</dd></div>';
      }).join("") + '</dl>' : "") + '</li>';
  }
  function pager(s, pages) {
    if (pages < 2) return "";
    function link(p, label, cls) {
      return p === s.p ? '<span class="btn sm primary" aria-current="page">' + label + '</span>'
        : '<a class="btn sm' + (cls || "") + '" data-go="1" href="' +
          esc(toQuery(with_(s, { p: p }))) + '">' + label + '</a>';
    }
    var out = s.p > 1 ? [link(s.p - 1, "‹ Previous", " ghost")] : [], p;
    for (p = 1; p <= pages; p++) {
      if (p === 1 || p === pages || Math.abs(p - s.p) <= 3) out.push(link(p, String(p)));
      else if (p === 2 || p === pages - 1) out.push('<span class="muted">…</span>');
    }
    if (s.p < pages) out.push(link(s.p + 1, "Next ›", " ghost"));
    return '<nav class="s-pager" aria-label="Result pages">' + out.join("") + '</nav>';
  }
  function results(s, terms, keys, ms) {
    var r = search(s, terms, keys, ms), pages = Math.ceil(r.hits.length / PER_PAGE) || 1;
    var p = Math.min(s.p, pages), from = (p - 1) * PER_PAGE, lost = keys.filter(function (k) {
      return !TEXT[k];
    });
    s = with_(s, { p: p });
    tabs(s, r.counts);
    $("s-sum").textContent = plural(r.counts[""], "result") + " in " +
      plural(keys.length - lost.length, "register map") + " (" + r.secs.toFixed(2) + " s)";
    $("s-results").innerHTML = (lost.length ? '<p class="s-note">Not searched (no search ' +
      'data; rebuild the site): ' + esc(lost.join(", ")) + '</p>' : "") +
      (r.hits.length ? '<ol class="s-list" start="' + (from + 1) + '">' +
        r.hits.slice(from, from + PER_PAGE).map(function (x) { return hit(x, s, terms); })
          .join("") + '</ol>' + pager(s, pages)
        : '<div class="empty">Nothing matches <b>' + esc(s.q) + '</b>' +
          (s.t ? " among " + KINDS.filter(function (k) { return k[0] === s.t; })[0][1]
            .toLowerCase() : "") + '. Try fewer words, a <code>*</code>, or wider filters.' +
          '</div>');
  }

  // ---------- loading the register maps in scope ----------
  window.REGATLAS_TEXT = function (key, data) { TEXT[key] = data; };
  function done(k) { return LOAD[k] === "done"; }
  function loaded(k) {
    LOAD[k] = "done";
    if (!waitFor) return;
    var n = waitFor.keys.filter(done).length, el = $("s-sum");
    if (el) el.textContent = "Searching… " + n + " / " + waitFor.keys.length + " register maps";
    if (n === waitFor.keys.length) { var w = waitFor; waitFor = null; w.then(); }
  }
  function load(keys, then) {
    waitFor = { keys: keys, then: then };
    keys.forEach(function (k) {
      if (LOAD[k]) return;
      LOAD[k] = "loading";
      loadScript(k, 1);
    });
    if (keys.every(done)) { waitFor = null; then(); }
  }
  // A failed map is tried once more, then stays unsearched (and is listed as such).
  function loadScript(k, retries) {
    var tag = document.createElement("script");
    tag.src = "search-data/" + k.split("/").map(encodeURIComponent).join("/") + ".js";
    tag.onload = function () { loaded(k); };
    tag.onerror = function () {
      tag.remove();
      if (retries) loadScript(k, retries - 1); else loaded(k);
    };
    document.head.appendChild(tag);
  }
  function scopeKeys(scope) {
    var keys = [];
    NAV.forEach(function (fo) {
      fo[1].forEach(function (r) {
        var k = fo[0] + "/" + r[0];
        if (!scope || scope === fo[0] || scope === k) keys.push(k);
      });
    });
    return keys;
  }

  // ---------- running a search ----------
  function scrollTo(restore) {
    var y = 0;
    try { y = restore ? +sessionStorage.getItem(SCROLL_KEY + location.search) || 0 : 0; }
    catch (e) { /* file:// may block storage */ }
    $("main").scrollTop = y;
  }
  function side(s) {
    var at = s.scope.indexOf("/");
    SH.treeSync(at > 0 ? { rep: s.scope } : s.scope ? { f: s.scope } : {});
  }
  function run(restore) {
    var s = params(), ms = Date.now(), c = s.q ? compile(s) : { terms: [] };
    $("search-in").value = s.q;
    document.title = (s.q ? s.q + " - " : "") + "Search · RegAtlas";
    if (c.terms && c.terms.length) SH.remember(s.q);  // a search opened by a link or a URL counts too
    shell(s);
    side(s);
    if (c.error || !c.terms.length) {
      $("s-results").innerHTML = '<div class="empty">' + (c.error ? "Not a valid regular " +
        "expression: " + esc(c.error) : "Type in the search box above and press " +
        "<kbd>Enter</kbd>. The search syntax is beside the filters.") + '</div>';
      return;
    }
    var keys = scopeKeys(s.scope);
    load(keys, function () { results(s, c.terms, keys, ms); scrollTo(restore); });
  }
  function go(href) {
    history.pushState(null, "", href);
    run(false);
  }
  function formState() {
    var f = $("s-form"), s = params(), on = {};
    Array.prototype.forEach.call(f.querySelectorAll('[name="on"]:checked'), function (x) {
      on[x.value] = true;
    });
    return with_(s, { scope: f.elements["in"].value, acc: f.elements.acc.value, on: on,
                      cs: f.elements.cs.checked, w: f.elements.w.checked, p: 1 });
  }

  // ---------- events ----------
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  document.addEventListener("change", function (ev) {
    if (ev.target.closest("#s-form")) go(toQuery(formState()));
  });
  document.addEventListener("click", function (ev) {
    if (ev.target.closest("[data-s-clear]")) {
      SH.forget();
      $("s-recent").innerHTML = recentCard(params());
      return;
    }
    var a = ev.target.closest("a[data-go]");
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
    ev.preventDefault();
    go(a.getAttribute("href"));
  });
  $("main").addEventListener("scroll", function () {
    try { sessionStorage.setItem(SCROLL_KEY + location.search, $("main").scrollTop); }
    catch (e) { /* file:// may block storage */ }
  });
  window.addEventListener("popstate", function () { run(true); });
  SH.init({ prefix: "", index: "index.html", onSearch: function (q) {
    go(toQuery(with_(params(), { q: q, p: 1 })));
  } });
  $("side").innerHTML = '<nav class="side-pages" aria-label="Pages"><a class="nav-item" ' +
    'href="index.html">' + icon("overview", 16) + '<span class="nav-label">All register maps' +
    '</span></a><a class="nav-item active" aria-current="page" href="search.html">' +
    icon("search", 16) + '<span class="nav-label">Search</span></a></nav>' + SH.treeShell("");
  run(true);
})();
