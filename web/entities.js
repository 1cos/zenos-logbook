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
  const ABSENT = /\b(absent|absence|out sick|called (in|out)|no[- ]?show|didn'?t (come|show)|not coming in|not coming|staying home|stayed home|out on rest|on rest|day off|sick|(?:is|was|will be) out|out (?:today|tomorrow|this week)|(?:will be|is|was) off|off \d+ days?)\b/i;
  const HEALTH = /\b(ER|emergency room|hospital|doctor|injur\w*|sprain\w*|fracture\w*|medical|urgent care|dizzy|nauseous|fever)\b|\b(?:nausea|stomach\w*|headache|migraine|flu|covid|cough\w*|pain\w*|bellyache)\b/i;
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
  // 1.4.3 (Max 12/12): the page of a name is its HISTORY: every dated event the entries tell about it (not only absences or breakdowns).
  // An event = a sentence about it; «she/it» sentences belong to the last name written before. Date = the one written in the sentence, else the paragraph's
  // («December 1 update:»), else the entry's own date (flagged). Tags (absence / health / breakdown) are only hints, never the reason a sentence is shown.
  const MON = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const PRON = /^\s*(she|he|it|they|her|his|its|their|this|that)\b/i;
  function isoOf(label, entryAt) {            // «dec 4» + the entry's date → a full date (year taken from the entry; a later month means the year before)
    const m = /^(\w{3}) (\d{1,2})$/.exec(label || ""); const at = new Date(entryAt); if (!m) return at.toISOString();
    let y = at.getFullYear(); const mo = MON.indexOf(m[1]); if (mo > at.getMonth() + 1) y--;   // 1.5: the phone's own day, like the rest of the app
    return new Date(Date.UTC(y, mo, Number(m[2]), 12)).toISOString();
  }
  function events(hit, key, fixes, R) {
    const kind = key.split(":")[0], out = [], seen = new Set();
    const SHE = /^\s*(she|he|her|his|they|their)\b/i, IT = /^\s*(it|its)\b/i;
    hit.forEach(e => {
      const body = String(e.txt).replace(/^\s*(OPEN|DONE)\s*\n?/i, "");
      let lastName = null, lastEq = null, lastSubj = null;
      body.split(/\n+/).forEach(par => {
        const lead = scan(par.slice(0, 40)).find(x => x.kind === "date");
        let cur = lead || null;                                       // an undated sentence takes the date of the one before it in the same paragraph
        par.split(/(?<=[.!?])\s+/).forEach(sen => {
          const ms = mentions(sen, fixes, R).filter(m => m.kind !== "date");
          let who = null;
          if (SHE.test(sen)) who = lastName; else if (IT.test(sen)) who = lastEq; else if (/^\s*(this|that)\b/i.test(sen)) who = lastSubj;
          else if (!ms.length) who = lastSubj;
          else { who = ms[0].key; lastSubj = ms[0].key; const n = ms.find(m => m.kind === "name"), q = ms.find(m => m.kind === "eq"); if (n) lastName = n.key; if (q) lastEq = q.key }
          const about = ms.some(m => m.key === key) || who === key;
          const clean = sen.replace(/^\s*[A-Za-z]+\.?\s+\d{1,2}\s+update:\s*/i, "");
          const own = scan(clean).find(x => x.kind === "date" && x.key !== key);
          if (own) cur = own;
          if (!about) return;
          const d = own || cur, label = d ? d.name : null, id = e.id + "|" + sen.slice(0, 50);
          if (seen.has(id)) return; seen.add(id);
          const tags = []; if (ABSENT.test(sen)) tags.push("absence"); if (HEALTH.test(sen)) tags.push("health"); if (BREAK.test(sen)) tags.push("breakdown");
          out.push({ entry: e.id, entryAt: e.at, date: label, dated: !!d, when: isoOf(label, e.at), until: !!own && /\buntil\b/i.test(sen), text: sen.trim().slice(0, 220), tags });
        });
      });
    });
    return out.sort((a, b) => b.when.localeCompare(a.when));
  }
  // the page of one entity: its entries and its history of events
  function page(key, entries, fixes) {
    const R = resolver(fixes), hits = entries.filter(e => mentions(e.txt, fixes, R).some(m => m.key === key)).sort((a, b) => b.at.localeCompare(a.at));
    const kind = key.split(":")[0], ev = events(hits, key, fixes, R);
    const c = { total: hits.length, events: ev.length, absences: ev.filter(x => x.tags.includes("absence")).length, health: ev.filter(x => x.tags.includes("health")).length, breakdowns: ev.filter(x => x.tags.includes("breakdown")).length };
    if (kind === "eq") c.open = hits.filter(e => status(e.txt) === "OPEN").length;
    return { hits, counts: c, kind, events: ev, episodes: ev };
  }
  // suggestions while writing: alias or role word → the name it stands for
  function suggest(word, fixes) {
    const w = norm(word); if (w.length < 3) return [];
    return (fixes || []).filter(f => !f.hidden && ((f.aliases || []).some(a => norm(a).startsWith(w)) || norm(f.name).startsWith(w))).map(f => ({ key: f.key, name: f.name, label: (f.aliases && f.aliases[0] ? f.aliases[0] + " " : "") + f.name }));
  }
  // 1.4.4: «Did you mean…?» — a capitalised word you just finished typing that is NOT a known name but is almost the same as one (Krister → Krystal)
  let _known = null, _knownN = -1;
  function knownNames(entries, fixes) {
    if (_known && _knownN === entries.length + ":" + (fixes || []).length) return _known;
    const R = resolver(fixes), m = new Map();
    (fixes || []).forEach(f => { if (f.kind === "name" && !f.hidden) { m.set(norm(f.name), f.name); (f.aliases || []).forEach(a => m.set(norm(a), f.name)) } });
    entries.forEach(e => mentions(e.txt, fixes, R).forEach(x => { if (x.kind === "name" && !m.has(norm(x.name))) m.set(norm(x.name), x.name) }));
    _known = m; _knownN = entries.length + ":" + (fixes || []).length; return m;
  }
  function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length] }
  function didYouMean(word, entries, fixes) {
    const w = norm(word); if (w.length < 4 || COMMON.has(w) || MONTHS.includes(w) || DAYS.includes(w)) return [];
    const known = knownNames(entries, fixes); if (known.has(w)) return [];
    const max = w.length >= 7 ? 2 : 1, out = [];
    known.forEach((name, k) => { if (k[0] === w[0] && Math.abs(k.length - w.length) <= Math.max(max, 1)) { const l = lev(k, w); if (l <= max || (w.length >= 7 && k.length >= 7 && k.slice(0, 2) === w.slice(0, 2) && l <= 3)) out.push(name) } });
    return [...new Set(out)].slice(0, 2);
  }
  // 1.5 (Max 13/12): the page of a name is a plain chronology: ONE line per event = date · type · short comment (the sentence written in the entry,
  // cut at about 80 characters, not a summary). A length of time («5 days off», «until Friday») is kept visible and highlighted.
  const DUR = /\b(\d+\s*(?:days?|gg|weeks?|wks?|hours?|hrs?)(?:\s+off)?|(?:until|through|till|back\s+(?:on|by))\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s+\d{1,2}(?:\/\d{1,2})?)?|until\s+\d{1,2}\/\d{1,2})\b/i;
  function shortLine(text) {
    let t = String(text).replace(/\s+/g, " ").trim().replace(/^(?:on\s+)?(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*[:,\-–—]\s*/, "");
    if (t.length > 80) {
      const d = DUR.exec(t), cut = t.slice(0, 80), sp = cut.lastIndexOf(" ");
      let head = sp > 50 ? cut.slice(0, sp) : cut;
      t = head + "…" + (d && d.index + d[0].length > head.length ? " " + d[0] : "");
    }
    return t;
  }
  const TYPE = [["absence", "Absent"], ["health", "Health"], ["breakdown", "Breakdown"]];
  function chrono(key, entries, fixes) {
    const pg = page(key, entries, fixes), p2 = n => String(n).padStart(2, "0");
    const rows = pg.events.map(x => {
      const dt = new Date(x.when), dated = x.dated;
      const ds = dated ? p2(dt.getUTCMonth() + 1) + "/" + p2(dt.getUTCDate()) : p2(new Date(x.entryAt).getMonth() + 1) + "/" + p2(new Date(x.entryAt).getDate());
      const type = (TYPE.find(t => x.tags.includes(t[0])) || [0, "Note"])[1];
      const text = shortLine(x.text), m = DUR.exec(text);
      return { entry: x.entry, date: ds, dated, until: x.until, type, rank: TYPE.findIndex(t => t[1] === type), text: x.text, dur: m ? m[0] : null, when: x.when };
    });
    // one line per event: sentences of the same entry that carry the same date are ONE event («ankle sprain» + «she will be off 5 days»)
    const out = [];
    rows.forEach(r => { const o = out.find(q => q.entry === r.entry && q.date === r.date && q.dated === r.dated);
      if (o) { o.text += " " + r.text; if (o.rank < 0 || (r.rank >= 0 && r.rank < o.rank)) { o.rank = r.rank; o.type = r.type } o.until = o.until || r.until } else out.push({ ...r }) });
    return out.map(o => { const text = shortLine(o.text), m = DUR.exec(text); return { entry: o.entry, date: o.date, dated: o.dated, until: o.until, type: o.type, text, dur: m ? m[0] : null, when: o.when } });
  }
  G.LBEnt = { chrono, shortLine, didYouMean, scan, mentions, html, page, suggest, resolver, norm, status };
  if (typeof module !== "undefined") module.exports = G.LBEnt;
})(typeof window !== "undefined" ? window : globalThis);
