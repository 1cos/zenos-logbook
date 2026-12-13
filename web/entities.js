/* Zeno's Logbook 1.4 — names in entries (people, equipment, dates). Pure functions, no storage: the same text always gives the same names,
   so old and new entries are treated alike and nothing is copied anywhere. Corrections (alias / hide) come from the server as `fixes`. */
(function (G) {
  const MONTHS = "jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december".split(" ");
  const DAYS = "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun".split(" ");
  // capitalised words that are not names
  const COMMON = new Set(("the a an and or but if so on in at to of for from by with without as is are was were be been has have had it its this that these those there here " +
    "i we you he she they him her his them our your my me not no yes ok okay done open update still also then when while after before during yesterday today tomorrow tonight morning evening " +
    "first second third last next new old big small chef service kitchen station line pass bar dining room bathroom restroom store storage staff team all some any every each both one two three " +
    "please thanks thank note notes called checked found sent said told asked felt called works worked came went got get put set made make use used need needs will would could should can may might must " +
    "dec nov oct sep sept aug jul jun apr mar feb jan ac pm am usd").split(" "));
  const EQUIP = ["refrigerated counter", "ice machine", "walk-in", "walk in", "oven", "freezer", "fridge", "refrigerator", "cooler", "dishwasher", "hood", "grill", "fryer", "mixer", "slicer",
    "stove", "range", "warmer", "heat lamp", "saladette", "printer", "compressor", "bathroom", "restroom", "toilet", "sink", "drain", "dish machine", "hot box", "salamander", "panini press", "blender", "scale", "ac unit", "ac units"];
  const MODSTOP = new Set(("the a an and or of in on at to for from by with new old big small little main double door two three one our their his her this that is are was were has have had still also then " +
    "chef broken old repaired replaced fixed dead hot cold").split(" "));
  const ABSENT = /\b(absent|absence|out sick|called (in|out)|no[- ]?show|didn'?t (come|show)|not coming in|not coming|staying home|out on rest|on rest|day off|sick)\b/i;
  const HEALTH = /\b(ER|emergency room|hospital|doctor|injur\w*|sprain\w*|fracture\w*|medical|urgent care|dizzy|nauseous|fever)\b/;
  const BREAK = /\b(broke|broken|not working|stopped working|doesn'?t work|won'?t|will not|out of order|burnt|burned|leak|tripped|error|repair|not keeping|fault|melted)\b/i;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const norm = s => s.toLowerCase().replace(/[’']s\b/g, "").replace(/[^a-z0-9/ -]/g, " ").replace(/\s+/g, " ").trim();
  const status = t => { const m = /^\s*(OPEN|DONE)\b/i.exec(t || ""); return m ? m[1].toUpperCase() : "" };

  // find mentions in one text: [{start,end,key,name,kind}]
  function scan(text, authors) {
    const out = [], taken = [];
    const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
    const add = (a, b, name, kind) => { if (free(a, b)) { taken.push([a, b]); out.push({ start: a, end: b, name, key: kind + ":" + norm(name), kind }) } };
    // dates: "Dec 4", "December 3", "11/18/2026", "13/11/2026"
    const reD = new RegExp("\\b(" + MONTHS.join("|") + ")\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?", "gi");
    for (let m; (m = reD.exec(text));) add(m.index, m.index + m[0].length, m[1].slice(0, 3).toLowerCase() + " " + Number(m[2]), "date");
    const reN = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
    for (let m; (m = reN.exec(text));) { const a = Number(m[1]), b = Number(m[2]); const mo = a > 12 ? b : a, d = a > 12 ? a : b; if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) add(m.index, m.index + m[0].length, "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")[mo - 1] + " " + d, "date") }
    // equipment: up to 2 modifier words before the noun
    const nouns = EQUIP.slice().sort((a, b) => b.length - a.length).map(esc).join("|");
    const reE = new RegExp("((?:[A-Za-z0-9][A-Za-z0-9'’-]*\\s+){0,2})\\b(" + nouns + ")\\b", "gi");
    for (let m; (m = reE.exec(text));) {
      let mods = (m[1] || "").trim().split(/\s+/).filter(Boolean);
      while (mods.length && (MODSTOP.has(mods[0].toLowerCase()) || /^\d+(-inch)?$/.test(mods[0]))) mods.shift();
      for (let i = 0; i < mods.length; i++) if (MODSTOP.has(mods[i].toLowerCase())) { mods = mods.slice(i + 1); i = -1 }
      if (!mods.length) continue; // a bare "the oven" is too vague to be a name
      const name = mods.join(" ") + " " + m[2];
      const start = m.index + m[0].length - name.length; // trailing part of the match
      add(start, m.index + m[0].length, name, "eq");
    }
    // people / proper names: Capitalised word not in the common list; authors always count
    const reP = /\b([A-Z][a-zà-ü]{2,}(?:\s+[A-Z][a-zà-ü]{2,})?)\b/g;
    for (let m; (m = reP.exec(text));) {
      const parts = m[1].split(/\s+/); let first = parts[0];
      if (COMMON.has(first.toLowerCase()) || DAYS.includes(first.toLowerCase()) || MONTHS.includes(first.toLowerCase()) || /^(OPEN|DONE)$/.test(first)) continue;
      let name = m[1]; if (parts[1] && (COMMON.has(parts[1].toLowerCase()) || DAYS.includes(parts[1].toLowerCase()) || MONTHS.includes(parts[1].toLowerCase()))) name = first;
      add(m.index, m.index + name.length, name, "name");
    }
    return out.sort((a, b) => a.start - b.start);
  }

  // fixes: [{key,name,kind,aliases:[...],hidden}] — aliases and the entity's own name map to one canonical key
  function resolver(fixes) {
    const alias = new Map(), hidden = new Set(), names = new Map();
    (fixes || []).forEach(f => { names.set(f.key, f); if (f.hidden) hidden.add(f.key); (f.aliases || []).forEach(a => alias.set(norm(a), f.key)) });
    return { alias, hidden, names };
  }
  // all mentions with aliases applied (alias words found anywhere in the text, whole words only)
  function mentions(text, fixes, R) {
    R = R || resolver(fixes);
    const ms = scan(text);
    R.alias.forEach((key, a) => {
      if (!a) return; const re = new RegExp("(^|[^A-Za-z0-9])(" + esc(a).replace(/ /g, "\\s+") + ")(?![A-Za-z0-9])", "gi");
      for (let m; (m = re.exec(text));) { const s = m.index + m[1].length, e = s + m[2].length; if (!ms.some(x => s < x.end && e > x.start)) ms.push({ start: s, end: e, name: R.names.get(key)?.name || m[2], key, kind: R.names.get(key)?.kind || "name" }) }
    });
    // detected mention whose normalised key is itself an alias → canonical key
    ms.forEach(x => { const k = R.alias.get(norm(x.name)); if (k) { x.key = k; x.name = R.names.get(k)?.name || x.name; x.kind = R.names.get(k)?.kind || x.kind } else if (R.names.has(x.key)) { x.name = R.names.get(x.key).name } });
    return ms.filter(x => !R.hidden.has(x.key)).sort((a, b) => a.start - b.start);
  }
  // escaped HTML with <b class="ent" data-e="key">…</b> around each mention
  function html(text, fixes, R, escf) {
    escf = escf || (s => String(s).replace(/[&<>"]/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])));
    const ms = mentions(text, fixes, R).filter((x, i, a) => !i || x.start >= a[i - 1].end);
    let o = "", p = 0; ms.forEach(x => { o += escf(text.slice(p, x.start)) + '<b class="ent" data-e="' + escf(x.key) + '">' + escf(text.slice(x.start, x.end)) + "</b>"; p = x.end });
    return o + escf(text.slice(p));
  }
  // 1.4.1: episodes = sentences in the text that say it (absence words / breakdown words), each with the date written next to it.
  // We count what is WRITTEN, not entries: one entry can hold several episodes. Days are never invented: an episode without a date uses the entry's date and says so.
  function episodes(hit, key, re, fixes, R, re2) {
    const out = [], seen = new Set();
    hit.forEach(e => {
      const body = String(e.txt).replace(/^\s*(OPEN|DONE)\s*\n?/i, "");
      let subject = null;                                            // who the sentence is about: the first name in it, else the one before ("She is out…")
      body.split(/\n+/).forEach(par => {
        const lead = scan(par.slice(0, 40)).find(x => x.kind === "date");
        par.split(/(?<=[.!?])\s+/).forEach(sen => {
          const ms = mentions(sen, fixes, R), who = ms.find(m => m.kind === key.split(":")[0]);
          if (key.startsWith("name:")) { const first = ms.find(m => m.kind === "name"); if (first) subject = first.key }
          const type = re.test(sen) ? "main" : (re2 && re2.test(sen) ? "health" : null);
          if (!type) return;
          if (key.startsWith("name:") ? subject !== key : !ms.some(m => m.key === key)) return;
          const d = scan(sen.replace(/^\s*[A-Za-z]+\.?\s+\d{1,2}\s+update:\s*/i, "")).find(x => x.kind === "date") || lead;   // «December 10 update:» is the label, not the date of the event
          const label = d ? d.name : null, id = (label || e.id) + "|" + sen.slice(0, 40);
          if (seen.has(id)) return; seen.add(id);
          out.push({ type, date: label, entryDate: e.at, text: sen.trim().slice(0, 140), until: !!d && /\buntil\b/i.test(sen) });
        });
      });
    });
    return out;
  }
  // the page of one entity: entries that mention it, newest first, with the counts
  function page(key, entries, fixes) {
    const R = resolver(fixes), hits = entries.filter(e => mentions(e.txt, fixes, R).some(m => m.key === key)).sort((a, b) => b.at.localeCompare(a.at));
    const kind = key.split(":")[0], c = { total: hits.length }, ep = [];
    if (kind === "name") { const x = episodes(hits, key, ABSENT, fixes, R, HEALTH); c.absences = x.filter(y => y.type === "main").length; c.health = x.filter(y => y.type === "health").length; ep.push(...x) }
    if (kind === "eq") { c.open = hits.filter(e => status(e.txt) === "OPEN").length; const x = episodes(hits, key, BREAK, fixes, R); c.breakdowns = x.length; ep.push(...x) }
    return { hits, counts: c, kind, episodes: ep };
  }
  // suggestions while writing: alias or role word → the name it stands for
  function suggest(word, fixes) {
    const w = norm(word); if (w.length < 3) return [];
    return (fixes || []).filter(f => !f.hidden && ((f.aliases || []).some(a => norm(a).startsWith(w)) || norm(f.name).startsWith(w))).map(f => ({ key: f.key, name: f.name, label: (f.aliases && f.aliases[0] ? f.aliases[0] + " " : "") + f.name }));
  }
  G.LBEnt = { scan, mentions, html, page, suggest, resolver, norm, status };
  if (typeof module !== "undefined") module.exports = G.LBEnt;
})(typeof window !== "undefined" ? window : globalThis);
