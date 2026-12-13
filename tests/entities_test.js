const E = require("../web/entities.js"); let p = 0, f = 0; const ok = (c, m) => { c ? p++ : f++; console.log((c ? "PASS " : "FAIL ") + m) }
const keys = t => E.mentions(t, []).map(x => x.key)
let t = "OPEN\nDec 4, 2026: the Axis oven in the pastry station stopped working. Still to be repaired."
ok(keys(t).includes("eq:axis oven") && keys(t).includes("date:dec 4"), "Axis oven + Dec 4")
ok(!keys(t).some(k => /pastry|^name:(open|still)/.test(k)), "OPEN/Still non sono nomi")
t = "DONE\nDecember 3: Greg serviced the Turbo Air M3 meat freezer."
ok(keys(t).includes("name:greg") && keys(t).includes("date:dec 3") && keys(t).some(k => k.startsWith("eq:") && /freezer/.test(k)), "Greg + data + freezer")
t = "Krystal (Genova) called out sick on Monday, November 30. She checked in with Tela."
ok(keys(t).includes("name:krystal") && keys(t).includes("name:genova") && keys(t).includes("name:tela") && keys(t).includes("date:nov 30") && !keys(t).includes("name:monday"), "Krystal, Genova, Tela, Nov 30, non Monday")
ok(keys("On 11/18/2026 at 11 the Rational oven shut off.").includes("date:nov 18") && keys("13/11/2026: air").includes("date:nov 13"), "date numeriche 11/18 e 13/11")
ok(keys("the oven is hot").length === 0, "«the oven» da solo = niente")
// alias: Krystal = Genova, Greg = refrigeration guy
const fixes = [{ key: "name:krystal", name: "Krystal", kind: "name", aliases: ["Genova"], hidden: false }, { key: "name:greg", name: "Greg", kind: "name", aliases: ["refrigeration guy"], hidden: false }]
const ks = x => E.mentions(x, fixes).map(m => m.key)
ok(ks("Krystal (Genova) was out").filter(k => k === "name:krystal").length === 2 && !ks("Krystal (Genova) was out").includes("name:genova"), "Genova = Krystal, una sola pagina")
ok(ks("called the refrigeration guy today").includes("name:greg"), "ruolo → Greg")
ok(E.suggest("refrig", fixes)[0].label === "refrigeration guy Greg", "suggerimento «refrigeration guy Greg»")
// nascosto
ok(!E.mentions("Sassy resigned", [{ key: "name:sassy", name: "Sassy", kind: "name", hidden: true }]).length, "nome nascosto sparisce")
// html: il testo non cambia, solo grassetto; sicurezza
const h = E.html("Greg <b>fixed</b> the pasta freezer Dec 2", fixes)
ok(h.includes('<b class="ent" data-e="name:greg">Greg</b>') && h.includes("&lt;b&gt;fixed&lt;/b&gt;") && h.replace(/<\/?b[^>]*>/g, "").replace(/&lt;|&gt;/g, "").includes("fixed"), "grassetto sicuro (HTML dei dati escapato)")
// pagina
const es = [{ txt: "OPEN\nKrystal called out sick Monday", at: "2026-11-30T10:00:00Z" }, { txt: "DONE\nKrystal back. Genova checked in.", at: "2026-12-01T10:00:00Z" }, { txt: "Greg fixed it", at: "2026-12-02T10:00:00Z" }]
const pg = E.page("name:krystal", es, fixes); ok(pg.hits.length === 2 && pg.counts.absences === 1 && pg.hits[0].at > pg.hits[1].at, "pagina Krystal: 2 voci, 1 assenza, per data")
const pe = E.page("eq:axis oven", [{ txt: "OPEN\nthe Axis oven stopped working", at: "2026-12-04T10:00:00Z" }], []); ok(pe.counts.open === 1 && pe.counts.breakdowns === 1, "forno: 1 aperta, 1 guasto")
// ---- 1.4.3: storico di tutto ----
const K = "OPEN\nKrystal (Genova) called out sick on Monday, November 30. She felt dizzy and nauseous; she checked in with Tela, who said the shift was covered. Krystal is resting and plans to be back at work on Tuesday, December 1.\nDecember 1 update: Krystal is not coming in again today. Tela reported this morning that she is going to the ER. Coverage for today is still to be arranged.\nDecember 10 update: Krystal sprained her foot at work on Friday, December 4. ER visit on Monday, December 7: no fracture. She is out on rest until Friday, December 11; return to be confirmed."
const pk = E.page("name:krystal", [{ id: "k", txt: K, at: "2026-12-10T20:00:00Z" }], fixes)
pk.events.forEach(x => console.log(" ", x.date, "|", x.tags.join(","), "|", x.text.slice(0, 60)))
const has = (d, w) => pk.events.some(x => x.date === d && x.text.includes(w))
ok(has("nov 30", "called out sick") && has("nov 30", "dizzy") && has("dec 1", "not coming in") && has("dec 4", "sprained") && has("dec 7", "ER visit") && has("dec 11", "out on rest"), "storico Krystal: 30/11 (assenza+sintomi), 1/12, 4/12 distorsione, 7/12 ER, fino 11/12")
ok(pk.events[0].date === "dec 11" && pk.events.at(-1).date === "nov 30", "ordine: dal più recente")
ok(!pk.events.some(x => /Tela reported/.test(x.text)) , "frase su Tela non attribuita a Krystal (nota: limite)")
const ax = E.page("eq:axis oven", [{ id: "a", txt: "OPEN\nDec 4, 2026: the Axis oven in the pastry station stopped working and will not turn on anymore. Still to be repaired.", at: "2026-12-05T10:00:00Z" }, { id: "b", txt: "Greg looked at the Axis oven on Dec 8. It needs a new element.", at: "2026-12-08T10:00:00Z" }], fixes)
ok(ax.events.length >= 3 && ax.events[0].date === "dec 8" && ax.events.some(x => x.date === "dec 4" && x.tags.includes("breakdown")) && ax.events.some(x => /new element/.test(x.text) && x.date === "dec 8"), "storico forno Axis: 4/12 guasto, 8/12 Greg + «it needs a new element»")
const ents = [{ id: "z", txt: "Krystal called out sick. Tela covered. Greg fixed it.", at: "2026-12-01T00:00:00Z" }]
ok(E.didYouMean("Krister", ents, fixes).includes("Krystal"), "Krister → «Did you mean Krystal?»")
ok(E.didYouMean("Krystal", ents, fixes).length === 0, "nome giusto: nessun suggerimento")
ok(E.didYouMean("Monday", ents, fixes).length === 0 && E.didYouMean("Chef", ents, fixes).length === 0, "giorni e parole comuni: nessun suggerimento")
ok(E.didYouMean("Marco", ents, fixes).length === 0, "nome nuovo e lontano da tutti: nessun suggerimento (entra come nome nuovo)")
ok(E.didYouMean("Telaa", ents, fixes).includes("Tela"), "Telaa → Tela")
// 1.5: the chronology of a name — one line per event (date · type · short comment), duration kept and found
{ const L = E, hist = [
  { id: '1', at: '2026-12-10T15:00:00Z', txt: 'Krystal reported an ankle sprain at work on Dec 4. She will be off 5 days.', topic: 'staff' },
  { id: '2', at: '2026-12-08T15:00:00Z', txt: 'Krystal called in sick on Dec 8: stomach ache.', topic: 'staff' },
  { id: '3', at: '2026-12-03T15:00:00Z', txt: 'Krystal is out today with nausea.', topic: 'staff' }]
  const rows = (L.chrono || E.chrono)('name:krystal', hist, [])
  ok(rows.length === 3, 'chrono: 3 events, one line each')
  ok(rows[1].date === '12/04' && rows[1].dur === '5 days', 'chrono: sprain + «5 days» in ONE line, date 12/04')
  ok(rows.every(r => r.type === 'Absent'), 'chrono: type shown')
  const long = (L.shortLine || E.shortLine)('A very long sentence about the walk-in cooler that kept tripping the breaker all through the night and the morning, so the technician will be off until Friday.')
  ok(long.length < 120 && /until Friday/.test(long), 'shortLine: cut at ~80 but the duration stays')
}

console.log(p + " ok, " + f + " falliti"); process.exit(f ? 1 : 0)
