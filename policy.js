// The Meta ad policy matcher of the desktop app (engine/bluxtech_engine/policy.py), in JavaScript, so the admin page
// can show what a rule catches before it is saved. Same normalization, same rule merge (shipped file, then the
// admin's rows by id), same near / unless / window logic. The patterns are Python regular expressions: pyToJs turns
// the parts the two dialects read differently (\w on Arabic, \b, lone braces, (?P<name>)) into JavaScript.
(function (root) {
  const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;
  const PUNCT = /[،؛؟۔.,;:!?"'«»()[\]{}…\-–—_/\\*]+/g;
  const MAP = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي", "٪": "%" };
  for (let i = 0; i < 10; i++) MAP[String.fromCharCode(0x660 + i)] = MAP[String.fromCharCode(0x6f0 + i)] = String(i);
  const MAP_RE = new RegExp(`[${Object.keys(MAP).join("")}]`, "g");
  const fold = (t) => t.replace(MAP_RE, (c) => MAP[c]);

  /** The form the rules' patterns are written in. */
  function norm(text) {
    let t = fold(String(text || "").normalize("NFC").replace(TASHKEEL, ""));
    t = t.replace(PUNCT, " ");
    return t.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  }
  /** The Arabic letter folding of norm(), on a pattern (its regex syntax is left alone). */
  const normPattern = (p) => fold(String(p).normalize("NFC").replace(TASHKEEL, ""));

  // ---- Python regex -> JavaScript (u flag)
  const W = "\\p{L}\\p{N}_";
  const ESCAPES = "dDsSwWbBnrtfv0xuAZ123456789";
  const SYNTAX = "^$\\.*+?()[]{}|/";
  /** Throws an Error with a message for the admin when the pattern is not one the app can read. */
  function pyToJs(p) {
    let out = "", cls = false;
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === "\\") {
        const n = p[i + 1];
        if (n === undefined) throw new Error("The pattern ends with a lone \\.");
        i++;
        if (n === "w") out += cls ? W : `[${W}]`;
        else if (n === "W") { if (cls) throw new Error("\\W inside [ ] is not supported: write [^…] instead."); out += `[^${W}]`; }
        else if (n === "b" && !cls) out += `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
        else if (n === "B" && !cls) out += `(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
        else if (n === "A" && !cls) out += "^";
        else if (n === "Z" && !cls) out += "$";
        else if (ESCAPES.includes(n) && n !== "A" && n !== "Z") out += "\\" + n;
        else if (SYNTAX.includes(n) || (cls && n === "-")) out += "\\" + n;
        else out += n;                                          // \، \' ...: Python reads the character itself
        continue;
      }
      if (cls) {
        if (c === "]") cls = false;
        out += c;
        continue;
      }
      if (c === "[") {
        cls = true;
        out += c;
        if (p[i + 1] === "^") out += p[++i];
        if (p[i + 1] === "]") out += "\\" + p[++i];             // a ] first in a class is a literal ] in Python
        continue;
      }
      if (c === "(" && p.startsWith("(?P<", i)) { out += "(?<"; i += 3; continue; }
      if (c === "(" && p.startsWith("(?P=", i)) {
        const end = p.indexOf(")", i);
        out += `\\k<${p.slice(i + 4, end)}>`;
        i = end;
        continue;
      }
      if (c === "(" && /^\(\?[aiLmsux]+[):]/.test(p.slice(i))) throw new Error("Inline flags like (?i) are not supported: the app already ignores case.");
      if (c === "{") {
        const m = /^\{\d+(?:,\d*)?\}/.exec(p.slice(i));
        if (m) { out += m[0]; i += m[0].length - 1; } else out += "\\{";
        continue;
      }
      if (c === "}") { out += "\\}"; continue; }
      out += c;
    }
    if (cls) throw new Error("A [ is never closed.");
    return out;
  }

  /** {name} pieces written into a pattern, as the app does. */
  function withTerms(pat, terms) {
    for (const [name, val] of Object.entries(terms || {})) pat = pat.split(`{${name}}`).join(`(?:${val})`);
    return pat;
  }
  const unknownTerms = (pat, terms) =>
    [...String(pat || "").matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1]).filter((n) => !(n in (terms || {})));

  function compile(pat, terms) {
    if (!pat) return null;
    return new RegExp(pyToJs(normPattern(withTerms(pat, terms))), "giu");
  }

  /** The rules the app ends up with: shipped ({terms, rules}) then the cloud rows ({id, body, enabled}) by id.
   *  Returns {terms, rules: [{...rule, source, enabled, error?}]} with every rule, off ones too. */
  function merge(shipped, cloudRules, cloudTerms) {
    const terms = { ...((shipped && shipped.terms) || {}) };
    for (const t of cloudTerms || []) terms[t.name] = t.pattern;
    const byId = new Map();
    for (const r of (shipped && shipped.rules) || []) byId.set(r.id, { ...r, source: "shipped", shipped: { ...r } });
    for (const row of cloudRules || []) {
      const base = byId.get(row.id);
      byId.set(row.id, {
        ...(base || {}), ...(row.body || {}), id: row.id, enabled: row.enabled !== false,
        source: base ? (Object.keys(row.body || {}).length ? "edited" : "shipped") : "added",
        shipped: base ? base.shipped : null, row,
      });
    }
    const rules = [...byId.values()].map((r) => {
      const out = { ...r, enabled: r.enabled !== false };
      try {
        if (!r.any) throw new Error("The rule has no pattern (any).");
        const missing = ["any", "near", "unless"].flatMap((k) => unknownTerms(r[k], terms));
        if (missing.length) throw new Error(`Unknown piece {${missing[0]}}.`);
        out._any = compile(r.any, terms);
        out._near = compile(r.near, terms);
        out._unless = compile(r.unless, terms);
      } catch (e) {
        out.error = e.message;
      }
      return out;
    });
    return { terms, rules };
  }

  // ---- scanning, as policy.scan does
  function index(words) {
    let text = "";
    const owner = [];
    words.forEach((w, i) => {
      const n = norm(w.w);
      if (!n) return;
      if (text) { text += " "; owner.push(i); }
      text += n;
      for (let k = 0; k < n.length; k++) owner.push(i);
    });
    return { text, owner };
  }
  function spans(rx, text, owner) {
    const out = [];
    if (!rx) return out;
    rx.lastIndex = 0;
    for (const m of text.matchAll(rx)) {
      let a = m.index, b = m.index + m[0].length;
      while (a < b && text[a] === " ") a++;
      while (b > a && text[b - 1] === " ") b--;
      if (a < b) out.push([owner[a], owner[b - 1]]);
    }
    return out;
  }

  /** Hits of the (merged) rules in a text (or a list of words): [{rule, severity, category, reason, text, w0, w1}]. Off and broken
   *  rules are skipped. */
  function scan(text, rules) {
    const words = (Array.isArray(text) ? text.map(String) : String(text || "").split(/\s+/)).filter(Boolean).map((w) => ({ w }));
    if (!words.length) return [];
    const { text: t, owner } = index(words);
    let hits = [];
    for (const r of rules) {
      if (!r.enabled || r.error || !r._any) continue;
      const near = r._near ? spans(r._near, t, owner) : null;
      const unless = r._unless ? spans(r._unless, t, owner) : [];
      const win = parseInt(r.window, 10) || 5, uwin = parseInt(r.unless_window, 10) || 2;
      const found = [];
      for (let [w0, w1] of spans(r._any, t, owner)) {
        if (unless.some(([u0, u1]) => u0 <= w1 + uwin && u1 >= w0 - uwin)) continue;
        if (near) {
          const close = near.filter(([n0, n1]) => n0 <= w1 + win && n1 >= w0 - win && !(n0 === w0 && n1 === w1));
          if (!close.length) continue;
          w0 = Math.min(w0, ...close.map((x) => x[0]));
          w1 = Math.max(w1, ...close.map((x) => x[1]));
        }
        const last = found[found.length - 1];
        if (last && w0 <= last[1] + 1) last[1] = Math.max(last[1], w1);
        else found.push([w0, w1]);
      }
      for (const [w0, w1] of found)
        hits.push({ rule: r.id, category: r.category || "", severity: r.severity || "warn", reason: r.reason || "",
                    text: words.slice(w0, w1 + 1).map((w) => w.w).join(" "), w0, w1 });
    }
    const blocks = hits.filter((h) => h.severity === "block");
    hits = hits.filter((h) => h.severity === "block" || !blocks.some((b) => b.w0 <= h.w0 && h.w1 <= b.w1));
    hits.sort((a, b) => a.w0 - b.w0 || (a.severity !== "block") - (b.severity !== "block"));
    return hits;
  }

  root.CSPolicy = { norm, normPattern, pyToJs, compile, merge, scan, unknownTerms };
})(typeof window !== "undefined" ? window : globalThis);
