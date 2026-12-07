/* Fuzzy matching shared by the register map viewer (main.js) and the index (index.js).
   Pure functions, no DOM. Haystacks must already be lower-case.

     RegmapFuzzy.query(text)                 -> lower-case tokens (split on whitespace)
     RegmapFuzzy.score(tokens, hay, typo)    -> -1 (no match) or a rank sum, lower is better
     RegmapFuzzy.marks(tokens, label)        -> merged [start, end) ranges to highlight

   Every token must match. A token matches, best to worst, as: a prefix (0), the start of a word
   (1), anywhere inside (2), an in-order subsequence with a tight span - "tldbg" finds
   "TLDebugModule" (3) - or, when `typo` is on, a word one edit away - "denali" finds "denali"
   typed "dneli" (4). Tokens under 3 characters only match as plain substrings, and typo
   tolerance needs 4+, so short queries stay precise. */
(function (root) {
  "use strict";

  function isAl(c) { return (c >= 48 && c <= 57) || (c >= 97 && c <= 122); }

  function query(text) {
    return String(text || "").toLowerCase().split(/\s+/).filter(Boolean);
  }

  // True when t is one edit (substitute, insert, delete, swap two neighbours) away from s[i..j).
  function ed1(t, s, i, j) {
    var tl = t.length, wl = j - i, a = 0, b = 0, rt, rw;
    while (a < tl && a < wl && t.charCodeAt(a) === s.charCodeAt(i + a)) a++;
    while (b < tl - a && b < wl - a && t.charCodeAt(tl - 1 - b) === s.charCodeAt(j - 1 - b)) b++;
    rt = tl - a - b;
    rw = wl - a - b;
    if (rt <= 1 && rw <= 1) return true;
    return rt === 2 && rw === 2 && t.charCodeAt(a) === s.charCodeAt(i + a + 1) &&
      t.charCodeAt(a + 1) === s.charCodeAt(i + a);
  }

  // Some word of s (runs of a-z0-9) is one edit away from t.
  function wordNear(t, s) {
    var tl = t.length, n = s.length, i = 0, j, wl;
    while (i < n) {
      while (i < n && !isAl(s.charCodeAt(i))) i++;
      j = i;
      while (j < n && isAl(s.charCodeAt(j))) j++;
      wl = j - i;
      if (wl >= tl - 1 && wl <= tl + 1 && ed1(t, s, i, j)) return true;
      i = j + 1;
    }
    return false;
  }

  // t occurs in s in order with its characters at most `limit` apart overall; `pos`, when
  // given, receives the matched indices. A cheap one-pass reject keeps non-matches fast.
  function subseq(t, s, pos) {
    var tl = t.length, n = s.length, limit = tl * 2 + 2, i, j = 0, first;
    for (i = 0; i < n && j < tl; i++) if (s.charCodeAt(i) === t.charCodeAt(j)) j++;
    if (j < tl) return false;
    for (first = s.indexOf(t.charAt(0)); first >= 0; first = s.indexOf(t.charAt(0), first + 1)) {
      j = 1;
      if (pos) { pos.length = 0; pos.push(first); }
      for (i = first + 1; i < n && j < tl && i - first < limit; i++) {
        if (s.charCodeAt(i) === t.charCodeAt(j)) { if (pos) pos.push(i); j++; }
      }
      if (j === tl) return true;
    }
    return false;
  }

  function tokenRank(t, s, typo) {
    var at = s.indexOf(t);
    if (at === 0) return 0;
    if (at > 0) return isAl(s.charCodeAt(at - 1)) ? 2 : 1;
    if (t.length < 3) return -1;
    if (subseq(t, s, null)) return 3;
    if (typo && t.length >= 4 && wordNear(t, s)) return 4;
    return -1;
  }

  function score(tokens, s, typo) {
    var sum = 0, i, r;
    for (i = 0; i < tokens.length; i++) {
      r = tokenRank(tokens[i], s, typo);
      if (r < 0) return -1;
      sum += r;
    }
    return sum;
  }

  function marks(tokens, label) {
    var s = String(label).toLowerCase(), raw = [], out = [], i, k, t, at, pos;
    for (i = 0; i < tokens.length; i++) {
      t = tokens[i];
      at = s.indexOf(t);
      if (at >= 0) {
        raw.push([at, at + t.length]);
      } else if (t.length >= 3) {
        pos = [];
        if (subseq(t, s, pos)) for (k = 0; k < pos.length; k++) raw.push([pos[k], pos[k] + 1]);
      }
    }
    raw.sort(function (a, b) { return a[0] - b[0]; });
    for (i = 0; i < raw.length; i++) {
      if (out.length && raw[i][0] <= out[out.length - 1][1]) {
        out[out.length - 1][1] = Math.max(out[out.length - 1][1], raw[i][1]);
      } else {
        out.push([raw[i][0], raw[i][1]]);
      }
    }
    return out;
  }

  root.RegmapFuzzy = { query: query, score: score, marks: marks };
})(typeof window !== "undefined" ? window : this);
