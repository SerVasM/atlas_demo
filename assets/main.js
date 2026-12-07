
(function () {
  "use strict";

  var DATA = JSON.parse(document.getElementById("regmap-data").textContent);
  var C = DATA.component, BLOCKS = C.addressBlocks, ANOM = DATA.anomalies || [], STATS = DATA.stats;
  // Series colors for address blocks; each carries white text at >= 4.5:1 contrast.
  var PALETTE = ["#2a56c6", "#c2410c", "#0b7a53", "#7a55b0", "#be185d", "#0e7490",
                 "#a16207", "#4d7c0f"];
  var ACC = { "read-write": ["RW", "var(--acc-rw)"], "read-only": ["RO", "var(--acc-ro)"],
              "write-only": ["WO", "var(--acc-wo)"] };
  // The Anomalies page exists only where the data has anomalies: the external build leaves
  // them out of the file, so there is nothing to show and no switch to turn it back on.
  var CHECKED = Array.isArray(DATA.anomalies);
  var PAGES = [["overview", "Overview", "overview"], ["devicetree", "Device tree", "tree"]]
    .concat(CHECKED ? [["anomalies", "Anomalies", "warning"]] : []);
  var TITLES = { overview: "Overview", devicetree: "Device tree", anomalies: "Anomalies",
                 guide: "Guide" };
  var VIEWS = ["overview", "devicetree", "guide", "block", "reg"]
    .concat(CHECKED ? ["anomalies"] : []);
  var KEY = "regmap:" + C.id + ":";

  var S = {
    view: "overview", b: 0, r: null, filter: "", sortKey: "addressOffset", sortDir: 1,
    anomType: "all", anomLimit: 100, routeKey: "", dtBase: "",
    value: null, valueText: "", bitsMode: "normal", vals: {}, regsMode: "normal",
    mapMode: "normal", mapOnlyBad: false, calcOpen: false
  };

  // ---------- storage (may be blocked on file:// - always optional) ----------
  function load(name, fallback) {
    try {
      var raw = localStorage.getItem(KEY + name);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function save(name, value) {
    try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  // ---------- helpers ----------
  // fuzzy.js and shell.js are loaded before this file
  var FZ = window.RegmapFuzzy, SH = window.RegmapShell, esc = SH.esc, icon = SH.icon;
  function toInt(v) { return typeof v === "string" ? parseInt(v, 16) : v; }
  function hx(n) { return "0x" + Number(n).toString(16); }
  function pow2(n) { return Math.pow(2, n); }
  function bitRange(off, w) { return w > 1 ? (off + w - 1) + ":" + off : String(off); }
  function plural(n, w) { return n.toLocaleString() + " " + w + (n === 1 ? "" : "s"); }
  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function logScale(v, max, minPct, maxPct) {
    if (v <= 0 || max <= 0) return minPct;
    return Math.max(minPct, (Math.log2(v + 1) / Math.log2(max + 1)) * maxPct);
  }
  function baseOf(i) { return BLOCKS[i].baseAddress; }
  function fullAddr(b, r) {
    return toInt(baseOf(b)) + toInt(BLOCKS[b].registers[r].addressOffset);
  }
  function hrefReg(b, r) { return "#/reg/" + b + "/" + r; }
  function hrefBlock(b) { return "#/block/" + b; }
  function accFill(a) { return (ACC[a] || [0, "var(--acc-na)"])[1]; }
  // Registers and fields the external site leaves out carry `internal` (the reason), only in
  // internal builds.
  function internalChip(item) {
    return item.internal ? ' <span class="chip internal" title="Not published externally: ' +
      esc(item.internal) + '">Internal only</span>' : "";
  }
  function accChip(a) {
    var x = ACC[a] || ["—", "var(--acc-na)"];
    return '<span class="acc" style="background:' + x[1] + '" title="' +
      esc(a || "unspecified") + '">' + x[0] + '</span>';
  }
  function copyable(text) {
    return '<button class="copy mono" data-copy="' + esc(text) + '" title="Copy ' + esc(text) +
      '">' + esc(text) + '</button>';
  }
  function srcChip(b) {
    return b.baseAddressSource === "source"
      ? '<span class="chip src" title="The XML declares a real system base address">source ' +
        'base</span>'
      : '<span class="chip" title="Base 0x0 - positioned by whatever instantiates the block">' +
        'component-relative</span>';
  }

  // ---------- shared visualisation panel ----------
  // Address map, Register layout and Bit layout are the same idea at three zoom levels, so
  // they share one anatomy, top to bottom: header (title, status chip, tools), caption,
  // track, axis (always below the track), legend. Each renderer only fills the slots.
  function vizPanel(o) {
    return '<section class="panel viz ' + (o.cls || "") + '"' + (o.id ? ' id="' + o.id + '"' : "") +
      '><div class="panel-head viz-head"><h2>' + o.title + '</h2>' + (o.status || "") +
      '<span class="viz-tools">' + (o.tools || "") + '</span></div>' +
      '<div class="viz-body"><div class="viz-top"><div class="viz-caption">' + o.caption +
      '</div>' + (o.collapsed ? "" : legend(o.legend || [])) + '</div>' + (o.collapsed ? "" :
      (o.track || "") + (o.axis || "") + scaleNote(o.scale)) + '</div></section>';
  }
  // good | warn | bad | neutral. `attrs` turns it into a button (e.g. to open a popover).
  function statusChip(kind, text, attrs, id) {
    var ic = kind === "good" ? icon("check", 12) : kind === "neutral" ? "" : icon("warning", 12);
    var cls = "chip viz-status" + (kind === "neutral" ? "" : " " + kind);
    var idA = id ? ' id="' + id + '"' : "";
    return attrs
      ? '<button class="' + cls + ' chip-btn"' + idA + ' ' + attrs + '>' + ic + text + '</button>'
      : '<span class="' + cls + '"' + idA + '>' + ic + text + '</span>';
  }
  // One tooltip shape for all three maps: bold name, mono range, meta line, optional
  // description, optional red overlap line, optional "click" hint. Pass null to hide.
  function vizTip(o, x, y) {
    var tip = document.getElementById("tip");
    if (!o) { tip.style.display = "none"; return; }
    tip.innerHTML = '<strong>' + esc(o.name) + '</strong>' +
      (o.range ? '<div class="mono">' + esc(o.range) + '</div>' : "") +
      (o.meta ? '<div>' + esc(o.meta) + '</div>' : "") +
      (o.value ? '<div class="mono">' + esc(o.value) + '</div>' : "") +
      (o.desc ? '<div class="tip-desc">' + esc(o.desc.length > 150 ? o.desc.slice(0, 149) + "…"
        : o.desc) + '</div>' : "") +
      (o.bad ? '<div class="tip-bad">' + esc(o.bad) + '</div>' : "") +
      (o.hint ? '<div class="tip-hint">' + esc(o.hint) + '</div>' : "");
    tip.style.display = "block";
    tip.style.left = Math.min(x + 14, window.innerWidth - 340) + "px";
    tip.style.top = Math.min(y + 16, window.innerHeight - tip.offsetHeight - 8) + "px";
  }
  // One focus behaviour for all three tracks: the container gets .has-focus, the items
  // matching `sel` get .linked; CSS fades everything else and lifts the linked item.
  function focusTrack(track, sel) {
    if (!track) return;
    track.classList.toggle("has-focus", !!sel);
    track.querySelectorAll(".linked").forEach(function (el) { el.classList.remove("linked"); });
    if (sel) track.querySelectorAll(sel).forEach(function (el) { el.classList.add("linked"); });
  }
  // One page top for Overview, block and register pages: a single fixed-height row with the
  // title and chips on the left, the facts as small cards, and an optional right-hand control.
  // The sidebar tree shows where it sits. The row has the same height on all three pages, so
  // the map / layout panel that follows starts at the same y and moving between them looks
  // like only the content changes.
  function pageTop(o) {
    return '<header class="page-top"><div class="pt-title"><h1 title="' +
      esc(o.title) + '">' + esc(o.title) + '</h1>' + (o.chips || "") + '</div>' +
      '<dl class="facts pt-facts">' + o.facts.map(function (f) {
        return '<div><dt>' + f[0] + '</dt><dd>' + f[1] + '</dd></div>';
      }).join("") + '</dl>' +
      (o.right ? '<div class="pt-right">' + o.right + '</div>' : "") + '</header>';
  }
  // The scale line: the one sentence that says how widths relate to size. Defined once, here,
  // so the three maps can never disagree. `log` ones are not proportional and are tinted.
  var SCALE = {
    map: { log: true, text: "Not proportional: block widths are log-scaled and empty address " +
      "ranges are collapsed to ⋯. Order and overlaps are exact." },
    regs: { log: true, text: "Not proportional: register widths are log-scaled so small " +
      "registers stay visible in a large block. Order is exact; hatching is unused space." },
    bits: { log: false, text: "Linear: every bit is one equal column, most significant bit " +
      "on the left." }
  };
  // The number is filled in after layout (updateScale / the print probe), because it comes from
  // the drawing's real pixel widths: bytes of address space per pixel, or pixels per bit.
  function scaleNote(key) {
    if (!key) return "";
    var sc = SCALE[key];
    return '<div class="viz-scale' + (sc.log ? " log" : "") + '">' +
      icon(sc.log ? "warning" : "ruler", 12) + '<span><b>Scale:</b> ' + sc.text +
      '<span class="scale-num mono" data-scale="' + key + '"></span></span></div>';
  }
  function fmtRatio(v) {
    if (v >= 100) return Math.round(v).toLocaleString();
    if (v >= 10) return v.toFixed(0);
    if (v >= 1) return v.toFixed(1).replace(/\.0$/, "");
    return v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }
  // Bit layout: linear, so one exact number. `px` is the drawing's total width.
  function bitsNum(r, px) { return "1 bit = " + fmtRatio(px / (r.size || 32)) + " px"; }
  // Address map / Register layout: log-scaled, so there is no single ratio. Register map the real
  // range - the smallest and largest "bytes of address space per drawn pixel" among the items
  // actually on screen - so the distortion is a number, not just a warning.
  function measureScale(key, root, bi) {
    var lo = Infinity, hi = 0;
    function add(bytes, px) {
      if (bytes > 0 && px > 1) { lo = Math.min(lo, bytes / px); hi = Math.max(hi, bytes / px); }
    }
    function wide(el) { return el.getBoundingClientRect().width; }
    if (key === "bits") {
      var svg = root.querySelector(".bf-svg");
      return svg ? bitsNum(BLOCKS[bi].registers[S.r], parseFloat(svg.getAttribute("width"))) : "";
    }
    if (key === "map") {
      root.querySelectorAll(".lane-seg").forEach(function (el) {
        add(toInt(BLOCKS[+el.dataset.lane].range), wide(el));
      });
    } else {
      root.querySelectorAll(".addr-seg").forEach(function (el) {
        if (el.dataset.ri != null) {
          add((BLOCKS[bi].registers[+el.dataset.ri].size || 32) / 8, wide(el));
        } else if (el.dataset.gap) {
          add(+el.dataset.gap.split(":")[1], wide(el));
        }
      });
    }
    if (!isFinite(lo)) return "";
    var a = "1 : " + fmtRatio(lo), b = "1 : " + fmtRatio(hi);
    return (hi / lo < 1.05 ? a : a + " … " + b) + "  (pixel : bytes)";
  }
  function updateScale() {
    document.querySelectorAll("[data-scale]").forEach(function (el) {
      var panel = el.closest(".panel.viz");
      // Printed copies carry their own numbers (measured at print width); leave them alone.
      if (!panel || el.closest("#print-root")) return;
      el.textContent = measureScale(el.dataset.scale, panel, S.b);
    });
  }
  // Every legend entry is defined once, so the three panels can never drift apart.
  var LEGEND = {
    rw: ["sw-rw", "read-write"], ro: ["sw-ro", "read-only"], wo: ["sw-wo", "write-only"],
    rsv: ["sw-rsv", "reserved"], blocks: ["sw-blocks", "one color per block"],
    bad: ["sw-bad", "overlapping"], gap: ["sw-rsv", "unmapped range (⋯ size)"]
  };
  function legend(keys) {
    if (!keys.length) return "";
    return '<div class="viz-legend">' + keys.map(function (k) {
      return '<span class="lg"><span class="lg-sw ' + LEGEND[k][0] + '"></span>' + LEGEND[k][1] +
        '</span>';
    }).join("") + '</div>';
  }

  // ---------- toast + copy ----------
  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, 1600);
  }
  // The async clipboard API can be refused for file:// pages, so fall back to execCommand.
  // `label` names what was copied in the toast when the text itself is too long to show.
  function copyText(text, label) {
    var done = "Copied " + (label || text);
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) { /* nothing more to try */ }
      ta.remove();
      toast(done);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(done); }, fallback);
    } else {
      fallback();
    }
  }

  // ---------- routing ----------
  // Every destination is a real #/ link, so back/forward, middle-click and shared links work.
  function parseHash() {
    var p = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    var v = p[0] || "overview", b = +p[1], r = +p[2];
    if (VIEWS.indexOf(v) < 0) v = "overview";
    if (isNaN(b) || !BLOCKS[b]) b = 0;
    if (v === "reg" && !BLOCKS[b].registers[r]) v = "block";
    return { view: v, b: b, r: v === "reg" ? r : null };
  }
  function route() {
    var p = parseHash();
    if (p.view === "block" && (S.view !== "block" || p.b !== S.b)) S.filter = "";
    S.view = p.view;
    S.b = p.b;
    S.r = p.r;
    var key = p.view + "/" + p.b + "/" + p.r, fresh = key !== S.routeKey;
    // Arriving at a register shows the value you gave it earlier (if any), else starts empty.
    if (fresh) loadRegValue(p);
    S.routeKey = key;
    render(fresh);
    syncNav();
    document.body.classList.remove("nav-open");
  }
  function go(h) {
    if (location.hash === h) route();
    else location.hash = h;
  }
  // Re-renders the current view. `fresh` (a new destination) resets the scroll position;
  // an in-place update (sorting, nudging a block) keeps it.
  function render(fresh) {
    var main = document.getElementById("main"), keep = main.scrollTop;
    var fn = { overview: renderOverview, devicetree: renderDeviceTree,
               anomalies: renderAnomalies, guide: renderGuide,
               block: renderBlock, reg: renderRegister }[S.view];
    main.innerHTML = fn();
    document.title = (S.view === "reg" ? BLOCKS[S.b].registers[S.r].name
      : S.view === "block" ? BLOCKS[S.b].name : TITLES[S.view]) + " · " + C.name;
    hlField = null;
    // Full-screen map only exists on the Overview; leaving it drops back to the card.
    if (S.view !== "overview" && S.mapMode === "max") {
      S.mapMode = load("mapMode", "normal");
    }
    document.body.classList.toggle("map-max",
      S.view === "overview" && S.mapMode === "max");
    main.scrollTop = fresh ? 0 : keep;
    syncIssues();
    hlReg = null;
    // The bit layout is drawn at a fixed pitch first, then redrawn to the real track width -
    // and again whenever that width changes (window resize, sidebar resize, late layout).
    if (S.view === "reg") watchBits();
    updateScale();
    fitLabels(main);
  }
  var bitsObserver = null, bitsW = 0;
  function watchBits() {
    var host = document.getElementById("bf");
    if (bitsObserver) bitsObserver.disconnect();
    bitsW = 0;
    if (!host) return;
    bitsObserver = new ResizeObserver(function () {
      if (host.clientWidth !== bitsW) { bitsW = host.clientWidth; paintBits(); }
    });
    bitsObserver.observe(host);
  }
  // ---------- sidebar ----------
  // The page links on top, then the site tree (shell.js): every folder, register map, block and
  // register, with this register map open on the current page. Built once; navigating only
  // re-renders the tree (a few thousand rows at most), so its scroll position survives.
  var SELF = decodeURIComponent(location.pathname.split("/").slice(-2).join("/"))
    .replace(/\.html$/i, "");
  var OWN = {};
  // This register map's registers for the tree: name, offset and field names take part in the filter.
  function ownRegs(bi) {
    return OWN[bi] || (OWN[bi] = BLOCKS[bi].registers.map(function (r, ri) {
      return { i: ri, n: r.name, o: r.addressOffset, a: toInt(r.addressOffset),
               hay: (r.name + " " + r.addressOffset + " " + r.fields.map(function (f) {
                 return f.name;
               }).join(" ")).toLowerCase() };
    }));
  }
  // The tree entry nav.js would hold for this register map, for a register map opened without nav.js.
  function selfNav() {
    var at = SELF.lastIndexOf("/");
    return [[SELF.slice(0, at), [[SELF.slice(at + 1), C.name, BLOCKS.map(function (b) {
      return [b.name, b.baseAddress, b.registers.length];
    }), C.library]]]];
  }
  function buildNav() {
    var pages = PAGES.map(function (p) {
      var cnt = p[0] === "anomalies"
        ? '<span class="cnt' + (ANOM.length ? " warn" : "") + '">' + ANOM.length + '</span>' : "";
      return '<a class="nav-item" id="nav-' + p[0] + '" href="#/' + p[0] + '">' + icon(p[2], 16) +
        '<span class="nav-label">' + p[1] + '</span>' + cnt + '</a>';
    }).join("");
    document.getElementById("side").innerHTML =
      '<nav class="side-pages" aria-label="Pages">' + pages + '</nav>' +
      SH.treeShell("Filter this register map") +
      '<div class="side-foot"><a class="nav-item" id="nav-guide" href="#/guide">' +
      icon("help", 16) + '<span class="nav-label">Guide &amp; shortcuts</span><kbd>?</kbd>' +
      '</a></div>';
  }
  // Highlights the page link (Overview, Device tree, ...) and the tree path to this page.
  function syncNav() {
    document.querySelectorAll(".side-pages .nav-item, .side-foot .nav-item")
      .forEach(function (el) {
        var on = el.id === "nav-" + S.view;
        el.classList.toggle("active", on);
        if (on) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
      });
    SH.treeSync({ rep: SELF, b: S.view === "block" || S.view === "reg" ? S.b : null,
                  r: S.view === "reg" ? S.r : null });
  }

  // ---------- register detail: decoder, bitfield, field table ----------
  var CUR_SEGS = [], hlField = null;
  function resetValue(r) {
    var v = 0;
    r.fields.forEach(function (f) {
      var rv = f.resets.length ? toInt(f.resets[0].value) : 0;
      if (!isNaN(rv)) v += (rv % pow2(f.bitWidth)) * pow2(f.bitOffset);
    });
    return v;
  }
  function fieldReset(f) { return f.resets.length ? toInt(f.resets[0].value) : null; }
  // A register's reset value as bits, exact at any width and clipped to the register's size:
  // a field declared past the last bit (bad source data) cannot make it wider.
  function resetBits(r) {
    var size = r.size || 32, bits = [];
    while (bits.length < size) bits.push(0);
    r.fields.forEach(function (f) {
      var p = f.resets.length ? parseValue(f.resets[0].value, f.bitWidth) : null;
      if (!p || !p.ok || !p.bits) return;
      for (var k = 0; k < f.bitWidth && f.bitOffset + k < size; k++) bits[f.bitOffset + k] = p.bits[k];
    });
    return bits;
  }
  function resetText(r) { return bitsHex(resetBits(r), 0, r.size || 32); }
  // The calculator's value for a register: what you typed, else its reset value.
  function regBits(b, ri) {
    var r = BLOCKS[b].registers[ri], hex = S.vals[regKey(b, ri)];
    var p = hex ? parseValue(hex, r.size || 32) : null;
    return p && p.ok && p.bits ? p.bits : resetBits(r);
  }

  // ---- register value (calculation only: nothing is stored, sent or written) ----
  // A value is held as an array of bits, index 0 = least significant, built from hex digits, so
  // it is exact for any register width (a JS number loses bits above 2^53).
  // parseValue("0xDEAD_BEEF", 32) -> { ok: true, bits: [...], hex: "0xdeadbeef" }
  //                                 or { ok: false, msg: "..." }; "" -> { ok: true, bits: null }.
  function parseValue(text, size) {
    var s = String(text || "").replace(/[\s_]/g, "");
    if (/^0x/i.test(s)) s = s.slice(2);
    if (!s && !/^\s*0x\s*$/i.test(String(text || ""))) return { ok: true, bits: null, hex: "" };
    if (!s) return { ok: false, msg: "Type the digits after 0x" };
    if (!/^[0-9a-f]+$/i.test(s)) return { ok: false, msg: "Not a hex number (0-9, a-f)" };
    var bits = [], i, d, k;
    for (i = s.length - 1; i >= 0; i--) {
      d = parseInt(s.charAt(i), 16);
      for (k = 0; k < 4; k++) bits.push((d >> k) & 1);
    }
    while (bits.length > size && !bits[bits.length - 1]) bits.pop();
    if (bits.length > size) {
      return { ok: false, msg: "Value is " + bits.length + " bits wide; this register has " + size };
    }
    while (bits.length < size) bits.push(0);
    return { ok: true, bits: bits, hex: bitsHex(bits, 0, size) };
  }
  // Hex text of bits [lo, lo+n), padded to whole digits ("0x" prefix).
  function bitsHex(bits, lo, n) {
    // Digits are grouped from the least significant bit, so a 10-bit slice is 3 digits whose
    // top one holds only 2 bits - not 4+4+2 counted from the top.
    var out = "", i, k, d;
    for (i = lo; i < lo + n; i += 4) {
      d = 0;
      for (k = 0; k < 4 && i + k < lo + n; k++) d |= (bits[i + k] || 0) << k;
      out = d.toString(16) + out;
    }
    return "0x" + (out || "0");
  }
  // Values live in S.vals ("block:register" -> hex text) for as long as you browse this
  // register map, so a value typed in the block table shows in that register's bit layout and a bit
  // flipped there shows back in the table. Nothing is written to disk and a reload clears it.
  function regKey(b, r) { return b + ":" + r; }
  // Only values that differ from the register's reset get an entry, so a register at its
  // reset value is unchanged and the "changed" marks and counts mean what they say.
  function setVal(b, ri, hex) {
    if (hex && hex !== resetText(BLOCKS[b].registers[ri])) S.vals[regKey(b, ri)] = hex;
    else delete S.vals[regKey(b, ri)];
  }
  function storeVal(b, r, parsed) {
    if (!parsed.ok) return;  // half-typed text never replaces the last good value
    setVal(b, r, parsed.bits ? parsed.hex : "");
  }
  function loadRegValue(p) {
    // The box starts on the register's value: what you typed earlier, else its reset value.
    var r = p.view === "reg" ? BLOCKS[p.b].registers[p.r] : null;
    var text = r ? S.vals[regKey(p.b, p.r)] || resetText(r) : "";
    S.valueText = text;
    S.value = r ? parseValue(text, r.size || 32) : null;
  }
  function valCount(bi) {
    var n = 0, k;
    for (k in S.vals) if (k.indexOf(bi + ":") === 0) n++;
    return n;
  }
  // One field's slice of the value: { hex, num } (num is null above 53 bits, where numbers
  // would be inexact), clipped to the register's last bit for fields declared past it.
  function fieldValue(bits, f, size) {
    var n = Math.max(0, Math.min(f.bitWidth, size - f.bitOffset)), num = 0, i;
    if (n <= 0) return { hex: "0x0", num: 0, bits: 0 };
    if (n > 53) num = null;
    else for (i = n - 1; i >= 0; i--) num = num * 2 + (bits[f.bitOffset + i] || 0);
    return { hex: bitsHex(bits, f.bitOffset, n), num: num, bits: n };
  }
  // The enumerated value equal to the slice (compared numerically: 0x3 matches 0x03), or null.
  function enumMatch(f, fv) {
    if (fv.num == null) return null;
    for (var i = 0; i < f.enumeratedValues.length; i++) {
      if (toInt(f.enumeratedValues[i].value) === fv.num) return f.enumeratedValues[i];
    }
    return null;
  }
  function segments(r) {
    var segs = r.fields.map(function (f, i) { return { f: f, i: i, off: f.bitOffset,
      w: f.bitWidth }; });
    (r.bitGaps || []).forEach(function (g) {
      segs.push({ f: null, off: g.start, w: g.end - g.start + 1 });
    });
    return segs.sort(function (a, c) { return a.off - c.off; });
  }
  // MSB on the left. No field names on the bar (hover or the Fields table), like the other two
  // maps; only "Reserved" gaps are labelled. Track first, then the bit numbers (the axis).
  // `width` is the pixel width to fill (the panel's track); the bit pitch is derived from it
  // so the bar spans the whole row. Without it (print, first paint) a fixed 26px pitch.
  // `val` (parsed value bits) adds a 0/1 under every bit and dims zero-valued fields;
  // `slim` draws only the bar (collapsed panel), with each field's value inside when it fits;
  // `edit` (the interactive page only) makes every bit of the 0/1 row a button that flips it.
  function bitfieldSvg(r, width, val, slim, edit) {
    var BITS = r.size || 32, segs = segments(r);
    var W = width ? Math.max(14, width / BITS) : 26;
    var barY = 2, barH = 28;  // the same height as the Register layout bar (.addr-bar)
    // Rows under the bar, top to bottom: the 0/1 digits (only with a value), then the bit
    // numbers. The slim bar has neither.
    var digY = barY + barH + 12, showDig = !slim && !!val;
    var numY = slim ? 0 : (showDig ? digY + 15 : barY + barH + 13);
    var digits = "";
    if (showDig) {
      for (var bi = BITS - 1; bi >= 0; bi--) {
        var cxd = (BITS - 1 - bi) * W + W / 2;
        digits += '<text x="' + cxd + '" y="' + digY + '" text-anchor="middle" class="bf-dig' +
          (val[bi] ? " one" : "") + '">' + (val[bi] ? 1 : 0) + '</text>';
        if (edit) {
          digits += '<rect class="bf-bit" data-bit="' + bi + '" role="button" tabindex="0" ' +
            'x="' + (cxd - W / 2) + '" y="' + (digY - 13) + '" width="' + W + '" height="18" ' +
            'aria-label="Bit ' + bi + ' is ' + (val[bi] ? 1 : 0) + ', flip it"></rect>';
        }
      }
    }
    var body = segs.map(function (s, si) {
      // A field declared past the register's last bit (bad source data) is drawn only up to
      // bit BITS-1; its cut edge gets a red marker and the axis says where it really ends.
      var top = s.off + s.w, past = top > BITS;
      if (s.off >= BITS) return "";
      var dw = Math.min(top, BITS) - s.off;
      var x = (BITS - (s.off + dw)) * W, w = dw * W, cx = x + w / 2;
      var name = s.f ? s.f.name : "Reserved", label = "", fv = null;
      if (val && s.f) fv = fieldValue(val, s.f, BITS);
      else if (val) fv = fieldValue(val, { bitOffset: s.off, bitWidth: s.w }, BITS);
      // Field names are not drawn (hover or the Fields table name them): only "Reserved" gaps
      // and, on the slim bar with a value typed, each field's value.
      var text = s.f ? (slim && fv ? fv.hex : "") : "Reserved";
      if (text && w > text.length * 6.6 + 10) {
        label = '<text x="' + cx + '" y="' + (barY + barH / 2 + 4) + '" text-anchor="middle" ' +
          'class="bf-in' + (s.f ? "" : " rsv") + '">' + esc(text) + '</text>';
      }
      // 2px gap between fields (1px trimmed each side) like the other tracks, but the
      // outermost edges stay flush so the bar spans the full width.
      var l = s.off + dw === BITS ? 0 : 1, rt = s.off === 0 ? 0 : 1;
      var zero = fv && s.f && fv.num === 0;
      return '<g data-seg="' + si + '"' + (s.f ? ' data-f="' + s.i + '"' : "") +
        ' class="' + (past ? "bf-past " : "") + (zero ? "bf-zero" : "") + '">' +
        '<rect class="bf-rect' + (s.f ? "" : " rsv") + '" x="' + (x + l) + '" y="' + barY +
        '" width="' + (w - l - rt) + '" height="' + barH + '" rx="5" style="fill:' +
        (s.f ? accFill(s.f.access) : "url(#hatch)") + '"></rect>' +
        (past ? '<rect class="bf-cut" x="' + x + '" y="' + barY + '" width="4" height="' + barH +
          '"></rect>' : "") + label +
        (slim ? "" : '<text x="' + cx + '" y="' + numY + '" text-anchor="middle" class="bf-num' +
        (past ? " bad" : "") + '">' + (past ? "⚠ " : "") + bitRange(s.off, s.w) + '</text>') +
        '</g>';
    }).join("");
    var w = Math.round(BITS * W);
    var h = slim ? barY + barH + 2 : numY + 8;
    return '<svg class="bf-svg' + (slim ? " slim" : "") + '" width="' + w + '" height="' + h +
      '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Bit layout of ' + esc(r.name) +
      '">' + digits + body + '</svg>';
  }
  // This register's value bits: typed, else reset. Shown whether or not the calculator is
  // open; the calculator only adds the box to type into.
  function curValue() { return regBits(S.b, S.r); }
  // Redraw the bit layout at the track's current width (first paint, value changes, resizing).
  function paintBits() {
    var host = document.getElementById("bf");
    if (!host || S.view !== "reg") return;
    var r = BLOCKS[S.b].registers[S.r];
    // The track has 2px padding each side, like the other two tracks.
    host.innerHTML = bitfieldSvg(r, host.clientWidth - 4, curValue(), S.bitsMode === "min",
      true);
    hlField = null;
    updateScale();
  }
  // `val` (parsed value bits, optional) adds a Value column: each field's slice in hex, the
  // matching enumerated name, and a mark when it differs from the field's reset.
  // A long or multi-line description would make one row taller than the whole table, so the
  // interactive table shows two lines and a "more" toggle; printed copies show it all.
  function fieldDesc(text, interactive) {
    var d = String(text || "").trim();
    if (!d) return '<span class="muted">No description</span>';
    if (!interactive || (d.length <= 150 && d.indexOf("\n") < 0)) return esc(d);
    return '<div class="fdesc clamp">' + esc(d) + '</div>';
  }
  // Under the description: "more" (only for text that is actually clamped) and the folded
  // enumerated values, side by side so they cost one line, not two.
  function fieldMeta(f, enums, interactive) {
    var d = String(f.description || "").trim();
    var long = interactive && (d.length > 150 || d.indexOf("\n") >= 0);
    if (!long && !enums) return "";
    if (!interactive) return enums;
    return '<div class="fmeta">' + (long ? '<button class="more" data-more="1" ' +
      'aria-expanded="false">more</button>' : "") + enums + '</div>';
  }
  function fieldTable(r, interactive, val) {
    var BITS = r.size || 32;
    var list = r.fields.map(function (f, i) { return { f: f, i: i }; })
      .sort(function (a, c) { return c.f.bitOffset - a.f.bitOffset; });
    var body = list.map(function (x) {
      var f = x.f, reset = f.resets.map(function (y) { return y.value; }).join(", ");
      var fv = val ? fieldValue(val, f, BITS) : null, hit = fv ? enumMatch(f, fv) : null;
      // Interactive pages fold the enumerated values away (a field can have dozens); the
      // summary still shows the matching name. Printed copies keep them open.
      var enums = f.enumeratedValues.length ? '<details class="enums"' + (interactive ? "" :
        " open") + '><summary>' + plural(f.enumeratedValues.length, "value") +
        (hit ? ' <span class="en-hit">= ' + esc(hit.name) + '</span>' : "") + '</summary>' +
        '<div class="enum-grid">' + f.enumeratedValues.map(function (e) {
          return '<div class="enum' + (hit === e ? " on" : "") + '"><span class="mono">' +
            esc(e.value) + '</span><span class="en-name">' + esc(e.name) +
            '</span><span class="en-desc">' + esc(e.description) + '</span></div>';
        }).join("") + '</div></details>' : "";
      var past = f.bitOffset + f.bitWidth > BITS;
      var rs = fieldReset(f), differs = fv && rs != null && fv.num != null && fv.num !== rs;
      var valCell = val ? '<td class="nowrap val-cell"><span class="mono' +
        (fv.num === 0 ? " zero" : "") + '">' + esc(fv.hex) + '</span>' +
        (hit ? ' <span class="chip en-chip" title="Matches this enumerated value">' +
          esc(hit.name) + '</span>' : "") +
        (differs ? ' <span class="chip warn" title="Differs from the reset value ' +
          esc(reset) + '">≠ reset</span>' : "") + '</td>' : "";
      return '<tr data-f="' + x.i + '"><td class="mono nowrap">' + bitRange(f.bitOffset,
        f.bitWidth) + (past ? '<div><span class="chip bad past-chip" title="Declared ' +
          'beyond the register’s ' + BITS + ' bits - check the source XML">' +
          icon("warning", 11) + 'past bit ' + (BITS - 1) + '</span></div>' : "") +
        '</td><td class="f-name">' + esc(f.name) + internalChip(f) + (f.modifiedWriteValue
          ? ' <span class="chip" title="Write semantics">' + esc(f.modifiedWriteValue)
            + '</span>' : "") +
        '</td><td>' + accChip(f.access) + '</td><td class="nowrap">' + (reset
          ? (interactive ? copyable(reset) : '<span class="mono">' + esc(reset) + '</span>')
          : '<span class="muted">—</span>') + '</td>' + valCell +
        '<td class="desc">' + fieldDesc(f.description, interactive) + fieldMeta(f, enums,
          interactive) + '</td></tr>';
    }).join("");
    return '<table class="ftable"><thead><tr><th>Bits</th><th>Field</th><th>Access</th>' +
      '<th>Reset</th>' + (val ? '<th>Value</th>' : "") + '<th>Description</th></tr></thead>' +
      '<tbody>' + (body || '<tr><td colspan="6" class="muted">This register declares no fields.' +
      '</td></tr>') + '</tbody></table>';
  }
  // The Value box and its Reset button, in the Fields panel header: the value belongs to the
  // whole register (diagram and table), not to the diagram. The box keeps what was typed
  // (S.valueText) when the page repaints.
  // The calculator is one toggle button; the input, Reset and a one-line hint exist only while
  // it is open (S.calcOpen, remembered per register map). Values show either way.
  function calcToggle() {
    return '<button class="btn sm calc-btn" data-calc="1" aria-expanded="' + S.calcOpen +
      '" title="Show or hide the value calculator">Value calculator' +
      icon(S.calcOpen ? "chevUp" : "chevDown", 14) + '</button>';
  }
  // The register page's calculator: error line, hint, the hex input, Reset, and the toggle.
  // Only register pages have one; block pages show the values it sets. The box holds the
  // value itself (typed, else reset), ready to edit; emptied, it still means the reset value.
  // `o` = { id, msgId, attr (for the data-*-reset button), label, hint, placeholder,
  // resetTitle, text, parsed }.
  function valueTools(o) {
    var bad = o.parsed && !o.parsed.ok;
    if (!S.calcOpen) return '<span class="val-tool">' + calcToggle() + '</span>';
    return '<span class="val-tool"><span class="val-msg" id="' + o.msgId + '" role="alert">' +
      (bad ? esc(o.parsed.msg) : "") + '</span><span class="val-hint">' + o.hint + '</span>' +
      '<span class="val-box' + (bad ? " bad" : "") + '"><input id="' + o.id + '" class="mono" ' +
      'type="text" placeholder="' + esc(o.placeholder) + '" autocomplete="off" ' +
      'spellcheck="false" aria-label="' + o.label + '" aria-describedby="' + o.msgId +
      '" value="' + esc(o.text) + '"' + (bad ? ' aria-invalid="true"' : "") + '></span>' +
      '<button class="btn sm" data-' + o.attr + '-reset="1" title="' + o.resetTitle + '">' +
      icon("reset", 13) + 'Reset</button>' + calcToggle() + '</span>';
  }
  // Repaint a value box in place after typing, so the input keeps focus and the cursor.
  function showParsed(id, msgId, p) {
    var input = document.getElementById(id);
    if (!input) return;  // the calculator is closed
    input.parentNode.classList.toggle("bad", !p.ok);
    document.getElementById(msgId).textContent = p.ok ? "" : p.msg;
  }
  // Collapse / expand arrow for the Bit layout ("bits") and the Register layout ("regs").
  function collapseToggle(kind, min, noun) {
    return '<button class="icon-btn sm" data-' + kind + '-mode="' + (min ? "normal" : "min") +
      '" aria-label="' + (min ? "Expand " : "Collapse ") + noun + '" title="' + (min ? "Expand " +
      noun : "Collapse to the coloured bar - more room for the table") + '">' +
      icon(min ? "chevDown" : "chevUp", 15) + '</button>';
  }
  // Expanded: the full Bit layout panel. Collapsed: only the coloured bar (with a small arrow to
  // bring the rest back) - no header, caption, numbers, scale or legend.
  function bitsBlock(r, BITS, min) {
    if (min) {
      return '<section class="panel bits-slim"><div class="bf-wrap viz-track" id="bf">' +
        bitfieldSvg(r, 0, curValue(), true) + '</div>' + collapseToggle("bits", true,
        "the diagram") + '</section>';
    }
    return vizPanel({
      title: "Bit layout", cls: "bits-panel",
      status: '<span class="chip viz-status" id="bits-status">' + esc(statusText(BITS)) +
        '</span>',
      tools: collapseToggle("bits", false, "the diagram"),
      caption: plural(r.fields.length, "field") + ' · hover a field for details · click a ' +
        'bit to flip it',
      scale: "bits",
      // The SVG draws its own bit-number axis under the bar.
      track: '<div class="bf-wrap viz-track" id="bf">' +
        bitfieldSvg(r, 0, curValue(), false, true) + '</div>',
      legend: ["rw", "ro", "wo", "rsv"]
    });
  }
  function statusText(BITS) {
    return BITS + " bits · " + bitsHex(curValue(), 0, BITS) +
      (S.vals[regKey(S.b, S.r)] ? "" : " (reset)");
  }
  function renderRegister() {
    var b = BLOCKS[S.b], r = b.registers[S.r], n = b.registers.length, BITS = r.size || 32;
    var rv = resetValue(r), min = S.bitsMode === "min";
    CUR_SEGS = segments(r);
    function step(d, ic, lbl, key) {
      var to = S.r + d;
      return to < 0 || to >= n ? '<span class="icon-btn disabled" aria-hidden="true">' + icon(ic,
        16) + '</span>'
        : '<a class="icon-btn" href="' + hrefReg(S.b, to) + '" title="' + lbl + ': ' +
          esc(b.registers[to].name) + ' (' + key + ')" aria-label="' + lbl + '">' + icon(ic, 16)
            + '</a>';
    }
    var facts = [["Offset", copyable(r.addressOffset)], ["Full address", copyable(hx(fullAddr(S.b,
      S.r)))], ["Reset value", copyable(hx(rv))], ["Size", BITS + " bits"],
      ["Fields", String(r.fields.length)]];
    if (BLOCKS.length > 1) {
      facts.push(["Block", '<a href="' + hrefBlock(S.b) + '">' + esc(b.name) + '</a>']);
    }
    // A fill page like Overview and block pages: the Fields panel takes the rest of the window
    // and scrolls inside, so a 31-field register never pushes the title bar and pager away.
    return '<div class="page fill reg-page">' + pageTop({
        title: r.name, chips: accChip(r.access) + internalChip(r), facts: facts,
        right: '<div class="pager">' + step(-1, "left", "Previous register", "k") +
          '<span class="muted">' + (S.r + 1) + ' / ' + n + '</span>' +
          step(1, "right", "Next register", "j") + '</div>'
      }) +
      bitsBlock(r, BITS, min) +
      // The register description lives here, below the bit layout, so it never pushes the
      // layout panel down - that panel starts at the same y as on the other two pages.
      '<section class="panel grow fields-panel"><div class="panel-head fields-head">' +
      '<h2>Fields</h2><span class="muted">' + plural(r.fields.length, "field") +
      ', MSB first</span>' + (r.description ? '<span class="reg-desc" title="' +
        esc(r.description) + '">' + esc(r.description) + '</span>' : "") +
      valueTools({ id: "reg-val", msgId: "val-msg", attr: "val", label: "Register value in hex",
        hint: "Starts at the reset value · type hex or click bits · not saved",
        placeholder: "0x…", text: S.valueText, parsed: S.value,
        resetTitle: "Back to the reset value, " + resetText(r) }) + '</div>' +
      '<div id="ft" class="tscroll">' + fieldTable(r, true, curValue()) + '</div></section></div>';
  }
  // Flip one bit of the value (starting from the reset value when nothing is typed) and write
  // the result back into the Value box, so the box, the diagram and the table always agree.
  function flipBit(i) {
    var r = BLOCKS[S.b].registers[S.r], size = r.size || 32, wasClosed = !S.calcOpen;
    S.calcOpen = true;  // flipping a bit is using the calculator, so open it
    save("calcOpen", true);
    var bits = curValue().slice();
    bits[i] = bits[i] ? 0 : 1;
    var text = bitsHex(bits, 0, size);
    if (wasClosed) {
      applyValue(text);
      render(false);
    } else {
      document.getElementById("reg-val").value = text;
      applyValue(text);
    }
    // The diagram was redrawn, so give keyboard focus back to the same bit.
    document.querySelector('#bf [data-bit="' + i + '"]').focus({ preventScroll: true });
  }
  // Called on every keystroke / Reset: repaint only what depends on the value, so the input
  // keeps focus and the cursor position. Empty text means the reset value.
  function applyValue(text) {
    var r = BLOCKS[S.b].registers[S.r];
    S.valueText = text;
    S.value = parseValue(text, r.size || 32);
    storeVal(S.b, S.r, S.value);
    showParsed("reg-val", "val-msg", S.value);
    var st = document.getElementById("bits-status");
    if (st) st.textContent = statusText(r.size || 32);
    paintBits();
    document.getElementById("ft").innerHTML = fieldTable(r, true, curValue());
    hlField = null;
  }
  // Field <-> table row: the row gets .hl, the diagram fades all but that field.
  function highlightField(i) {
    if (hlField === i) return;
    hlField = i;
    document.querySelectorAll("tr[data-f].hl").forEach(function (el) {
      el.classList.remove("hl");
    });
    focusTrack(document.querySelector("#bf .bf-svg"), i == null ? null : 'g[data-f="' + i + '"]');
    if (i == null) return;
    var row = document.querySelector('tr[data-f="' + i + '"]');
    if (row) row.classList.add("hl");
  }
  function showTip(seg, x, y) {
    if (!seg) return vizTip(null);
    var f = seg.f;
    if (!f) {
      return vizTip({ name: "Reserved", range: "bits " + bitRange(seg.off, seg.w),
                      meta: plural(seg.w, "bit") + " with no field" }, x, y);
    }
    var bits = curValue(), fv = bits ? fieldValue(bits, f, BLOCKS[S.b].registers[S.r].size || 32)
      : null, hit = fv ? enumMatch(f, fv) : null;
    vizTip({ name: f.name, range: "bits " + bitRange(f.bitOffset, f.bitWidth),
             meta: (f.access || "unspecified") + " · " + plural(f.bitWidth, "bit") +
               (f.enumeratedValues.length ? " · " + plural(f.enumeratedValues.length,
                 "enumerated value") : ""),
             value: fv ? "= " + fv.hex + (hit ? " (" + hit.name + ")" : "") : null,
             desc: f.description }, x, y);
  }

  // ---------- address map (read-only, shown on the Overview) ----------
  // A plain card, not pinned: it shows where every block sits and which collide.
  function placedBlocks() {
    return BLOCKS.map(function (b, i) {
      var base = toInt(baseOf(i));
      return { i: i, block: b, base: base, end: base + toInt(b.range) - 1 };
    }).sort(function (a, c) { return a.base - c.base || a.end - c.end; });
  }
  function blockOverlaps(rows) {
    rows = rows || placedBlocks();
    var out = [];
    for (var a = 0; a < rows.length; a++) {
      for (var c = a + 1; c < rows.length; c++) {
        if (rows[c].base > rows[a].end) break;
        out.push([rows[a], rows[c]]);
      }
    }
    return out;
  }
  function assignLanes(rows) {
    var laneEnd = [];
    rows.forEach(function (r) {
      var lane = -1;
      for (var i = 0; i < laneEnd.length; i++) {
        if (laneEnd[i] < r.base) { lane = i; break; }
      }
      if (lane < 0) { lane = laneEnd.length; laneEnd.push(r.end); }
      else laneEnd[lane] = r.end;
      r.lane = lane;
    });
    return rows;
  }
  // Gap-collapsed scale: every block boundary is a breakpoint and each interval between
  // two breakpoints becomes a grid column. Covered intervals get log-scaled widths, so a
  // 4 KB block stays readable next to a 64 MB one; empty intervals collapse to a fixed-width
  // "⋯ size" break. Order and overlaps stay exact; widths are deliberately not to scale.
  var MAX_LANES = 5;
  // `cap` limits the visible rows (the card); the maximized overlay passes 0 for no cap.
  function laneGrid(rows, laneCount, bad, cap) {
    var pts = [];
    rows.forEach(function (r) { pts.push(r.base, r.end + 1); });
    pts = pts.sort(function (a, c) { return a - c; })
      .filter(function (p, k, a) { return k === 0 || p !== a[k - 1]; });
    var cols = [], colOf = {};
    pts.forEach(function (s, k) {
      colOf[s] = k + 1;
      if (k === pts.length - 1) return;
      var e = pts[k + 1];
      cols.push({ start: s, len: e - s,
                  covered: rows.some(function (r) { return r.base < e && r.end + 1 > s; }) });
    });
    var tmpl = cols.map(function (c) {
      return c.covered ? "minmax(36px," + Math.max(1, Math.log2(c.len)).toFixed(2) + "fr)"
        : "64px";
    }).join(" ");
    // Lanes are links to the block page; the hover card (showBlockTip) replaces title=.
    var segs = rows.map(function (r) {
      return '<a class="lane-seg' + (bad[r.i] ? " bad" : "") + '" href="' + hrefBlock(r.i) +
        '" data-lane="' + r.i + '" aria-label="' + esc(r.block.name) + ', ' + hx(r.base) +
        ' to ' + hx(r.end) + (bad[r.i] ? ", overlapping" : "") + '" style="grid-column:' +
        colOf[r.base] + '/' + colOf[r.end + 1] + ';grid-row:' + (r.lane + 1) + ';background:' +
        PALETTE[r.i % PALETTE.length] + '"><span>' + esc(r.block.name) + '</span></a>';
    }).join("");
    var marks = cols.map(function (c, k) {
      if (!c.covered) {
        return '<div class="lane-gap" style="grid-column:' + (k + 1) + ';grid-row:1/' +
          (laneCount + 1) + '" title="unmapped ' + hx(c.start) + '–' +
          hx(c.start + c.len - 1) + '">⋯ ' + fmtBytes(c.len) + '</div>';
      }
      // Label where each run of blocks starts; the gaps carry the size in between.
      return k === 0 || !cols[k - 1].covered
        ? '<span class="lane-tick mono" style="grid-column:' + (k + 1) + ';grid-row:' +
          (laneCount + 1) + '">' + hx(c.start) + '</span>' : "";
    }).join("");
    // Many blocks at one base stack into many rows; the card caps its own height
    // (scrolling inside) so it never pushes the rest of the Overview far down.
    return '<div class="lanes viz-track"' + (cap ? ' style="max-height:' + (cap * 27 + 20) +
      'px"' : "") +
      '><div class="lane-grid" style="grid-template-columns:' + tmpl +
      ';grid-template-rows:repeat(' + laneCount + ',24px) 14px">' + segs + marks +
      '</div></div>';
  }
  // Lanes for the current view of the map: every block, or only the overlapping ones.
  // `only` limits the map to a set of block indexes (a print selection); `print` ignores the
  // on-screen "only overlapping" toggle so a datasheet never depends on UI state.
  function mapModel(only, print) {
    var placed = placedBlocks();
    if (only) placed = placed.filter(function (r) { return only[r.i]; });
    var overlaps = blockOverlaps(placed), bad = {};
    overlaps.forEach(function (p) { bad[p[0].i] = true; bad[p[1].i] = true; });
    var shown = !print && S.mapOnlyBad && overlaps.length
      ? placed.filter(function (r) { return bad[r.i]; }) : placed;
    var rows = assignLanes(shown);
    return { rows: rows, overlaps: overlaps, bad: bad, hidden: placed.length - rows.length,
             selected: only ? placed.length : null,
             laneCount: Math.max.apply(null, rows.map(function (r) { return r.lane + 1; })) };
  }
  function mapTools(m) {
    var mode = S.mapMode;
    return '<span class="head-actions">' +
      (m.overlaps.length && BLOCKS.length > 1 ? '<button class="btn sm' +
        (S.mapOnlyBad ? " on" : "") + '" data-map-only-bad="1" aria-pressed="' + !!S.mapOnlyBad +
        '" title="Show only the blocks that overlap another">' + icon("filter", 13) +
        'Only overlapping</button><span class="tool-sep" aria-hidden="true"></span>' : "") +
      (mode !== "max" ? '<button class="icon-btn sm" data-map-mode="' +
        (mode === "min" ? "normal" : "min") + '" aria-label="' +
        (mode === "min" ? "Expand map" : "Collapse map") + '" title="' +
        (mode === "min" ? "Expand the map" : "Collapse to the header row") + '">' +
        icon(mode === "min" ? "chevDown" : "chevUp", 15) + '</button>' : "") +
      '<button class="icon-btn sm" data-map-mode="' + (mode === "max" ? "normal" : "max") +
      '" aria-label="' + (mode === "max" ? "Exit full screen" : "Maximize map") + '" title="' +
      (mode === "max" ? "Exit full screen (Esc)" : "Maximize - every row, full screen (M)") +
      '">' + icon(mode === "max" ? "minimize" : "maximize", 15) + '</button></span>';
  }
  // The map card: header (status, hint, tools) and lanes. Shared by the Overview card and
  // the maximized overlay, which differ only in row cap and chrome.
  function mapCard(m, cap, forPrint) {
    var capped = cap && m.laneCount > cap;
    // The run-start addresses are the grid's last row, so laneGrid() carries track + axis.
    return vizPanel({
      id: "map-card", cls: "map-card map-" + S.mapMode, title: "Address map",
      status: m.overlaps.length
        ? statusChip("bad", plural(m.overlaps.length, "overlap"),
            forPrint ? null : 'data-pop-open="1" title="Show overlap details"')
        : statusChip("good", "No overlaps"),
      tools: forPrint ? "" : mapTools(m),
      scale: "map",
      caption: (m.selected != null ? m.selected + " of " + plural(BLOCKS.length, "block") +
        " selected" : plural(BLOCKS.length, "block")) +
        (capped ? ' · showing ' + cap + ' of ' + m.laneCount + ' rows' : "") +
        (m.hidden ? ' · ' + plural(m.hidden, "non-overlapping block") + ' hidden' : "") +
        (forPrint ? "" : ' · hover for details, click to open'),
      collapsed: S.mapMode === "min" && cap,
      track: laneGrid(m.rows, m.laneCount, m.bad, cap),
      legend: m.overlaps.length ? ["blocks", "bad", "gap"] : ["blocks", "gap"]
    });
  }
  function renderMapCard() {
    var m = mapModel();
    // Maximized, the card leaves a placeholder of the same height so the page below does
    // not jump, and the full map renders as an overlay on top.
    return S.mapMode === "max"
      ? '<div class="map-placeholder" style="height:' + (mapPlaceholderH || 120) + 'px"></div>' +
        '<div class="map-overlay" id="map-overlay" role="dialog" aria-modal="true" ' +
        'aria-label="Address map, full screen">' + mapCard(m, 0) + '</div>'
      : mapCard(m, MAX_LANES);
  }
  var mapPlaceholderH = 0;
  // normal | min (header row only) | max (full-screen overlay). Collapsed is remembered;
  // full screen is not, so a reload never opens on top of the page.
  function setMapMode(mode) {
    var card = document.getElementById("map-card");
    if (mode === "max" && card) mapPlaceholderH = card.offsetHeight;
    var from = S.mapMode;
    S.mapMode = mode;
    save("mapMode", mode === "max" ? from : mode);
    render(false);
    // Keep keyboard focus on the toggle that undoes what was just done.
    var back = document.querySelector('#map-card [data-map-mode="' +
      (mode === "normal" ? from : "normal") + '"]');
    if (back) back.focus({ preventScroll: true });
  }
  // A block's collisions, for the hover card and the overview table.
  function overlapsOf(i) {
    var names = [];
    blockOverlaps().forEach(function (p) {
      if (p[0].i === i) names.push(p[1].block.name);
      else if (p[1].i === i) names.push(p[0].block.name);
    });
    return names;
  }
  function showBlockTip(i, x, y) {
    if (i == null) return vizTip(null);
    var b = BLOCKS[i], base = toInt(baseOf(i)), end = base + toInt(b.range) - 1;
    var others = overlapsOf(i);
    vizTip({ name: b.name, range: hx(base) + " – " + hx(end),
             meta: fmtBytes(toInt(b.range)) + " · " + plural(b.registers.length, "register") +
               " · " + (b.baseAddressSource === "source" ? "source base" : "component-relative"),
             bad: others.length ? "Overlaps " + others.slice(0, 4).join(", ") +
               (others.length > 4 ? " +" + (others.length - 4) + " more" : "") : null,
             hint: "Click to open the block" }, x, y);
  }
  // Scroll el's nearest scroll box (a table box or the map lanes - never the page) just far
  // enough that el is fully visible. A sticky table header is subtracted from the top edge.
  function reveal(el) {
    var box = el.parentElement;
    while (box && box !== document.body) {
      var cs = getComputedStyle(box);
      if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX) &&
          (box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth)) break;
      box = box.parentElement;
    }
    if (!box || box === document.body || box.id === "main") return;
    var b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = 4;
    var head = box.querySelector("thead"), top = b.top + (head ? head.offsetHeight : 0) + pad;
    // A row taller than the visible box (long description, enum list) is aligned to the
    // top, so its bits/name/value show - aligning its bottom would hide exactly those.
    var tall = r.height > b.bottom - pad - top;
    var dy = r.top < top || tall ? r.top - top
      : r.bottom > b.bottom - pad ? r.bottom - b.bottom + pad : 0;
    var dx = r.left < b.left + pad ? r.left - b.left - pad
      : r.right > b.right - pad ? Math.min(r.left - b.left - pad, r.right - b.right + pad) : 0;
    if (dx || dy) box.scrollBy(dx, dy);
  }
  // Hovering a lane highlights the same block's row in the overview table, and back.
  function linkBlock(i) {
    document.querySelectorAll(".blk-link").forEach(function (el) {
      el.classList.toggle("linked", i != null && +el.dataset.blkLink === i);
    });
  }

  // ---------- overlap bubble + popover (Overview only) ----------
  // A floating red bubble carries the overlap count; its popover holds the details.
  var issuesOpen = false;
  function overlapItem(p) {
    var lo = Math.max(p[0].base, p[1].base), hi = Math.min(p[0].end, p[1].end);
    function blk(r) {
      return '<a class="ip-blk" href="' + hrefBlock(r.i) + '" title="Open ' +
        esc(r.block.name) + ' (' + hx(r.base) + '–' + hx(r.end) + ')"><span class="ip-dot" ' +
        'style="background:' + PALETTE[r.i % PALETTE.length] + '"></span><span class="ip-name">' +
        esc(r.block.name) + '</span></a>';
    }
    return '<li class="ip-item"><div class="ip-pair">' + blk(p[0]) +
      '<span class="ip-vs" aria-label="overlaps">↔</span>' + blk(p[1]) + '</div>' +
      '<div class="ip-meta mono">shared ' + hx(lo) + '–' + hx(hi) + ' · ' +
      fmtBytes(hi - lo + 1) + '</div></li>';
  }
  function syncIssues() {
    var btn = document.getElementById("issues-btn"), pop = document.getElementById("issues-pop");
    var overlaps = S.view === "overview" ? blockOverlaps() : [];
    if (!overlaps.length) issuesOpen = false;
    btn.hidden = !overlaps.length;
    pop.hidden = !issuesOpen;
    btn.setAttribute("aria-expanded", String(issuesOpen));
    if (!overlaps.length) return;
    var label = plural(overlaps.length, "address-block overlap");
    btn.innerHTML = icon("warning", 18) + '<span class="ib-count">' + overlaps.length + '</span>';
    btn.title = label + " - click for details";
    btn.setAttribute("aria-label", label + ", show details");
    if (!issuesOpen) return;
    pop.innerHTML = '<div class="ip-head">' + icon("warning", 16) + '<h2>' + label + '</h2>' +
      '<button class="icon-btn" data-pop-close="1" aria-label="Close">' + icon("x", 16) +
      '</button></div><p class="ip-sub">Block pairs whose address ranges collide. Click a ' +
      'block to open it.</p><ul class="ip-list">' + overlaps.map(overlapItem).join("") + '</ul>';
  }
  function setIssues(open) {
    issuesOpen = open;
    syncIssues();
    var first = open && document.querySelector("#issues-pop .ip-blk");
    if (first) first.focus({ preventScroll: true });
  }

  // ---------- overview ----------
  // One row per block: base, range, type, registers. Rows open the block page.
  function blocksTable() {
    var rows = BLOCKS.map(function (b, i) {
      var clash = overlapsOf(i);
      return '<tr class="blk-link" data-blk-link="' + i + '" data-href="' + hrefBlock(i) +
        '"><td><span class="blk-dot" style="background:' + PALETTE[i % PALETTE.length] +
        '"></span><a class="reg-link" href="' + hrefBlock(i) + '">' + esc(b.name) + '</a>' +
        (clash.length ? ' <span class="chip bad" title="Overlaps ' + esc(clash.join(", ")) +
          '">' + icon("warning", 11) + clash.length + '</span>' : "") + '</td><td>' +
        copyable(baseOf(i)) + '</td><td class="mono nowrap">' + esc(b.range) +
        ' <span class="muted">· ' + fmtBytes(toInt(b.range)) + '</span></td><td>' + srcChip(b) +
        '</td><td class="num">' + b.registers.length.toLocaleString() + '</td></tr>';
    }).join("");
    return '<section class="panel grow"><div class="panel-head"><h2>Address blocks</h2>' +
      '<span class="muted">click a row to open the block</span></div><div class="tscroll">' +
      '<table class="blocks"><thead><tr><th>Block</th><th>Base address</th><th>Range</th>' +
      '<th>Type</th><th class="num">Registers</th></tr></thead><tbody>' +
      rows + '</tbody></table></div></section>';
  }
  function renderOverview() {
    // Counts are facts on the title row, so the Overview top is the same height as the
    // block and register page tops and the Address map lines up with their panels.
    var facts = [["Vendor", esc(C.vendor || "—")], ["Library", esc(C.library || "—")],
                 ["Version", esc(C.version || "—")]];
    // ipxact:memoryMap/ipxact:name - in every current file it just repeats the first
    // block's name, so it is shown only when it actually says something new.
    if (C.memoryMapName && C.memoryMapName !== (BLOCKS[0] || {}).name) {
      facts.push(["Memory map", '<span class="mono">' + esc(C.memoryMapName) + '</span>']);
    }
    facts.push(["Blocks", STATS.addressBlockCount.toLocaleString()],
               ["Registers", STATS.registerCount.toLocaleString()],
               ["Fields", STATS.fieldCount.toLocaleString()]);
    if (CHECKED) {
      facts.push(["Anomalies", '<a href="#/anomalies"' + (ANOM.length ? ' class="warn-text"' : "") +
        '>' + ANOM.length + '</a>']);
    }
    return '<div class="page fill">' + pageTop({ title: C.name, facts: facts }) +
      renderMapCard() + blocksTable() + '</div>';
  }

  // ---------- block: layout bar + register table ----------
  // The block's own address range drawn as one bar: a segment per register (log-scaled so
  // tiny registers in a huge block stay visible), reserved gaps hatched. Hovering a segment
  // highlights its table row and the reverse; clicking opens the register.
  // The bar's segments in address order: registers and reserved gaps, each with its
  // log-scaled weight `w`. The bar and the label rows under it share this list, so every
  // label sits exactly under its segment.
  function blockSegs(b) {
    var range = toInt(b.range), segs = [];
    b.registers.forEach(function (r, ri) {
      segs.push({ r: r, ri: ri, start: toInt(r.addressOffset), size: (r.size || 32) / 8 });
    });
    (b.reservedGaps || []).forEach(function (g) {
      var s = toInt(g.start);
      segs.push({ start: s, size: toInt(g.end) - s + 1 });
    });
    segs.sort(function (a, c) { return a.start - c.start; });
    segs.forEach(function (s) { s.w = logScale(s.size, range, 0.15, 100).toFixed(4); });
    return segs;
  }
  // Hundreds of segments cannot each keep a gap and a minimum width inside the card, so a
  // dense bar (and its label rows) drops both and shares the width by weight alone.
  function denseCls(segs) { return segs.length > 150 ? " dense" : ""; }
  function blockBar(b, i, segs) {
    // Log-scaled weights used as flex-grow (not % widths), so the segments always add up to
    // exactly the full bar width however many registers and gaps there are.
    return '<div class="addr-bar viz-track' + denseCls(segs) + '" id="blk-bar">' +
      segs.map(function (s) {
      var g = "flex-grow:" + s.w;
      return s.r
        ? '<a class="addr-seg' + (S.vals[regKey(i, s.ri)] ? " has-val" : "") + '" data-ri="' +
          s.ri + '" href="' + hrefReg(i, s.ri) +
          '" style="' + g + ';background:' + accFill(s.r.access) + '" aria-label="' +
          esc(s.r.name + " at " + s.r.addressOffset) + '"></a>'
        : '<span class="addr-seg gap" data-gap="' + s.start + ':' + s.size + '" style="' + g +
          '"></span>';
    }).join("") + '</div>';
  }
  // A value without its leading zeros (0x5, not 0x00000005), so more of them fit.
  function shortHex(bits) {
    return "0x" + bitsHex(bits, 0, bits.length).slice(2).replace(/^0+(?=.)/, "");
  }
  // A row of labels under the bar, the counterpart of the Bit layout's rows: one cell per
  // segment with the segment's weight. `label(s)` gives [text, extra class] for a register;
  // gaps stay empty. Labels too wide for their cell are hidden after layout (fitLabels).
  function labelRow(segs, cls, id, label) {
    return '<div class="addr-row ' + cls + denseCls(segs) + '"' + (id ? ' id="' + id + '"' : "") +
      ' aria-hidden="true">' + segs.map(function (s) {
        var l = s.r ? label(s) : ["", ""];
        return '<span class="addr-lab' + l[1] + '" style="flex-grow:' + s.w + '">' +
          esc(l[0]) + '</span>';
      }).join("") + '</div>';
  }
  // Each register's value (typed, else reset); changed ones in the accent colour.
  function valuesRow(i, segs) {
    return labelRow(segs, "vals", "blk-vals", function (s) {
      return [shortHex(regBits(i, s.ri)), S.vals[regKey(i, s.ri)] ? " chg" : ""];
    });
  }
  function offsetsRow(segs) {
    return labelRow(segs, "offs", "", function (s) { return ["+" + s.r.addressOffset, ""]; });
  }
  // Hides every label wider than its cell, and a whole row when none of its labels fits (a
  // dense bar), so it costs no space. All widths are read before anything changes, so a
  // 3000-register bar is laid out once, not once per label.
  function fitLabels(root) {
    var rows = Array.prototype.slice.call(root.querySelectorAll(".addr-row"));
    rows.forEach(function (row) { row.classList.remove("none"); });
    var labs = Array.prototype.slice.call(root.querySelectorAll(".addr-lab"));
    labs.forEach(function (el) { el.classList.remove("cut"); });
    var cut = labs.map(function (el) { return el.scrollWidth > el.clientWidth + 1; });
    labs.forEach(function (el, k) { el.classList.toggle("cut", cut[k]); });
    rows.forEach(function (row) {
      row.classList.toggle("none", !row.querySelector(".addr-lab:not(.cut):not(:empty)"));
    });
  }
  function regsStatus(b, i) {
    var n = valCount(i);
    return plural(b.registers.length, "register") + (n ? " · " + n + " changed from reset" : "");
  }
  // Expanded: the full panel, the bar with its value and offset rows. Collapsed: the bar and
  // its values, and an arrow to bring the rest back. `forPrint` draws the full panel without
  // controls or values (a datasheet shows the XML, never what was typed on screen).
  function blockLayout(b, i, forPrint) {
    var segs = blockSegs(b);
    if (!forPrint && S.regsMode === "min") {
      return '<section class="panel bits-slim regs-slim"><div class="addr-stack">' +
        blockBar(b, i, segs) + valuesRow(i, segs) + '</div>' +
        collapseToggle("regs", true, "the register layout") + '</section>';
    }
    return vizPanel({
      title: "Register layout",
      status: '<span class="chip viz-status" id="regs-status">' + esc(regsStatus(b, i)) +
        '</span>',
      tools: forPrint ? "" : collapseToggle("regs", false, "the register layout"),
      caption: plural(b.registers.length, "register") +
        ' · hover for details, click to open',
      scale: "regs",
      track: blockBar(b, i, segs) + (forPrint ? "" : valuesRow(i, segs)) + offsetsRow(segs),
      axis: '<div class="viz-axis mono"><span>' + esc(baseOf(i)) + '</span><span>' +
        hx(toInt(baseOf(i)) + toInt(b.range) - 1) + '</span></div>',
      legend: ["rw", "ro", "wo", "rsv"]
    });
  }
  // Segment <-> row highlighting on the block page (class toggles only).
  var hlReg = null;
  // Segment <-> table row: the row gets .hl, the layout bar fades all but that register.
  function highlightReg(ri) {
    if (hlReg === ri) return;
    document.querySelectorAll("tr.hl[data-ri]").forEach(function (el) {
      el.classList.remove("hl");
    });
    hlReg = ri;
    focusTrack(document.getElementById("blk-bar"), ri == null ? null
      : '.addr-seg[data-ri="' + ri + '"]');
    if (ri == null) return;
    var row = document.querySelector('tr[data-ri="' + ri + '"]');
    if (row) row.classList.add("hl");
  }
  function showRegTip(ri, gap, x, y) {
    if (ri == null && !gap) return vizTip(null);
    var base = toInt(baseOf(S.b));
    if (gap) {
      var p = gap.split(":"), s = +p[0], n = +p[1];
      return vizTip({ name: "Reserved", range: hx(base + s) + " – " + hx(base + s + n - 1),
                      meta: fmtBytes(n) + " with no register" }, x, y);
    }
    var r = BLOCKS[S.b].registers[ri], a = base + toInt(r.addressOffset);
    vizTip({ name: r.name, range: hx(a) + " – " + hx(a + (r.size || 32) / 8 - 1),
             meta: "offset " + r.addressOffset + " · " + (r.access || "unspecified") + " · " +
               plural(r.fields.length, "field"),
             value: "value " + shortHex(regBits(S.b, ri)) +
               (S.vals[regKey(S.b, ri)] ? "" : " (reset)"),
             desc: r.description, hint: "Click to open the register" }, x, y);
  }
  function tableRows() {
    var rows = BLOCKS[S.b].registers.slice(), q = S.filter.trim().toLowerCase();
    if (q) {
      var tk = FZ.query(q), ranked = [];
      rows.forEach(function (r) {
        // Name, offset and field names take part in the fuzzy match; the description only as
        // a plain whole-token match, so a long sentence cannot pull in unrelated registers.
        var s = FZ.score(tk, (r.name + " " + r.addressOffset + " " + r.fields.map(function (f) {
          return f.name;
        }).join(" ")).toLowerCase(), true);
        if (s < 0 && FZ.score(tk, (r.description || "").toLowerCase(), false) >= 0 &&
            tk.every(function (x) { return x.length >= 3; })) s = 9;
        if (s >= 0) ranked.push({ r: r, s: s });
      });
      rows = ranked.map(function (x) { return x.r; });
    }
    var k = S.sortKey, d = S.sortDir;
    return rows.sort(function (a, c) {
      var av = k === "addressOffset" ? toInt(a[k]) : (a[k] == null ? "" : a[k]);
      var cv = k === "addressOffset" ? toInt(c[k]) : (c[k] == null ? "" : c[k]);
      return av < cv ? -d : av > cv ? d : 0;
    });
  }
  // The block table's Value cell: the typed value, else the reset value (muted, so typed
  // values stand out).
  function rowValue(b, ri, r) {
    var typed = S.vals[regKey(b, ri)];
    return typed ? '<span class="mono">' + esc(typed) + '</span>'
      : '<span class="mono muted" title="Reset value">' + resetText(r) + '</span>';
  }
  function tableBody(rows) {
    var b = BLOCKS[S.b], base = toInt(baseOf(S.b));
    if (!rows.length) return '<tr><td colspan="7" class="empty">No registers match.</td></tr>';
    return rows.map(function (r) {
      var ri = b.registers.indexOf(r), h = hrefReg(S.b, ri);
      return '<tr data-href="' + h + '" data-ri="' + ri + '"><td>' + copyable(r.addressOffset) +
        '</td><td>' + copyable(hx(base + toInt(r.addressOffset))) + '</td><td><a ' +
        'class="reg-link" href="' + h + '">' + esc(r.name) + '</a>' + internalChip(r) +
        '</td><td>' + r.fields.length +
        '</td><td>' + accChip(r.access) + '</td><td class="row-val-cell">' + rowValue(S.b, ri, r) +
        '</td><td class="desc"><div ' +
        'class="clamp">' + esc(r.description) + '</div></td></tr>';
    }).join("");
  }
  function renderBlock() {
    var b = BLOCKS[S.b], rows = tableRows(), clash = overlapsOf(S.b);
    var head = [["addressOffset", "Offset"], [null, "Full address"], ["name", "Name"],
                [null, "Fields"], ["access", "Access"], [null, "Value"],
                [null, "Description"]];
    return '<div class="page fill">' + pageTop({
        title: b.name,
        chips: srcChip(b) + (clash.length ? '<span class="chip bad" title="Overlaps ' +
          esc(clash.join(", ")) + '">' + icon("warning", 12) + 'overlaps ' +
          (clash.length <= 2 ? esc(clash.join(", ")) : clash.length + " blocks") + '</span>' : ""),
        facts: [["Base address", copyable(baseOf(S.b))],
                ["End address", copyable(hx(toInt(baseOf(S.b)) + toInt(b.range) - 1))],
                ["Range", '<span class="mono">' + esc(b.range) + '</span> · ' +
                  fmtBytes(toInt(b.range))],
                ["Registers", b.registers.length.toLocaleString()]]
      }) + blockLayout(b, S.b) +
      '<section class="panel grow"><div class="panel-head"><label class="filter-box" ' +
      'style="flex:1;' +
      'max-width:420px">' + icon("filter", 14) + '<input id="filter" type="search" placeholder="' +
      'Filter by register, field, offset or description" value="' + esc(S.filter) + '" ' +
      'autocomplete="off" spellcheck="false" aria-label="Filter registers"></label>' +
      '<span class="muted" id="row-count">' + rows.length + ' / ' + b.registers.length +
      '</span></div><div class="tscroll"><table class="regs"><thead><tr>' +
      head.map(function (h) {
        return '<th' + (h[0] ? ' class="sortable" data-sort="' + h[0] + '" aria-sort="' +
          (S.sortKey === h[0] ? (S.sortDir > 0 ? "ascending" : "descending") : "none") + '"' : "") +
          '>' + h[1] + (S.sortKey === h[0] ? (S.sortDir > 0 ? " ▲" : " ▼") : "") + '</th>';
      }).join("") + '</tr></thead><tbody id="rows">' + tableBody(rows) + '</tbody></table>' +
      '</div></section></div>';
  }

  // ---------- anomalies ----------
  function anomCard(a) {
    var t = a.type, body = "", title = t, href = null;
    if (a.registerIndex != null) href = hrefReg(a.blockIndex, a.registerIndex);
    else if (a.blockIndex != null) href = hrefBlock(a.blockIndex);
    if (t === "duplicate-address-block") {
      title = "Duplicate address block: " + a.addressBlock;
      body = "Appears " + a.occurrences + " times (blocks #" + a.atIndices.join(", #") +
        ") with identical name, base (" + a.baseAddress + ") and range (" + a.range +
        ") - usually a copy-paste slip.";
    } else if (t === "sparse-documentation") {
      title = "Sparse documentation";
      body = Math.round(a.placeholderDensity * 100) + "% of register/field descriptions are " +
        'placeholders ("No description given/set", "None", "TBD"/"TODO").';
    } else if (t === "register-missing-description") {
      title = "Missing description: " + a.register;
      body = a.register + " at offset " + a.offset + (BLOCKS.length > 1 ? " in " + a.addressBlock
        : "") + " has no description (empty or a placeholder such as \"No description set\").";
    } else if (t === "register-overlap") {
      title = "Register overlap in " + a.addressBlock;
      body = a.registers[0] + " and " + a.registers[1] + " overlap by " + a.overlapBytes +
        " byte(s) given the declared size of " + a.declaredSizeBits +
        " bits - often means byte-packed registers were all declared 32-bit.";
    } else if (t === "field-overlap") {
      title = "Field overlap in " + a.register;
      body = a.fields[0] + " and " + a.fields[1] + " overlap by " + a.overlapBits + " bit(s).";
    } else if (t === "field-out-of-range") {
      title = "Field past register size in " + a.register;
      body = a.field + " is declared at bits " + a.bits + " but " + a.register + " is only " +
        a.registerSizeBits + " bits wide - usually a field copied from a 64-bit variant.";
    }
    var inner = '<div class="an-t">' + icon("warning", 14) + '<span class="grow">' + esc(title) +
      '</span>' + (href ? '<span class="muted">Open ' + icon("right", 12) + '</span>' : "") +
      '</div><div class="an-b">' + esc(body) + '</div>';
    return href ? '<a class="an" href="' + href + '">' + inner + '</a>'
      : '<div class="an">' + inner + '</div>';
  }
  function renderAnomalies() {
    var types = {};
    ANOM.forEach(function (a) { types[a.type] = (types[a.type] || 0) + 1; });
    var matching = S.anomType === "all" ? ANOM
      : ANOM.filter(function (a) { return a.type === S.anomType; });
    // A poorly documented map yields one card per register (hundreds), so show them a page at
    // a time; the tab counts above stay the true totals.
    var shown = matching.slice(0, S.anomLimit), more = matching.length - shown.length;
    var tabs = [["all", ANOM.length]].concat(Object.keys(types).map(function (k) { return [k,
      types[k]]; }));
    return '<div class="page"><div class="page-head"><h1>Anomalies</h1></div>' +
      '<p class="lede">Automated consistency checks over this register map - review leads, not ' +
      'verdicts. The <a href="#/guide">Guide</a> explains each type.</p>' +
      (ANOM.length ? '<div class="seg" role="group" aria-label="Filter by type">' +
        tabs.map(function (t) {
          return '<button data-anom="' + esc(t[0]) + '" class="' + (S.anomType === t[0] ? "on"
            : "") +
            '" aria-pressed="' + (S.anomType === t[0]) + '">' + esc(t[0]) + ' <span class="cnt">' +
            t[1] + '</span></button>';
        }).join("") + '</div>' + shown.map(anomCard).join("") +
        (more > 0 ? '<div class="an-more"><button class="btn" data-anom-more="1">Show ' +
          Math.min(100, more).toLocaleString() + ' more <span class="muted">(' +
          more.toLocaleString() + ' not shown)</span></button></div>' : "")
        : '<div class="panel empty">' + icon("check", 20)
          + 'No findings for this component.</div>') +
      '</div>';
  }

  // ---------- device tree: one node skeleton per address block ----------
  // The IP-XACT source has only memory maps, so a node gets its unit address and reg from the
  // block; compatible, interrupts, clocks and resets are left for the author. An optional
  // instance base (typed, never saved) is added to every block address, for IPs whose XML
  // gives offsets from 0x0 instead of chip addresses.
  var CELL = Math.pow(2, 32);
  function dtParseBase(text) {
    var s = String(text || "").replace(/[\s_]/g, "").replace(/^0x/i, "");
    if (!s) return { ok: true, n: 0 };
    if (!/^[0-9a-f]+$/i.test(s)) return { ok: false, msg: "Not a hex address (0-9, a-f)" };
    var n = parseInt(s, 16);
    return Number.isSafeInteger(n) ? { ok: true, n: n } : { ok: false, msg: "Address too large" };
  }
  // At most 31 characters (Devicetree specification 2.2.1). Underscores become hyphens too:
  // the spec allows them, but dtc's strict check and Linux convention do not.
  function dtNodeName(name) {
    return (name.toLowerCase().replace(/[^a-z0-9,.+-]+/g, "-").replace(/^-+|-+$/g, "") ||
      "node").slice(0, 31);
  }
  // A RISC-V PLIC has one priority register per interrupt source, priority_1 ... priority_N,
  // and its binding requires that N as riscv,ndev. Returns N, or 0 when the block is not a
  // PLIC or its priority registers do not run 1..N without gaps (then nothing is claimed).
  function dtPlicSources(b) {
    if (!/plic/i.test(b.name)) return 0;
    var seen = {}, n = 0;
    b.registers.forEach(function (r) {
      var m = /^priority_(\d+)$/i.exec(r.name);
      if (m) { seen[+m[1]] = true; n = Math.max(n, +m[1]); }
    });
    for (var i = 1; i <= n; i++) if (!seen[i]) return 0;
    return n;
  }
  function dtCells(n, cells) {
    return cells === 2 ? hx(Math.floor(n / CELL)) + " " + hx(n % CELL) : hx(n);
  }
  // `only` limits the nodes to a print selection; `print` ignores the typed instance base, so a
  // datasheet shows what the XML says, like the register values it also leaves out.
  function dtModel(only, print) {
    var base = print ? { ok: true, n: 0 } : dtParseBase(S.dtBase), off = base.ok ? base.n : 0;
    var seen = {}, keys = {};
    var all = BLOCKS.map(function (b, i) {
      return { b: b, i: i, a: toInt(baseOf(i)) + off, size: toInt(b.range),
               name: dtNodeName(b.name), ndev: dtPlicSources(b) };
    }).filter(function (n) { return !only || only[n.i]; })
      .sort(function (x, y) { return x.a - y.a; });
    // A block declared twice (same name, base and range) would be a duplicate node, which dtc
    // rejects; it becomes one node, and the Anomalies page lists the duplicates.
    var nodes = all.filter(function (n) {
      var k = n.name + "@" + n.a + ":" + n.size, dup = keys[k];
      keys[k] = true;
      return !dup;
    });
    nodes.forEach(function (n) { seen[n.a] = (seen[n.a] || 0) + 1; });
    return {
      base: base, off: off, nodes: nodes, merged: all.length - nodes.length,
      // 2 cells as soon as one address or size does not fit in 32 bits.
      cells: nodes.some(function (n) { return n.a + n.size > CELL; }) ? 2 : 1,
      atZero: nodes.filter(function (n) { return n.a === 0; }).length,
      shared: nodes.filter(function (n) { return seen[n.a] > 1; }).length
    };
  }
  // A complete .dts that dtc compiles as is: the nodes sit under a root that declares the
  // cell sizes they use. Paste the nodes into your own tree, or start from this file.
  function dtSource(m) {
    var c = function (t) { return '<span class="c">' + esc(t) + '</span>'; };
    var comment = "/* " + C.name + " " + C.version + " (" + C.vendor + ", " + C.library +
      "), generated by RegAtlas.\n * The IP-XACT source has no interrupts, clocks or resets:" +
      " fill them in." + (m.off ? "\n * Instance base " + hx(m.off) + " added to every block " +
      "address." : "") + " */";
    return "/dts-v1/;\n\n" + c(comment) + "\n\n/ {\n\t#address-cells = &lt;" + m.cells +
      "&gt;;\n\t#size-cells = &lt;" + m.cells + "&gt;;\n" + m.nodes.map(function (n) {
        return '\n\t<span class="n">' + esc(n.name) + "@" + n.a.toString(16) + "</span> {\n" +
          // A hint to search bindings with, not a guess: the binding owner is often not the
          // XML's vendor (a Synopsys core integrated by Microchip).
          '\t\tcompatible = <span class="todo">"TODO"</span>;\t' + c("/* IP-XACT: " +
          C.vendor + " " + C.name + " " + C.version + (m.nodes.length > 1 ? ", block " +
          n.b.name : "") + " */") + '\n' +
          '\t\treg = &lt;<span class="v">' + dtCells(n.a, m.cells) +
          (m.cells === 2 ? "  " : " ") + dtCells(n.size, m.cells) + "</span>&gt;;\n\t\t" +
          (n.ndev ? dtPlic(n.ndev, c) : c("/* interrupts = <...>; clocks = <...>; " +
          "resets = <...>; */")) + "\n\t};\n";
      }).join("") + "};\n";
  }
  // The PLIC's binding-fixed properties plus its source count; only the CPU contexts
  // (interrupts-extended) have to come from the chip's CPU nodes.
  function dtPlic(ndev, c) {
    return "#address-cells = &lt;0&gt;;\n\t\t#interrupt-cells = &lt;1&gt;;\n\t\t" +
      "interrupt-controller;\n\t\triscv,ndev = &lt;" + ndev + "&gt;;\t" +
      c("/* priority_1 ... priority_" + ndev + " in the IP-XACT registers */") + "\n\t\t" +
      c("/* interrupts-extended = <...>; one entry per CPU context, from your CPU nodes */");
  }
  // The file name for the download: the component name, safe on every file system.
  function dtFileName() { return C.name.replace(/[^\w.-]+/g, "_") + ".dts"; }
  function dtDownload() {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([document.getElementById("dts").textContent],
      { type: "text/plain" }));
    a.download = dtFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    toast("Saved " + a.download);
  }
  function dtNote(kind, html) {
    return '<div class="dt-note ' + kind + '">' + icon(kind === "warn" ? "warning" : "help", 14) +
      '<span>' + html + '</span></div>';
  }
  function dtNotes(m, print) {
    var notes = [];
    if (m.merged) {
      notes.push(dtNote("warn", plural(m.merged, "duplicate block") + " (same name, base and " +
        "range) left out" + (!CHECKED ? "" : " - see " + (print ? "the anomaly checks"
        : "<a href=\"#/anomalies\">Anomalies</a>")) + "."));
    }
    if (!m.off && m.atZero) {
      notes.push(dtNote("warn", plural(m.atZero, "node") + " at address 0. If this XML gives " +
        "offsets inside the IP, " + (print ? "add the instance's chip address" : "type the " +
        "instance base above") + " to get chip addresses."));
    }
    if (m.shared) {
      notes.push(dtNote("warn", plural(m.shared, "node") + " share a unit address, which " +
        "<code>dtc</code> register maps as <code>unique_unit_address</code>."));
    }
    var plics = m.nodes.filter(function (n) { return n.ndev; }).length;
    if (plics) {
      notes.push(dtNote("info", plural(plics, "PLIC node") + ": <code>riscv,ndev</code> is the " +
        "number of <code>priority_N</code> registers; add <code>interrupts-extended</code> " +
        "from your CPU nodes."));
    }
    if (m.cells === 2) {
      notes.push(dtNote("info", "An address or size is above 4 GB, so each is written as two " +
        "32-bit cells: high, then low."));
    }
    notes.push(dtNote("info", "Rename nodes to generic names (<code>i3c@…</code>, " +
      "<code>dma-controller@…</code>) and set <code>compatible</code> to your binding."));
    return notes.join("");
  }
  function dtSide(m) {
    return '<table class="dt-table"><thead><tr><th>Node</th><th class="num">Address</th>' +
      '<th class="num">Size</th></tr></thead><tbody>' + m.nodes.map(function (n) {
        return '<tr><td title="' + esc(n.b.name) + '">' + esc(n.name) + '</td><td class="num ' +
          'mono">' + hx(n.a) + '</td><td class="num mono">' + hx(n.size) + '</td></tr>';
      }).join("") + '</tbody></table>' + dtNotes(m, false);
  }
  // Datasheet section: the same nodes as the Device tree page (`only` = selected blocks).
  function printDeviceTree(only) {
    var m = dtModel(only, true);
    return '<section class="p-dt"><h2>Device tree</h2><pre class="dts">' + dtSource(m) +
      '</pre><div class="p-dt-notes">' + dtNotes(m, true) + '</div></section>';
  }
  function dtBody() {
    var m = dtModel();
    return '<pre class="dts" id="dts">' + dtSource(m) + '</pre><div class="dt-side">' +
      dtSide(m) + '</div>';
  }
  // Called on every keystroke in the instance base box: repaint the node, keep the focus.
  function applyDtBase(text) {
    S.dtBase = text;
    var p = dtParseBase(text);
    document.getElementById("dt-base").parentNode.classList.toggle("bad", !p.ok);
    document.getElementById("dt-msg").textContent = p.ok ? "" : p.msg;
    document.getElementById("dt-body").innerHTML = dtBody();
  }
  function renderDeviceTree() {
    var p = dtParseBase(S.dtBase);
    // Only blocks at 0x0 can be offsets that need a base; real addresses get no box.
    var relative = BLOCKS.some(function (b, i) { return toInt(baseOf(i)) === 0; });
    var base = !relative ? "" : '<span class="val-tool"><span class="val-msg" id="dt-msg" ' +
      'role="alert">' +
      (p.ok ? "" : esc(p.msg)) + '</span><span class="val-hint">Instance base · added to every ' +
      'block · not saved</span><span class="val-box' + (p.ok ? "" : " bad") + '"><input ' +
      'id="dt-base" class="mono" type="text" placeholder="0x…" autocomplete="off" ' +
      'spellcheck="false" aria-label="Instance base address in hex" aria-describedby="dt-msg" ' +
      'value="' + esc(S.dtBase) + '"></span></span>';
    return '<div class="page"><div class="page-head"><h1>Device tree</h1></div>' +
      '<p class="lede">A device-tree source file for this component that <code>dtc</code> ' +
      'compiles as is: one node per address block, with its unit address and ' +
      '<code>reg</code>. Copy the nodes into your own tree, or download the file and start ' +
      'from it. The IP-XACT source has no interrupts, clocks, resets or binding names, so ' +
      'those are left for you.</p>' +
      '<section class="panel"><div class="panel-head"><h2>' + esc(dtFileName()) +
      '</h2><span class="muted">' +
      plural(BLOCKS.length, "address block") + '</span><span class="viz-tools">' + base +
      '<button class="btn sm" data-dt-copy="1">Copy</button>' +
      '<button class="btn sm" data-dt-download="1" title="Save as ' + esc(dtFileName()) +
      ', ready for dtc">Download .dts</button>' +
      '</span></div><div class="panel-body dt-grid" id="dt-body">' + dtBody() + '</div>' +
      '</section></div>';
  }

  // ---------- guide ----------
  function renderGuide() {
    function keys(list) {
      return '<div class="keys">' + list.map(function (k) {
        return '<span>' + k[0].map(function (x) { return '<kbd>' + x + '</kbd>'; }).join("") +
          '</span><span>' + k[1] + '</span>';
      }).join("") + '</div>';
    }
    return '<div class="page prose"><div class="page-head"><h1>Guide</h1></div>' +
      '<p class="lede">The complete register map of <b>' + esc(C.name) + '</b> as a single ' +
      'page: no server and no internet connection needed. The register data is embedded in this ' +
      'file; its look and behaviour come from the shared <code>assets</code> folder next to ' +
      'it - keep the two together when you move, archive or send the page.</p>' +
      '<section class="panel"><div class="panel-head"><h2>Finding your way</h2></div><div ' +
        'class="panel-body"><ul>' +
      '<li>The <b>sidebar</b> is a tree of every register map: folder, register map (one ' +
      'IP-XACT component, one XML file), address block, register. Each number counts the ' +
      'level below it: register maps in a folder, address blocks in a register map, ' +
      'registers in a block. The arrows open and close each level; this register map opens ' +
      'on the page you are on, and every level of that path is highlighted. While you ' +
      'scroll, the open folder, register map and block stay pinned at the top of the ' +
      'sidebar, and the current item stays in sight, so you always see where you are. The ' +
      'filter above the tree searches this register map’s register names, offsets ' +
      '<i>and field names</i>; <b>Sort</b> orders blocks and registers by address or by ' +
      'name.</li>' +
      '<li><b>Search</b> (<kbd>Ctrl</kbd> <kbd>K</kbd> or <kbd>/</kbd>) looks through ' +
        'registers, fields, enumerated values, offsets and full addresses in <i>every</i> ' +
        'register map, not just this one; hits in this one come first. Matching is fuzzy: ' +
        '<code>tldbg</code> finds <code>TLDebugModule</code>, and a small typo still ' +
        'finds the word. The filters in the sidebar, the block table and the print picker ' +
        'match the same way.</li>' +
      '<li>Every page has its own link (the URL after <code>#</code>), so back/forward work and ' +
      'you can send someone straight to a register.</li>' +
      '<li>Click any address, offset or reset value to copy it.</li>' +
      '<li><b>Value calculator</b> - on a register page, the button above the Fields table opens a hex input; <code>0x</code> is optional. Every register starts at its <b>reset value</b> and keeps it until you type another value or click a bit to flip it. The box opens holding the current value, so you edit it in place. The value always shows: every bit carries a 0 or 1, and the Fields table’s <i>Value</i> column gives each field’s slice, the enum name it matches, or <i>≠ reset</i>. <i>Reset</i> drops what you typed and goes back to the reset value. Block pages have no calculator; they show every register’s value (in the registers table and under the register layout), and values changed from reset stand out. Closing the calculator only hides the box; the values stay. Nothing is saved or sent; a reload clears them.</li>' +
      '<li>The arrow in the Bit layout and Register layout headers <b>collapses the diagram</b> to just its ' +
      'coloured bar so the Fields table gets the room; the choice is remembered. Long descriptions show two lines ' +
      '(<i>more</i> expands them) and enumerated values fold under <i>N values</i>.</li></ul>' +
      '</div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Reading the three maps</h2></div>' +
        '<div class="panel-body"><p>The <b>Address map</b> (blocks in memory), the <b>Register ' +
      'layout</b> (registers in a block) and the <b>Bit layout</b> (fields in a register) are ' +
      'the same picture at three zoom levels, so they read the same way. Top to bottom: the ' +
      'title with a <b>status chip</b> (overlap count, register count or register width) and ' +
      'the panel’s tools on the right; a one-line caption; the ' +
      '<b>track</b>; its <b>axis</b> (addresses or bit numbers, always below the track); and a ' +
      '<b>scale</b> line (read it: the Address map and Register layout are log-scaled, so a ' +
      'block\u2019s width does <i>not</i> show its size, while the Bit layout is linear - one ' +
      'bit per equal column). The scale line also gives the <b>numbers</b>: for the two ' +
      'log-scaled maps, how many bytes of address space one pixel stands for, from the smallest ' +
      'to the largest item (for example <code>1 : 6 … 1 : 447,000</code> - the wider the ' +
      'spread, the less proportional the picture); for the Bit layout, how many pixels each bit ' +
      'gets. They are measured from the drawing and update when you resize. Last comes a ' +
      '<b>legend</b>. Hatched stripes always mean empty space. ' +
      'Hovering an item fades the rest ' +
      'of its track, lifts it, shows the same style of tooltip and highlights its table row - ' +
      'and hovering the row does the reverse.</p></div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Reading a register</h2></div><div ' +
        'class="panel-body"><ul>' +
      '<li>The <b>bit layout</b> is drawn MSB-left and colored by access: '
        + accChip("read-write") +
      ' read-write, ' + accChip("read-only") + ' read-only, ' + accChip("write-only") +
      ' write-only. Hatched bits are reserved. Bit numbers run under the bar; ' +
      'hover a field to see its name. The <b>Reset</b> column shows each field’s reset ' +
      'value; the <b>Reset value</b> fact is the whole register’s, assembled from its fields.' +
      '</li>' +
      '<li>Hovering a field in the diagram highlights its row in the table, and the reverse.</li>' +
      '<li>Step through registers with the arrows next to the name, or <kbd>k</kbd> / ' +
        '<kbd>j</kbd>.</li>' +
      '</ul></div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Overview: address map &amp; blocks' +
        '</h2></div><div class="panel-body"><ul>' +
      '<li>The <b>address map</b> on the Overview shows every address block in address order. ' +
      'Empty ranges are collapsed to a <b>⋯ size</b> break and widths are log-scaled (not ' +
      'proportional to size - see the scale line under the map), so small ' +
      'blocks stay readable next to large ones; colliding blocks stack on separate rows, ' +
      'outlined in red. Hover a block for its range, size, register count and overlaps - its ' +
      'row in the table below lights up and the table scrolls to it; hovering a table row does ' +
      'the same for the map. Click a block to open it.</li>' +
      '<li>Tables scroll inside their own panel (the header row stays put); on the Overview ' +
      'and block pages the main table fills the window so the page itself does not scroll.</li>' +
      '<li>Map toolbar: <b>Only overlapping</b> hides blocks that collide with nothing; the ' +
      'chevron collapses the map to its title row (remembered); the maximize button (or ' +
      '<kbd>M</kbd>) shows it full screen with every row - <kbd>Esc</kbd> or <kbd>M</kbd> ' +
      'closes it. Normally the map shows at most ' + MAX_LANES + ' stacked rows and scrolls.</li>' +
      '<li>When blocks collide, a red <b>bubble</b> at the bottom right shows how many overlaps ' +
      'there are. Click it (or the red chip on the map) for each colliding pair and the address ' +
      'range they share.</li>' +
      '<li>The <b>Address blocks</b> table lists every block with its base address, range, ' +
      'type (<b>source base</b> = the XML declares a real system address; ' +
      '<b>component-relative</b> = starts at 0x0), and register count. Click a row to ' +
      'open the block.</li>' +
      '<li>A <b>block page</b> starts with its <b>register layout</b>: the block\u2019s range ' +
      'as one ' +
      'bar, a segment per register colored by access, reserved space hatched. Hovering a segment ' +
      'highlights its row in the register table and scrolls the table to it (and the reverse); ' +
      'clicking opens the register.</li></ul></div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Keyboard shortcuts</h2></div><div ' +
        'class="panel-body">' +
      keys([[["Ctrl", "K"], "Search everything"], [["/"], "Search everything"],
            [["j"], "Next register"], [["k"], "Previous register"], [["?"], "This guide"],
            [["M"], "Overview: maximize / restore the address map"],
            [["Esc"], "Close search, the overlap details or the navigation drawer; " +
              "leave an input"]]) + '</div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Terminology</h2></div><div ' +
        'class="panel-body"><dl>' +
      '<dt>Component</dt><dd>The hardware block described here: <b>' + esc(C.name)
        + '</b>, vendor ' +
      esc(C.vendor) + ', library ' + esc(C.library) + ', version ' + esc(C.version) + '.</dd>' +
      '<dt>Address block</dt><dd>A named region of the memory map with its own base address and ' +
      'range. <b>component-relative</b> blocks start at <code>0x0</code> and are positioned by ' +
      'whatever instantiates them; <b>source base</b> means the XML declares a real system ' +
        'address.</dd>' +
      '<dt>Offset vs. full address</dt><dd>An offset is relative to its block; the full address ' +
        'is ' +
      'base + offset.</dd>' +
      '<dt>Field</dt><dd>A named bit range inside a register (bit offset + width).</dd>' +
      '<dt>Reset value</dt><dd>What a field reads right after a hardware reset. A register’s ' +
      'reset value is assembled from its fields.</dd>' +
      '<dt>Enumerated value</dt><dd>A named, documented value a field can take.</dd>' +
      '<dt>Write semantics</dt><dd><code>oneToClear</code>, <code>oneToSet</code>, ' +
      '<code>oneToToggle</code>: writing a 1 performs that action instead of storing it.</dd>' +
      '</dl></div></section>' +
      '<section class="panel"><div class="panel-head"><h2>For device-tree authors</h2></div>' +
      '<div class="panel-body"><p>The <a href="#/devicetree">Device tree</a> page writes one ' +
      'node skeleton per address block, ready to copy. In device-tree words:</p><dl>' +
      '<dt>Address block</dt><dd>One node, or one <code>reg</code> entry if several blocks ' +
      'belong to one device (then name them in <code>reg-names</code>).</dd>' +
      '<dt>Base address</dt><dd>The unit address (<code>name@base</code>) and the first ' +
      '<code>reg</code> cell(s). <b>source base</b> is a real chip address; ' +
      '<b>component-relative</b> (0x0) is usually an offset inside the IP - type the ' +
      'instance base on the Device tree page to get chip addresses.</dd>' +
      '<dt>Range</dt><dd>The <code>reg</code> size, in bytes. Any size is valid.</dd>' +
      '<dt>Address above 4 GB</dt><dd><code>#address-cells = &lt;2&gt;</code>: each address ' +
      'and size is written as a high and a low 32-bit cell.</dd>' +
      '<dt>Vendor, library, name</dt><dd>Only a hint for <code>compatible</code>, which must ' +
      'match your driver binding.</dd>' +
      '<dt>Interrupts, clocks, resets</dt><dd>Not in the IP-XACT source; take them from the ' +
      'chip integration.</dd></dl></div></section>' +
      (!CHECKED ? "" : '<section class="panel"><div class="panel-head"><h2>Anomaly types</h2>' +
        '</div><div class="panel-body"><dl>' +
      '<dt>duplicate-address-block</dt><dd>The same block (identical name, base and range) is ' +
      'declared more than once - usually a copy-paste slip.</dd>' +
      '<dt>sparse-documentation</dt><dd>Most descriptions are placeholders, so the map describes ' +
      'structure but not meaning.</dd>' +
      '<dt>register-missing-description</dt><dd>One finding per register that has no ' +
      'description (empty or a placeholder). The Anomalies page lists them a hundred at a ' +
      'time; <code>sparse-documentation</code> is the same problem as a percentage.</dd>' +
      '<dt>register-overlap</dt><dd>Two registers’ byte ranges collide - typically byte-packed ' +
      'registers all declared 32-bit.</dd>' +
      '<dt>field-overlap</dt><dd>Two fields in one register claim the same ' +
        'bits.</dd>' +
      '<dt>field-out-of-range</dt><dd>A field is declared beyond the register’s size (e.g. ' +
      'bits 63:6 in a 32-bit register). The bit layout draws it up to the last real bit with a ' +
      'red edge and a ⚠ on its bit range; the field table marks it “past bit N”.' +
      '</dd></dl></div></section>') +
      '<section class="panel"><div class="panel-head"><h2>Printing</h2></div><div ' +
        'class="panel-body"><p>The <b>Print</b> button opens a menu of three datasheets, all in ' +
      'light colors - choose “Save as PDF” in the print dialog to archive one.</p><ul>' +
      '<li><b>Full datasheet</b> - prints straight away: the address map, block table and ' +
      'device-tree nodes, then every block with its register layout and, for each register, ' +
      'its bit layout and field table.</li>' +
      '<li><b>Address blocks</b> - asks <i>which blocks</i> to print, then gives block-level ' +
      'information only: the address map, block table and device-tree nodes for your choice, ' +
      'and per block its register layout and a compact register list. No bit layouts. A typed ' +
      'instance base is not printed: the nodes show the addresses from the XML.</li>' +
      '<li><b>Bit layouts</b> - asks <i>which registers</i> to print (grouped by block, with a ' +
      'filter that also matches field names), then gives register-level information only: each ' +
      'chosen register\u2019s bit layout and field table. No maps or block tables.</li></ul>' +
      '<p>In the picker, the page you are on is ticked for you; <b>Select all</b> ticks what the ' +
      'filter shows, <b>Clear</b> empties the choice, and <b>Print</b> stays disabled until ' +
      'something is ticked. <kbd>Ctrl</kbd> <kbd>P</kbd> reprints whatever you confirmed last ' +
      '(Full the first time).</p></div></section></div>';
  }

  // ---------- global search palette (shell.js) ----------
  // Ctrl+K searches EVERY register map. This register map's own rows come straight from its data (so they
  // work offline and open in place) and rank first; the shell adds the other register maps' rows.
  var INDEX = null;
  function ownEntries() {
    if (INDEX) return INDEX;
    INDEX = [];
    BLOCKS.forEach(function (b, bi) {
      INDEX.push({ k: "Block", l: b.name, s: plural(b.registers.length, "register"),
                   h: hrefBlock(bi), t: b.name.toLowerCase() });
      b.registers.forEach(function (r, ri) {
        var h = hrefReg(bi, ri), full = hx(fullAddr(bi, ri));
        INDEX.push({ k: "Register", l: r.name, s: (BLOCKS.length > 1 ? b.name + " · " : "") +
          r.addressOffset + " · " + full, h: h,
          t: (r.name + " " + r.addressOffset + " " + full).toLowerCase() });
        r.fields.forEach(function (f) {
          INDEX.push({ k: "Field", l: f.name, s: r.name + " [" + bitRange(f.bitOffset,
            f.bitWidth) + "]", h: h, t: f.name.toLowerCase() });
          f.enumeratedValues.forEach(function (e) {
            INDEX.push({ k: "Enum value", l: e.name, s: r.name + "." + f.name + " = " + e.value,
                         h: h, t: e.name.toLowerCase() });
          });
        });
      });
    });
    return INDEX;
  }
  function goToEntries() {
    return PAGES.concat([["guide", "Guide", "help"]]).map(function (p) {
      return { k: "Go to", l: p[1], s: "", h: "#/" + p[0] };
    }).concat([{ k: "Go to", l: "All register maps", s: "the index", h: "../index.html" }]);
  }

  // ---------- print: three datasheets built on demand ----------
  // The Print button opens a menu. "Full datasheet" prints everything straight away; "Address
  // blocks" and "Bit layouts" first ask WHICH blocks / registers to include (a picker dialog)
  // and print only those. The datasheet is built into #print-root just before printing and
  // emptied afterwards, so a 3000-register map costs nothing until someone prints.
  var PRINT_MODES = [
    { id: "full", name: "Full datasheet", ic: "print",
      desc: "Address map, blocks, device tree, registers and every bit layout" },
    { id: "blocks", name: "Address blocks", ic: "block", choose: true,
      desc: "Choose blocks - map, block tables, device tree and register layout, no bit " +
        "layouts" },
    { id: "bits", name: "Bit layouts", ic: "field", choose: true,
      desc: "Choose registers - bit layout and field table only" }
  ];
  var printMode = "full", printOpen = false, printIndex = 0;
  // What the last confirmed print contained ("bi" -> true, "bi:ri" -> true). Ctrl+P re-uses it.
  var printSel = { blocks: {}, regs: {} };
  // The picker's working selection; copied into printSel only when the user confirms.
  var selBlocks = {}, selRegs = {};
  function modeName(m) {
    return PRINT_MODES.filter(function (x) { return x.id === m; })[0].name;
  }
  function nKeys(o) { return Object.keys(o).length; }
  // Printed copies are measured at the datasheet's width (a nominal 690px, which fits A4 and
  // Letter), in an off-screen probe, so the printed numbers describe the printed drawing.
  var PRINT_PX = 690;
  function scaled(html, key, bi) {
    var host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;width:" +
      PRINT_PX + "px";
    host.innerHTML = html;
    document.body.appendChild(host);
    var num = host.querySelector('[data-scale="' + key + '"]');
    if (num) num.textContent = measureScale(key, host, bi);
    fitLabels(host);  // offset labels that fit at the printed width
    var out = host.innerHTML;
    host.remove();
    return out;
  }
  function printCover(mode) {
    var nb = nKeys(printSel.blocks), nr = nKeys(printSel.regs), regs = 0, fields = 0;
    if (mode === "blocks") {
      Object.keys(printSel.blocks).forEach(function (k) { regs += BLOCKS[+k].registers.length; });
    }
    if (mode === "bits") {
      Object.keys(printSel.regs).forEach(function (k) {
        var p = k.split(":");
        fields += BLOCKS[+p[0]].registers[+p[1]].fields.length;
      });
    }
    var sub = {
      full: plural(BLOCKS.length, "address block") + " · " + plural(STATS.registerCount,
        "register") + " · " + plural(STATS.fieldCount, "field"),
      blocks: nb + " of " + plural(BLOCKS.length, "address block") + " · " +
        plural(regs, "register"),
      bits: nr + " of " + plural(STATS.registerCount, "register") + " · " +
        plural(fields, "field")
    }[mode];
    return '<header class="p-cover"><h1>' + esc(C.name) + '</h1><p class="p-meta">' +
      'Register map · vendor ' + esc(C.vendor) + ' · library ' + esc(C.library) + ' · version ' +
      esc(C.version) + '</p><p class="p-meta">' + sub + '<span class="p-mode">' +
      esc(modeName(mode)) + '</span></p></header>';
  }
  // Address map snapshot + blocks table: the block-level overview (`only` = selected blocks).
  function printSummary(only) {
    var map = scaled(mapCard(mapModel(only, true), 0, true).replace(/ id="map-card"/, ""),
      "map");
    var rows = BLOCKS.map(function (b, i) {
      if (only && !only[i]) return "";
      var clash = overlapsOf(i);
      return '<tr><td>' + esc(b.name) + '</td><td class="mono">' + esc(baseOf(i)) +
        '</td><td class="mono">' + esc(b.range) + ' · ' + fmtBytes(toInt(b.range)) + '</td><td>' +
        (b.baseAddressSource === "source" ? "source base" : "component-relative") +
        '</td><td class="num">' + b.registers.length.toLocaleString() + '</td><td>' +
        (clash.length ? "overlaps " + esc(clash.slice(0, 3).join(", ")) +
          (clash.length > 3 ? " +" + (clash.length - 3) : "") : "-") + '</td></tr>';
    }).join("");
    return '<section class="p-sum"><div class="p-map">' + map + '</div>' +
      '<h2>Address blocks</h2><table class="p-table"><thead><tr><th>Block</th><th>Base address' +
      '</th><th>Range</th><th>Type</th><th class="num">Registers</th><th>Overlaps</th></tr>' +
      '</thead><tbody>' + rows + '</tbody></table></section>';
  }
  function printBlockHead(b, bi) {
    return '<h2>' + esc(b.name) + '</h2><p class="p-meta mono">base ' + esc(baseOf(bi)) +
      ' · end ' + hx(toInt(baseOf(bi)) + toInt(b.range) - 1) + ' · range ' + esc(b.range) +
      ' · ' + plural(b.registers.length, "register") + '</p>';
  }
  function noIds(html) { return html.replace(/ id="[^"]*"/g, ""); }
  // Block-level detail: the register layout bar and a compact register list (no bit layouts).
  function printBlock(b, bi) {
    var list = b.registers.map(function (r, ri) {
      return '<tr><td>' + esc(r.name) + '</td><td class="mono">' + esc(r.addressOffset) +
        '</td><td class="mono">' + hx(fullAddr(bi, ri)) + '</td><td>' + esc(r.access || "-") +
        '</td><td class="num">' + r.fields.length + '</td></tr>';
    }).join("");
    return '<section class="p-blk">' + printBlockHead(b, bi) +
      scaled(noIds(blockLayout(b, bi, true)), "regs", bi) +
      '<table class="p-table p-regs"><thead><tr><th>Register</th><th>Offset</th>' +
      '<th>Full address</th><th>Access</th><th class="num">Fields</th></tr></thead><tbody>' +
      list + '</tbody></table></section>';
  }
  // Register-level detail: bit layout + field table.
  function printRegister(r, bi, ri) {
    return '<article class="p-reg"><h3>' + esc(r.name) + ' <span class="mono">' +
      esc(r.addressOffset) + '</span></h3><p class="p-meta mono">full ' +
      hx(fullAddr(bi, ri)) + ' · ' + (r.size || 32) + ' bits · ' +
      esc(r.access || "unspecified") + ' · reset ' + hx(resetValue(r)) + '</p>' +
      (r.description ? '<p>' + esc(r.description) + '</p>' : "") +
      bitfieldSvg(r, PRINT_PX) + '<div class="p-scale">Scale - ' + SCALE.bits.text + ' ' +
      bitsNum(r, PRINT_PX) + '</div>' +
      fieldTable(r, false) + '</article>';
  }
  function buildPrint(mode) {
    var root = document.getElementById("print-root");
    mode = mode || printMode;
    // A partial datasheet with nothing selected would be empty: print everything instead.
    if (mode === "blocks" && !nKeys(printSel.blocks)) mode = "full";
    if (mode === "bits" && !nKeys(printSel.regs)) mode = "full";
    if (root.innerHTML && root.dataset.mode === mode) return;
    var html = printCover(mode);
    if (mode === "full") html += printSummary(null) + printDeviceTree(null);
    if (mode === "blocks") {
      html += printSummary(printSel.blocks) + printDeviceTree(printSel.blocks);
    }
    BLOCKS.forEach(function (b, bi) {
      if (mode === "blocks") { if (printSel.blocks[bi]) html += printBlock(b, bi); return; }
      if (mode === "bits") {
        var picked = b.registers.map(function (r, ri) { return ri; }).filter(function (ri) {
          return printSel.regs[bi + ":" + ri];
        });
        if (!picked.length) return;
        html += '<section class="p-blk p-bits"><h2>' + esc(b.name) + '</h2>' +
          picked.map(function (ri) { return printRegister(b.registers[ri], bi, ri); }).join("") +
          '</section>';
        return;
      }
      html += '<section class="p-blk">' + printBlockHead(b, bi) +
        scaled(noIds(blockLayout(b, bi, true)), "regs", bi) + b.registers.map(function (r, ri) {
          return printRegister(r, bi, ri);
        }).join("") +
        '</section>';
    });
    root.dataset.mode = mode;
    root.innerHTML = html;
  }

  // ---- the Print menu ----
  function renderPrintMenu() {
    var el = document.getElementById("print-menu");
    el.hidden = !printOpen;
    document.getElementById("print-btn").setAttribute("aria-expanded", String(printOpen));
    if (!printOpen) return;
    el.innerHTML = '<div class="pm-head">Print or save as PDF</div>' +
      PRINT_MODES.map(function (m, i) {
        return '<button class="pm-item' + (i === printIndex ? " on" : "") + '" role="menuitem" ' +
          'data-print-mode="' + m.id + '" id="pm-' + m.id + '">' + icon(m.ic, 16) +
          '<span class="pm-text"><span class="pm-name">' + m.name +
          '</span><span class="pm-desc">' +
          m.desc + '</span></span>' + (m.choose ? '<span class="pm-go" title="Choose what to ' +
          'print">' + icon("right", 14) + '</span>' : "") + '</button>';
      }).join("");
  }
  function setPrintMenu(open) {
    printOpen = open;
    printIndex = Math.max(0, PRINT_MODES.map(function (m) { return m.id; }).indexOf(printMode));
    renderPrintMenu();
    var on = open && document.querySelector("#print-menu .pm-item.on");
    if (on) on.focus({ preventScroll: true });
  }
  function doPrint(mode) {
    printMode = mode;
    printOpen = false;
    renderPrintMenu();
    if (mode === "blocks") printSel.blocks = Object.assign({}, selBlocks);
    if (mode === "bits") printSel.regs = Object.assign({}, selRegs);
    var root = document.getElementById("print-root");
    root.innerHTML = "";
    buildPrint(mode);
    window.print();
  }
  // Ctrl+P / browser menu: print whatever was confirmed last (Full the first time).
  window.addEventListener("beforeprint", function () { buildPrint(printMode); });
  window.addEventListener("afterprint", function () {
    var root = document.getElementById("print-root");
    root.innerHTML = "";
    delete root.dataset.mode;
  });

  // ---- the picker: choose which blocks / registers go into a partial datasheet ----
  var pdMode = "blocks", pdFilter = "", pdGroups = {}, pdHay = null;
  function pdSeed(mode) {
    // Start from the page you are on, but only when nothing has been picked before.
    if (mode === "blocks" && !nKeys(selBlocks) && (S.view === "block" || S.view === "reg")) {
      selBlocks[S.b] = true;
    }
    if (mode === "bits" && !nKeys(selRegs) && S.view === "reg") selRegs[S.b + ":" + S.r] = true;
    pdGroups = {};
    if (S.view === "block" || S.view === "reg") pdGroups[S.b] = true;
  }
  function pdBlockVisible(bi) {
    var b = BLOCKS[bi];
    return !pdFilter || FZ.score(FZ.query(pdFilter), (b.name + " " + b.baseAddress)
      .toLowerCase(), true) >= 0;
  }
  function pdVisRegs(bi) {
    if (!pdHay) {
      pdHay = BLOCKS.map(function (b) {
        return b.registers.map(function (r) {
          return (r.name + " " + r.addressOffset + " " + r.fields.map(function (f) {
            return f.name;
          }).join(" ")).toLowerCase();
        });
      });
    }
    var out = [], pdTokens = FZ.query(pdFilter);
    BLOCKS[bi].registers.forEach(function (r, ri) {
      if (!pdFilter || FZ.score(pdTokens, pdHay[bi][ri], true) >= 0) out.push(ri);
    });
    return out;
  }
  function pdShell() {
    var blocks = pdMode === "blocks";
    return '<div class="pd-head"><div><h2 id="pd-title">' + (blocks ? "Print address blocks"
      : "Print bit layouts") + '</h2><div class="pd-sub">' + (blocks
      ? "Choose the address blocks to include. The datasheet gets the address map and block " +
        "table for your choice, then each block’s register layout and register list."
      : "Choose the registers to include. Each one prints its bit layout and field table.") +
      '</div></div><button class="icon-btn" data-pd-close="1" aria-label="Close">' +
      icon("x", 16) + '</button></div><div class="pd-tools"><label class="filter-box pd-filter">' +
      icon("filter", 14) + '<input id="pd-filter" type="search" placeholder="' + (blocks
        ? "Filter blocks" : "Filter registers & fields") + '" autocomplete="off" ' +
      'spellcheck="false" aria-label="Filter"></label><button class="btn sm" id="pd-all" ' +
      'data-pd-all="1"></button><button class="btn sm ghost" data-pd-none="1">Clear</button>' +
      '</div><div class="pd-list" id="pd-list"></div><div class="pd-foot"><span class="pd-count" ' +
      'id="pd-count" aria-live="polite"></span><button class="btn" data-pd-close="1">Cancel' +
      '</button><button class="btn primary" id="pd-go" data-pd-go="1"></button></div>';
  }
  // A group is open if toggled so, else when there is one block, a filter, or a pick inside it.
  function pdIsOpen(bi) {
    if (pdGroups[bi] !== undefined) return pdGroups[bi];
    return BLOCKS.length === 1 || !!pdFilter || Object.keys(selRegs).some(function (k) {
      return +k.split(":")[0] === bi;
    });
  }
  function pdRenderList(keepScroll) {
    var list = document.getElementById("pd-list"), keep = list.scrollTop, html = "";
    if (pdMode === "blocks") {
      BLOCKS.forEach(function (b, bi) {
        if (!pdBlockVisible(bi)) return;
        html += '<label class="pd-row"><input type="checkbox" data-pd-block="' + bi + '"' +
          (selBlocks[bi] ? " checked" : "") + '><span class="blk-dot" style="background:' +
          PALETTE[bi % PALETTE.length] + '"></span><span class="pd-name">' + esc(b.name) +
          '</span><span class="pd-meta mono">' + esc(baseOf(bi)) + ' · ' + esc(b.range) +
          '</span><span class="pd-n">' + plural(b.registers.length, "register") +
          '</span></label>';
      });
    } else {
      BLOCKS.forEach(function (b, bi) {
        var vis = pdVisRegs(bi);
        if (!vis.length) return;
        var open = pdIsOpen(bi);
        html += '<div class="pd-group' + (open ? " open" : "") + '"><div class="pd-ghead">' +
          '<button class="twisty pd-tw" data-pd-twisty="' + bi + '" aria-expanded="' + open +
          '" aria-label="Show registers of ' + esc(b.name) + '">' + icon("chev", 14) +
          '</button><label class="pd-gcheck"><input type="checkbox" data-pd-gblock="' + bi +
          '"><span class="blk-dot" style="background:' + PALETTE[bi % PALETTE.length] +
          '"></span><span class="pd-name">' + esc(b.name) + '</span></label><span class="pd-n" ' +
          'data-pd-gcount="' + bi + '"></span></div>';
        if (open) {
          html += '<div class="pd-regs">' + vis.map(function (ri) {
            var r = b.registers[ri];
            return '<label class="pd-row"><input type="checkbox" data-pd-reg="' + bi + ':' + ri +
              '"' + (selRegs[bi + ":" + ri] ? " checked" : "") + '><span class="pd-name">' +
              esc(r.name) + '</span><span class="pd-meta mono">' + esc(r.addressOffset) +
              '</span><span class="pd-n">' + plural(r.fields.length, "field") + '</span></label>';
          }).join("") + '</div>';
        }
        html += '</div>';
      });
    }
    list.innerHTML = html || '<div class="pd-empty">Nothing matches “' + esc(pdFilter) + '”.</div>';
    list.scrollTop = keepScroll ? keep : 0;
  }
  // Counts, button state and group tri-state checkboxes - updated in place, never re-rendered,
  // so ticking a box does not move the scroll position or the focus.
  function pdSummary() {
    var blocks = pdMode === "blocks", n = nKeys(blocks ? selBlocks : selRegs);
    document.getElementById("pd-count").textContent = n + " of " + (blocks
      ? plural(BLOCKS.length, "block") : plural(STATS.registerCount, "register")) + " selected";
    var go = document.getElementById("pd-go");
    go.disabled = !n;
    go.textContent = n ? "Print " + plural(n, blocks ? "block" : "register") : "Select to print";
    document.getElementById("pd-all").textContent = pdFilter ? "Select shown" : "Select all";
    if (blocks) return;
    document.querySelectorAll("[data-pd-gblock]").forEach(function (box) {
      var bi = +box.dataset.pdGblock, vis = pdVisRegs(bi), k = 0;
      vis.forEach(function (ri) { if (selRegs[bi + ":" + ri]) k++; });
      box.checked = k > 0 && k === vis.length;
      box.indeterminate = k > 0 && k < vis.length;
    });
    document.querySelectorAll("[data-pd-gcount]").forEach(function (el) {
      var bi = +el.dataset.pdGcount, k = 0;
      Object.keys(selRegs).forEach(function (key) { if (+key.split(":")[0] === bi) k++; });
      el.textContent = k + " of " + BLOCKS[bi].registers.length + " selected";
    });
  }
  function pdOpen(mode) {
    pdMode = mode;
    pdFilter = "";
    printOpen = false;
    renderPrintMenu();
    pdSeed(mode);
    document.getElementById("pd").innerHTML = pdShell();
    document.getElementById("print-dlg").hidden = false;
    pdRenderList(false);
    pdSummary();
    document.getElementById("pd-filter").focus();
  }
  function pdClose() {
    document.getElementById("print-dlg").hidden = true;
    document.getElementById("print-btn").focus();
  }
  function pdSetAll(on) {
    var sel = pdMode === "blocks" ? selBlocks : selRegs;
    if (!on) {
      (pdMode === "blocks" ? (selBlocks = {}) : (selRegs = {}));
    } else if (pdMode === "blocks") {
      BLOCKS.forEach(function (b, bi) { if (pdBlockVisible(bi)) sel[bi] = true; });
    } else {
      BLOCKS.forEach(function (b, bi) {
        pdVisRegs(bi).forEach(function (ri) { sel[bi + ":" + ri] = true; });
      });
    }
    pdRenderList(true);
    pdSummary();
  }
  function pdChange(t) {
    var d = t.dataset || {};
    if (d.pdBlock != null) {
      if (t.checked) selBlocks[d.pdBlock] = true; else delete selBlocks[d.pdBlock];
    } else if (d.pdReg != null) {
      if (t.checked) selRegs[d.pdReg] = true; else delete selRegs[d.pdReg];
    } else if (d.pdGblock != null) {
      var bi = +d.pdGblock;
      pdVisRegs(bi).forEach(function (ri) {
        if (t.checked) selRegs[bi + ":" + ri] = true; else delete selRegs[bi + ":" + ri];
      });
      document.querySelectorAll('#pd-list [data-pd-reg^="' + bi + ':"]').forEach(function (box) {
        box.checked = t.checked;
      });
    } else {
      return false;
    }
    pdSummary();
    return true;
  }
  function pdGo() {
    if (!nKeys(pdMode === "blocks" ? selBlocks : selRegs)) return;
    document.getElementById("print-dlg").hidden = true;
    doPrint(pdMode);
  }

  // ---------- events ----------
  var CLICK_TARGETS = "[data-copy],[data-sort],[data-anom]," +
    "[data-regs-mode],[data-bit],[data-more]," +
    "[data-bits-mode],[data-val-reset],[data-anom-more],[data-pop-open]," +
    "[data-pop-close],[data-map-mode],[data-map-only-bad],[data-href]," +
    "[data-calc],#issues-btn,[data-print-mode],[data-pd-close],[data-pd-all],[data-pd-none]," +
    "[data-pd-go],[data-pd-twisty],#print-dlg,#print-btn,[data-dt-copy],[data-dt-download]";
  function onActivate(t, ev) {
    var d = t.dataset || {};
    // The bubble toggles; the map's overlap chip only ever opens.
    if (t.id === "issues-btn") return setIssues(!issuesOpen);
    if (d.popOpen != null) return setIssues(true);
    if (d.popClose != null) {
      setIssues(false);
      return document.getElementById("issues-btn").focus();
    }
    if (d.calc != null) {
      S.calcOpen = !S.calcOpen;
      save("calcOpen", S.calcOpen);
      render(false);
      var box = document.getElementById("reg-val");
      return box && S.calcOpen ? box.focus() : undefined;
    }
    if (d.mapMode != null) return setMapMode(d.mapMode);
    if (d.mapOnlyBad != null) {
      S.mapOnlyBad = !S.mapOnlyBad;
      save("mapOnlyBad", S.mapOnlyBad);
      return render(false);
    }
    if (d.copy != null) { ev.preventDefault(); return copyText(d.copy); }
    if (d.dtCopy != null) {
      return copyText(document.getElementById("dts").textContent, dtFileName());
    }
    if (d.dtDownload != null) return dtDownload();
    if (d.bit != null) return flipBit(+d.bit);
    if (d.more != null) {
      var box = t.closest("td").querySelector(".fdesc"), open = box.classList.toggle("clamp") === false;
      t.textContent = open ? "less" : "more";
      return t.setAttribute("aria-expanded", String(open));
    }
    if (d.regsMode != null || d.bitsMode != null) {
      var kind = d.regsMode != null ? "regs" : "bits", key = kind + "Mode";
      S[key] = d[key] === "min" ? "min" : "normal";
      save(key, S[key]);
      render(false);
      // Keep keyboard focus on the toggle, which was redrawn.
      return document.querySelector("[data-" + kind + "-mode]").focus({ preventScroll: true });
    }
    if (d.valReset != null) {
      var rt = resetText(BLOCKS[S.b].registers[S.r]);
      document.getElementById("reg-val").value = rt;
      applyValue(rt);
      return document.getElementById("reg-val").focus();
    }
    if (d.sort) {
      if (S.sortKey === d.sort) S.sortDir *= -1;
      else { S.sortKey = d.sort; S.sortDir = 1; }
      return render(false);
    }
    if (d.anom) { S.anomType = d.anom; S.anomLimit = 100; return render(false); }
    if (d.anomMore != null) { S.anomLimit += 100; return render(false); }
    if (d.href != null) {
      // A click on the row's own link or copy button is handled by that element.
      if (ev.target.closest("a,button,input")) return;
      return go(d.href);
    }
    if (t.id === "print-dlg") { if (ev.target === t) pdClose(); return; }
    if (d.pdClose != null) return pdClose();
    if (d.pdAll != null) return pdSetAll(true);
    if (d.pdNone != null) return pdSetAll(false);
    if (d.pdGo != null) return pdGo();
    if (d.pdTwisty != null) {
      pdGroups[+d.pdTwisty] = !pdIsOpen(+d.pdTwisty);
      pdRenderList(true);
      return pdSummary();
    }
    if (d.printMode) return d.printMode === "full" ? doPrint("full") : pdOpen(d.printMode);
    if (t.id === "print-btn") return setPrintMenu(!printOpen);
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest(CLICK_TARGETS);
    // A click anywhere outside the open popover (and its bubble) dismisses it.
    if (issuesOpen && !ev.target.closest("#issues-pop,#issues-btn,[data-pop-open]")) {
      setIssues(false);
    }
    // Same for the print menu: any click outside it (or its button) closes it.
    if (printOpen && !ev.target.closest("#print-menu,#print-btn")) {
      setPrintMenu(false);
    }
    if (t) onActivate(t, ev);
  });
  document.addEventListener("change", function (ev) {
    if (ev.target && ev.target.dataset) pdChange(ev.target);
  });
  document.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t.id === "pd-filter") {
      pdFilter = t.value.trim().toLowerCase();
      pdRenderList(false);
      return pdSummary();
    }
    if (t.id === "reg-val") return applyValue(t.value);
    if (t.id === "dt-base") return applyDtBase(t.value);
    if (t.id === "filter") {
      // Repaint only the rows so the filter input keeps focus while typing.
      S.filter = t.value;
      var rows = tableRows();
      document.getElementById("rows").innerHTML = tableBody(rows);
      document.getElementById("row-count").textContent = rows.length + " / " +
        BLOCKS[S.b].registers.length;
    }
  });
  // Overview: lane hover card + linked table row. Block page: segment <-> row.
  var laneHover = null;
  document.addEventListener("mousemove", function (ev) {
    if (S.view === "overview") {
      var seg = ev.target.closest(".lane-seg"), row = ev.target.closest(".blk-link");
      var i = seg ? +seg.dataset.lane : row ? +row.dataset.blkLink : null;
      if (i !== laneHover) {
        laneHover = i;
        linkBlock(i);
        // Same focus treatment as the other two maps, whether hovered here or via its row.
        var laneSel = i == null ? null : '.lane-seg[data-lane="' + i + '"]';
        document.querySelectorAll(".lane-grid").forEach(function (g) { focusTrack(g, laneSel); });
        var lane0 = laneSel && document.querySelector(laneSel);
        if (lane0 && !seg) reveal(lane0);
        // Hovering the map scrolls the table to the block's row, and the reverse above.
        if (i != null && seg) {
          var tr0 = document.querySelector('.blk-link[data-blk-link="' + i + '"]');
          if (tr0) reveal(tr0);
        }
      }
      showBlockTip(seg ? i : null, ev.clientX, ev.clientY);
      return;
    }
    if (S.view === "block") {
      var a = ev.target.closest(".addr-seg"), tr = ev.target.closest("tr[data-ri]");
      var ri = a && a.dataset.ri != null ? +a.dataset.ri : tr ? +tr.dataset.ri : null;
      if (ri !== hlReg && ri != null) {
        // Bring the partner into its own scroll box: segment -> row, row -> segment.
        var partner = a ? document.querySelector('tr[data-ri="' + ri + '"]')
          : document.querySelector('.addr-seg[data-ri="' + ri + '"]');
        if (partner) reveal(partner);
      }
      highlightReg(ri);
      showRegTip(a ? ri : null, a && a.dataset.gap, ev.clientX, ev.clientY);
    }
  });
  document.addEventListener("mousemove", function (ev) {
    if (S.view !== "reg") return;
    var g = ev.target.closest("g[data-seg]"), f = ev.target.closest("[data-f]");
    showTip(g ? CUR_SEGS[+g.dataset.seg] : null, ev.clientX, ev.clientY);
    var fi = f ? +f.dataset.f : null;
    // Same as the other two maps: hovering a field in the diagram scrolls the field table
    // to its row (the row itself is already in view when you hover it, so only one way).
    if (fi != null && fi !== hlField && g) {
      var row = document.querySelector('tr[data-f="' + fi + '"]');
      if (row) reveal(row);
    }
    highlightField(fi);
  });
  document.addEventListener("keydown", function (ev) {
    var active = document.activeElement || {};
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName || "");
    // While the print picker is open it owns the keyboard (Esc closes; the rest is native).
    if (!document.getElementById("print-dlg").hidden) {
      if (ev.key === "Escape") { ev.preventDefault(); pdClose(); }
      return;
    }
    if (SH.onKey(ev)) return;  // the palette took it
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      return SH.palOpen();
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (printOpen) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setPrintMenu(false);
        return document.getElementById("print-btn").focus();
      }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        printIndex = (printIndex + (ev.key === "ArrowDown" ? 1 : PRINT_MODES.length - 1)) %
          PRINT_MODES.length;
        renderPrintMenu();
        return document.querySelector("#print-menu .pm-item.on").focus();
      }
    }
    if (ev.key === "Escape" && issuesOpen) {
      setIssues(false);
      return document.getElementById("issues-btn").focus();
    }
    if (ev.key === "Escape" && S.view === "overview" && S.mapMode === "max") {
      ev.preventDefault();
      return setMapMode("normal");
    }
    if (ev.key === "Escape") {
      document.body.classList.remove("nav-open");
      if (typing) active.blur();
      return;
    }
    if (typing) return;
    if (ev.key === "/") { ev.preventDefault(); return SH.palOpen(); }
    if (ev.key === "?") { ev.preventDefault(); return go("#/guide"); }
    if ((ev.key === "m" || ev.key === "M") && S.view === "overview" && BLOCKS.length) {
      ev.preventDefault();
      return setMapMode(S.mapMode === "max" ? "normal" : "max");
    }
    if ((ev.key === "j" || ev.key === "k") && S.view === "reg") {
      var to = S.r + (ev.key === "j" ? 1 : -1);
      if (BLOCKS[S.b].registers[to]) return go(hrefReg(S.b, to));
      return;
    }
    // Enter/Space activate focused non-link controls (address-map blocks).
    if ((ev.key === "Enter" || ev.key === " ") && active.matches &&
        active.matches('[role="button"]')) {
      ev.preventDefault();
      onActivate(active, ev);
    }
  });
  window.addEventListener("hashchange", route);

  // ---------- init ----------
  S.mapMode = load("mapMode", "normal") === "min" ? "min" : "normal";
  // The diagram starts collapsed on short windows (more room for the table) until you choose.
  S.bitsMode = load("bitsMode", window.innerHeight < 760 ? "min" : "normal") === "min"
    ? "min" : "normal";
  S.regsMode = load("regsMode", window.innerHeight < 760 ? "min" : "normal") === "min"
    ? "min" : "normal";
  S.mapOnlyBad = !!load("mapOnlyBad", false);
  S.calcOpen = !!load("calcOpen", false);
  SH.init({
    goTo: goToEntries, own: ownEntries, go: go, ownRegs: ownRegs, selfNav: selfNav,
    // Register maps sit one folder below the root; this register map's own rows come from ownEntries.
    prefix: "../", self: SELF,
    notes: { loading: "Loading the other register maps…",
             failed: "Other register maps are unavailable here (search-index.js not found) - " +
               "showing this one only." }
  });
  document.getElementById("print-btn").innerHTML = icon("print", 16) +
    '<span class="btn-label">Print</span>';
  buildNav();
  route();
  // Widths change with the window and with the sidebar, so the numeric scale re-measures.
  // The label rows under the Register layout depend on widths too, so they re-fit.
  new ResizeObserver(function () {
    updateScale();
    fitLabels(document.getElementById("main"));
  }).observe(document.getElementById("main"));
})();
