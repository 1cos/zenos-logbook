type Row = Record<string, any>
const now = () => new Date().toISOString()
const uuid = () => crypto.randomUUID()
export const DB: Record<string, Row[]> = {
  logbook_people: [
    { id: 1, name: 'Max', active: true, pin_chosen: true, pin_hash: 'h:4826' },
    { id: 2, name: 'Monica', active: true, pin_chosen: true, pin_hash: 'h:7391' },
    { id: 3, name: 'Mike', active: true, pin_chosen: false, pin_hash: null },
  ],
  logbook_entities: [], logbook_sessions: [], logbook_login_fails: [], logbook_entries: [], logbook_comments: [], logbook_tec_log: [], logbook_tec_keys: [], logbook_tec_calls: [],
  logbook_entry_history: [], logbook_muse_keys: [], logbook_muse_log: [], logbook_muse_made: [],
  logbook_topics: [{ id: 'daily', name: 'Daily log', hint: '', has_amount: false, sort: 10, created_at: now() }, { id: 'maintenance', name: 'Maintenance', hint: '', has_amount: false, sort: 20, created_at: now() }],
}
let seq = 100
;(globalThis as any).__DB = DB
class Q {
  f: ((r: Row) => boolean)[] = []; op = 'select'; vals: Row | null = null; ret = false; isSingle = false; head = false; cnt = false; ord: [string, boolean][] = []; lim = 1e9
  constructor(public t: string) {}
  select(_c?: string, o?: any) { if (this.op !== 'select') this.ret = true; if (o?.head) this.head = true; if (o?.count) this.cnt = true; return this }
  insert(v: Row) { this.op = 'insert'; this.vals = v; return this }
  update(v: Row) { this.op = 'update'; this.vals = v; return this }
  delete() { this.op = 'delete'; return this }
  eq(k: string, v: any) { this.f.push(r => r[k] === v); return this }
  neq(k: string, v: any) { this.f.push(r => r[k] !== v); return this }
  gte(k: string, v: any) { this.f.push(r => r[k] >= v); return this }
  in(k: string, v: any[]) { this.f.push(r => v.includes(r[k])); return this }
  is(k: string, v: any) { this.f.push(r => (r[k] ?? null) === v); return this }
  not(k: string, _o: string, v: any) { this.f.push(r => (r[k] ?? null) !== v); return this }
  order(k: string, o?: any) { this.ord.push([k, o?.ascending !== false]); return this }
  limit(n: number) { this.lim = n; return this }
  maybeSingle() { this.isSingle = true; return this }
  single() { this.isSingle = true; return this }
  run() {
    const T = DB[this.t] ||= []
    if (this.op === 'insert') {
      const uq = this.t === 'logbook_entries' && this.vals!.client_key && T.some(r => r.client_key === this.vals!.client_key)
      if (uq) return { data: null, error: new Error('duplicate client_key') }
      const row = { id: (this.t === 'logbook_entries' || this.t === 'logbook_comments') ? uuid() : ++seq, at: now(), created_at: now(), edited_at: null, hidden_at: null, status: null, ...this.vals }
      T.push(row); return { data: this.ret ? { ...row } : null, error: null }
    }
    const rows = T.filter(r => this.f.every(f => f(r)))
    if (this.op === 'delete') { const keep = T.filter(r => !this.f.every(f => f(r))); T.length = 0; T.push(...keep); return { data: null, error: null } }
    if (this.op === 'update') { rows.forEach(r => Object.assign(r, this.vals)); return { data: this.ret ? rows.map(r => ({ ...r })) : null, error: null } }
    for (const [k, asc] of [...this.ord].reverse()) rows.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (asc ? 1 : -1))
    if (this.head) return { data: null, error: null, count: rows.length }
    const out = rows.slice(0, this.lim).map(r => ({ ...r }))
    return { data: this.isSingle ? (out[0] ?? null) : out, error: null, count: this.cnt ? rows.length : undefined }
  }
  then(res: any, rej?: any) { return new Promise((ok, ko) => { try { ok(this.run()) } catch (e) { ko(e) } }).then(res, rej) }
}
// .single() after insert().select()
export const createClient = () => ({
  from: (t: string) => new Q(t),
  rpc: async (fn: string, a: any) => {
    const P = DB.logbook_people
    if (fn === 'logbook_check_pin') { const p = P.find(r => r.name === a.p_name && r.active && r.pin_hash && r.pin_hash === 'h:' + a.p_pin); return { data: p ? p.id : null, error: null } }
    if (fn === 'logbook_set_pin') { const p = P.find(r => r.id === a.p_id); if (p) { p.pin_hash = 'h:' + a.p_pin; p.pin_chosen = true } return { data: null, error: null } }
    if (fn === 'logbook_delete_entry') {
      const e = DB.logbook_entries.find(r => r.id === a.p_entry); if (!e) return { data: null, error: new Error('not_found') }
      if (e.person_id !== a.p_person) return { data: null, error: new Error('not_yours') }
      if (DB.logbook_comments.some(c => c.entry_id === e.id && c.person_id !== a.p_person)) return { data: null, error: new Error('has_comments') }
      DB.logbook_comments = DB.logbook_comments.filter(c => c.entry_id !== e.id); DB.logbook_tec_log = DB.logbook_tec_log.filter(c => c.entry_id !== e.id); DB.logbook_entries = DB.logbook_entries.filter(r => r.id !== e.id)
      ;(globalThis as any).__DB = DB; return { data: e.photo_path ?? null, error: null }
    }
    return { data: null, error: new Error('rpc ' + fn) }
  },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }), upload: async () => ({ data: null, error: null }), remove: async () => ({ data: null, error: null }) }) },
})
