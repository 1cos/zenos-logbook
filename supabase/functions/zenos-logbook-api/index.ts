// zenos-logbook-api — the only door of Zeno's Logbook (B-60). The app ships no Supabase key.
// Login = name + 4-digit PIN (bcrypt in the database). Every other call carries the session token.
// Writes only to the logbook_* tables and the private bucket logbook-photos. Nothing else in Brigade is read or written.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const BUILD = 'logbook-2.0'
const ORIGINS = ['https://1cos.github.io', 'http://localhost:8793', 'http://127.0.0.1:8793']
const svc = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } })
const BUCKET = 'logbook-photos'

class HttpError extends Error { constructor(public status: number, public code: string) { super(code) } }
const must = <T>(r: { data: T | null; error: unknown }) => { if (r.error) throw r.error; return r.data as T }
const cors = (o: string) => ({
  'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin', 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
})
async function sha256hex(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('')
}
const clean = (s: unknown, max: number) => typeof s === 'string' ? s.trim().slice(0, max) : ''

async function auth(req: Request) {
  const h = req.headers.get('authorization') || ''
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!/^[0-9a-f]{64}$/.test(tok)) throw new HttpError(401, 'unauthorized')
  const s = must(await svc.from('logbook_sessions').select('id,person_id,expires_at,revoked_at').eq('token_hash', await sha256hex(tok)).maybeSingle()) as any
  if (!s || s.revoked_at || new Date(s.expires_at) <= new Date()) throw new HttpError(401, 'session_expired')
  const p = must(await svc.from('logbook_people').select('id,name,active,pin_chosen').eq('id', s.person_id).maybeSingle()) as any
  if (!p || !p.active) throw new HttpError(401, 'unauthorized')
  return { id: p.id as number, name: p.name as string, session: s.id as string, pinChosen: !!p.pin_chosen }
}

async function login(req: Request, b: any) {
  const name = clean(b?.name, 40), pin = b?.pin
  const fail = async (personId: number | null) => {
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    await svc.from('logbook_login_fails').insert({ person_id: personId, ip_hash: (await sha256hex('lb:' + ip)).slice(0, 32) })
    await new Promise(r => setTimeout(r, 400))
    return { ok: false }
  }
  const p = must(await svc.from('logbook_people').select('id').eq('name', name).eq('active', true).maybeSingle()) as any
  if (!p) return fail(null)
  // 5 wrong PINs in 15 minutes lock that name for 15 minutes
  // 2.0: the lock counts the failures from THIS connection (5 in 15 min) or, from anywhere, 20 in 15 min: a stranger cannot lock a colleague out with a few tries
  const since = new Date(Date.now() - 15 * 60_000).toISOString()
  const ipH = (await sha256hex('lb:' + (req.headers.get('x-forwarded-for') || '').split(',')[0].trim())).slice(0, 32)
  const [mine, all] = await Promise.all([
    svc.from('logbook_login_fails').select('id', { count: 'exact', head: true }).eq('person_id', p.id).eq('ip_hash', ipH).gte('at', since),
    svc.from('logbook_login_fails').select('id', { count: 'exact', head: true }).eq('person_id', p.id).gte('at', since),
  ])
  if ((mine.count ?? 0) >= 5 || (all.count ?? 0) >= 20) return { ok: false, locked: true }
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return fail(p.id)
  const id = must(await svc.rpc('logbook_check_pin', { p_name: name, p_pin: pin })) as number | null
  if (!id) return fail(p.id)
  const tok = await newSession(id)
  const pc = must(await svc.from('logbook_people').select('pin_chosen').eq('id', id).maybeSingle()) as any
  return { ok: true, token: tok, name, choosePin: !pc?.pin_chosen }
}
async function newSession(personId: number) {
  const tok = Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x => x.toString(16).padStart(2, '0')).join('')
  must(await svc.from('logbook_sessions').insert({ person_id: personId, token_hash: await sha256hex(tok), expires_at: new Date(Date.now() + 180 * 86400_000).toISOString() }))
  return tok
}

// 1.2 (Max 24/10: "entrino scegliendo il loro PIN già da subito"): a person who has never chosen a PIN
// creates it at first sign-in, no initial PIN. Once chosen, the name is taken: from then on only name + PIN.
async function claimPin(b: any) {
  const name = clean(b?.name, 40), pin = b?.pin
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) throw new HttpError(400, 'pin_format')
  if (weakPin(pin)) throw new HttpError(400, 'pin_weak')
  // take the name in one step: only one request can flip pin_chosen from false to true
  const got = must(await svc.from('logbook_people').update({ pin_chosen: true }).eq('name', name).eq('active', true).eq('pin_chosen', false).select('id')) as any[]
  if (!got.length) throw new HttpError(409, 'pin_already_chosen')
  const id = got[0].id as number
  const r = await svc.rpc('logbook_set_pin', { p_id: id, p_pin: pin })
  if (r.error) { await svc.from('logbook_people').update({ pin_chosen: false }).eq('id', id); throw r.error }
  return { ok: true, token: await newSession(id), name }
}

// 1.3: the reads run side by side (they used to run one after the other)
// 1.9: also the corrections of names (logbook_entities: other ways of calling a name, hidden names)
const STATE_MAX = 1500   // 2.0: if there are more, the answer says so (truncated) and the app tells people
async function state(meId: number) {
  let total = 0
  const [topics, people, entries, fixes] = await Promise.all([
    svc.from('logbook_topics').select('id,name,hint,has_amount,sort,created_at').order('sort').order('created_at').then(must),
    svc.from('logbook_people').select('id,name').then(must),
    svc.from('logbook_entries').select('id,topic_id,person_id,body,amount,photo_path,created_at,edited_at,status,closed_at,closed_by', { count: 'exact' }).is('hidden_at', null).order('created_at', { ascending: false }).limit(STATE_MAX).then(r => { if (r.error) throw r.error; total = r.count ?? (r.data?.length ?? 0); return r.data }),
    svc.from('logbook_entities').select('key,name,kind,aliases,hidden').then(must),
  ]) as any[][]
  const pn = Object.fromEntries(people.map(p => [p.id, p.name]))
  const ids = entries.map(e => e.id)
  const extra: any[] = ids.length ? await svc.from('logbook_entry_photos').select('entry_id,path').in('entry_id', ids).order('id').then(must) : []
  const paths = [...entries.filter(e => e.photo_path).map(e => e.photo_path), ...extra.map(x => x.path)]
  const [comments, signed] = await Promise.all([
    ids.length ? svc.from('logbook_comments').select('id,entry_id,person_id,body,created_at').in('entry_id', ids).order('created_at').then(must) : [],
    paths.length ? svc.storage.from(BUCKET).createSignedUrls(paths, 6 * 3600).then(must) : [],
  ]) as any[][]
  const urls: Record<string, string> = {}
  signed.forEach(x => { if (x.signedUrl) urls[x.path] = x.signedUrl })
  return {
    fixes, total, truncated: total > entries.length,
    topics: topics.map(t => ({ id: t.id, name: t.name, hint: t.hint || '', amount: t.has_amount })),
    entries: entries.map(e => ({
      id: e.id, topic: e.topic_id, who: pn[e.person_id] || '?', mine: e.person_id === meId, txt: e.body, amount: e.amount === null ? null : Number(e.amount), at: e.created_at,
      edited: e.edited_at || null, photo: e.photo_path ? urls[e.photo_path] || null : null,
      photos: [e.photo_path, ...extra.filter(x => x.entry_id === e.id).map(x => x.path)].filter(Boolean).map((p: string) => urls[p]).filter(Boolean),
      status: e.status || null, closedAt: e.closed_at || null, closedBy: e.closed_by ? pn[e.closed_by] || null : null,
      comments: comments.filter(c => c.entry_id === e.id).map(c => ({ id: c.id, who: pn[c.person_id] || '?', txt: c.body, at: c.created_at })),
    })),
  }
}

// 2.0: the status of an entry: from its first line («OPEN» / «DONE») when it is written that way, else none until someone sets it
const firstLineStatus = (t: string) => { const m = /^\s*(OPEN|DONE)\b/i.exec(t || ''); return m ? m[1].toLowerCase() : null }
async function addEntry(u: { id: number }, b: any) {
  const topic = clean(b?.topic, 40), body = clean(b?.text, 4000)
  if (!body) throw new HttpError(400, 'empty')
  // 2.0: the same composer sends the same key: pressing Save twice (or a retry on a weak signal) never writes two entries
  const client_key = /^[\w-]{8,64}$/.test(String(b?.key || '')) ? String(b.key) : null
  if (client_key) {
    const dup = must(await svc.from('logbook_entries').select('id,person_id').eq('client_key', client_key).maybeSingle()) as any
    if (dup && dup.person_id === u.id) return { ok: true, id: dup.id as string, already: true }
  }
  const t = must(await svc.from('logbook_topics').select('id,has_amount').eq('id', topic).maybeSingle()) as any
  if (!t) throw new HttpError(400, 'topic')
  let amount: number | null = null
  if (t.has_amount && b?.amount !== null && b?.amount !== undefined && b?.amount !== '') {
    amount = Math.round(Number(b.amount) * 100) / 100
    if (!isFinite(amount) || amount < 0 || amount > 99999999) throw new HttpError(400, 'amount')
  }
  let photo_path: string | null = null
  if (typeof b?.photo === 'string' && b.photo.startsWith('data:image/jpeg;base64,')) {
    const bin = Uint8Array.from(atob(b.photo.slice(23)), c => c.charCodeAt(0))
    if (bin.length > 3_000_000) throw new HttpError(400, 'photo_too_big')
    photo_path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.jpg`
    const up = await svc.storage.from(BUCKET).upload(photo_path, bin, { contentType: 'image/jpeg' })
    if (up.error) throw up.error
  }
  const status = b?.status === 'open' || b?.status === 'done' ? b.status : firstLineStatus(body)
  const ins = must(await svc.from('logbook_entries').insert({ topic_id: topic, person_id: u.id, body, amount, photo_path, status, client_key }).select('id').single()) as any
  return { ok: true, id: ins.id as string }
}
const MAX_PHOTOS = 10
function jpegBytes(data: unknown): Uint8Array {
  const m = typeof data === 'string' ? /^data:image\/jpeg;base64,([A-Za-z0-9+\/=\s]+)$/.exec(data) : null
  if (!m) throw new HttpError(400, 'photo')
  let bin: Uint8Array
  try { bin = Uint8Array.from(atob(m[1].replace(/\s/g, '')), c => c.charCodeAt(0)) } catch { throw new HttpError(400, 'photo') }
  if (bin.length > 3_000_000) throw new HttpError(400, 'photo_too_big')
  if (!(bin[0] === 0xff && bin[1] === 0xd8)) throw new HttpError(400, 'photo')
  return bin
}
/** Aggiunge UNA foto a una voce: la prima va in photo_path, le altre nella tabella delle foto. Mai sostituisce né toglie niente. Massimo 10 per voce. */
async function addPhotoTo(entryId: string, bin: Uint8Array, by: number | null) {
  const cur = must(await svc.from('logbook_entries').select('photo_path').eq('id', entryId).maybeSingle()) as any
  const n = must(await svc.from('logbook_entry_photos').select('id').eq('entry_id', entryId)) as any[]
  if ((cur?.photo_path ? 1 : 0) + n.length >= MAX_PHOTOS) throw new HttpError(409, 'too_many_photos')
  const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.jpg`
  const up = await svc.storage.from(BUCKET).upload(path, bin, { contentType: 'image/jpeg' })
  if (up.error) throw up.error
  if (!cur?.photo_path) {
    const { data, error } = await svc.from('logbook_entries').update({ photo_path: path }).eq('id', entryId).is('photo_path', null).select('id')
    if (!error && data?.length) return path
    // qualcuno ha messo la prima foto nello stesso istante: questa diventa un'altra foto
  }
  const ins = await svc.from('logbook_entry_photos').insert({ entry_id: entryId, path, by_person: by })
  if (ins.error) { await svc.storage.from(BUCKET).remove([path]); throw ins.error }
  return path
}
// foto in più (l'app le manda una alla volta dopo il salvataggio, così le richieste restano piccole)
async function addPhoto(u: { id: number }, b: any) {
  const e = await ownEntry(u, b)
  await addPhotoTo(e.id, jpegBytes(b?.photo), u.id)
  return { ok: true }
}
async function addComment(u: { id: number }, b: any) {
  const body = clean(b?.text, 2000), entry = clean(b?.entry, 40)
  if (!body) throw new HttpError(400, 'empty')
  if (!/^[0-9a-f-]{36}$/.test(entry)) throw new HttpError(400, 'entry')
  must(await svc.from('logbook_comments').insert({ entry_id: entry, person_id: u.id, body }))
  return { ok: true }
}
// 1.3 (Max 24/10): the author can change or delete their own entry. Changed entries show "edited".
async function ownEntry(u: { id: number }, b: any) {
  const id = clean(b?.entry, 40)
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'entry')
  const e = must(await svc.from('logbook_entries').select('id,person_id,topic_id,photo_path').eq('id', id).maybeSingle()) as any
  if (!e) throw new HttpError(404, 'not_found')
  if (e.person_id !== u.id) throw new HttpError(403, 'not_yours')
  return e
}
async function editEntry(u: { id: number }, b: any) {
  const e = await ownEntry(u, b)
  const body = clean(b?.text, 4000)
  if (!body) throw new HttpError(400, 'empty')
  const t = must(await svc.from('logbook_topics').select('has_amount').eq('id', e.topic_id).maybeSingle()) as any
  let amount: number | null = null
  if (t?.has_amount && b?.amount !== null && b?.amount !== undefined && b?.amount !== '') {
    amount = Math.round(Number(b.amount) * 100) / 100
    if (!isFinite(amount) || amount < 0 || amount > 99999999) throw new HttpError(400, 'amount')
  }
  // 2.0: the earlier text is saved for EVERY edit (not only Muse's); no saved copy = no edit
  const cur = must(await svc.from('logbook_entries').select('body,amount,edited_at').eq('id', e.id).maybeSingle()) as any
  if (cur.body !== body || cur.amount !== amount) must(await svc.from('logbook_entry_history').insert({ entry_id: e.id, body_before: cur.body, amount_before: cur.amount, edited_at_before: cur.edited_at, by_person: u.id, key_id: (u as any).keyId ?? null }))
  const upd: Record<string, unknown> = { body, amount, edited_at: new Date().toISOString() }
  const fl = firstLineStatus(body); if (fl) { upd.status = fl; if (fl === 'open') { upd.closed_at = null; upd.closed_by = null } }
  must(await svc.from('logbook_entries').update(upd).eq('id', e.id).eq('person_id', u.id))
  return { ok: true }
}
async function deleteEntry(u: { id: number }, b: any) {
  const e = await ownEntry(u, b)
  // 2.0: ONE step in the database (comments + T.E.C. register + entry, all or nothing). Other people's comments: the entry can be edited, not deleted.
  const extraPaths = (must(await svc.from('logbook_entry_photos').select('path').eq('entry_id', e.id)) as any[]).map(x => x.path)
  const r = await svc.rpc('logbook_delete_entry', { p_entry: e.id, p_person: u.id })
  if (r.error) {
    if (/has_comments/.test(r.error.message)) throw new HttpError(409, 'has_comments')
    if (/not_yours/.test(r.error.message)) throw new HttpError(403, 'not_yours')
    if (/not_found/.test(r.error.message)) throw new HttpError(404, 'not_found')
    throw r.error
  }
  if (r.data || extraPaths.length) await svc.storage.from(BUCKET).remove([...(r.data ? [r.data as string] : []), ...extraPaths])
  return { ok: true }
}
// 2.0 (Max 13/12): ANYONE signed in can open or close an entry. The column is the truth; the first line («OPEN»/«DONE») of an entry written that way is kept in step,
// so everything that reads the text (T.E.C., Muse) says the same. The earlier text is saved first. «edited» is not set: nobody rewrote the entry.
async function setStatus(u: { id: number }, b: any) {
  const id = clean(b?.entry, 40), st = b?.status
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'entry')
  if (st !== 'open' && st !== 'done') throw new HttpError(400, 'status')
  const e = must(await svc.from('logbook_entries').select('id,body,amount,edited_at,status,hidden_at').eq('id', id).maybeSingle()) as any
  if (!e || e.hidden_at) throw new HttpError(404, 'not_found')
  if (e.status === st) return { ok: true, already: true }
  const upd: Record<string, unknown> = st === 'done' ? { status: 'done', closed_at: new Date().toISOString(), closed_by: u.id } : { status: 'open', closed_at: null, closed_by: null }
  const m = /^(\s*)(OPEN|DONE)\b/i.exec(e.body)
  if (m && m[2].toLowerCase() !== st) {
    must(await svc.from('logbook_entry_history').insert({ entry_id: e.id, body_before: e.body, amount_before: e.amount, edited_at_before: e.edited_at, by_person: u.id }))
    upd.body = e.body.replace(/^(\s*)(OPEN|DONE)\b/i, (_x: string, sp: string, w: string) => sp + (w === w.toUpperCase() ? st.toUpperCase() : w[0] === w[0].toUpperCase() ? st[0].toUpperCase() + st.slice(1) : st))
  }
  must(await svc.from('logbook_entries').update(upd).eq('id', e.id))
  return { ok: true, already: false }
}

// a PIN anyone could guess is refused: same digit 4 times, straight runs up or down
function weakPin(p: string) {
  if (/^(\d)\1{3}$/.test(p)) return true
  const d = p.split('').map(Number)
  const step = d[1] - d[0]
  return (step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1] === step)
}
async function setPin(u: { id: number; name: string; session?: string }, b: any) {
  const cur = b?.current, neu = b?.pin
  if (typeof neu !== 'string' || !/^\d{4}$/.test(neu)) throw new HttpError(400, 'pin_format')
  if (weakPin(neu)) throw new HttpError(400, 'pin_weak')
  if (typeof cur !== 'string' || !/^\d{4}$/.test(cur)) throw new HttpError(400, 'pin_current')
  // wrong current PINs count toward the same 5-in-15-minutes lock as sign-in
  const since = new Date(Date.now() - 15 * 60_000).toISOString()
  const { count } = await svc.from('logbook_login_fails').select('id', { count: 'exact', head: true }).eq('person_id', u.id).gte('at', since)
  if ((count ?? 0) >= 5) throw new HttpError(429, 'locked')
  const id = must(await svc.rpc('logbook_check_pin', { p_name: u.name, p_pin: cur })) as number | null
  if (id !== u.id) { await svc.from('logbook_login_fails').insert({ person_id: u.id, ip_hash: 'set_pin' }); throw new HttpError(400, 'pin_current') }
  if (cur === neu) throw new HttpError(400, 'pin_same')
  must(await svc.rpc('logbook_set_pin', { p_id: u.id, p_pin: neu }))
  // 2.0: a new PIN closes every OTHER open session of this person (a lost phone stops working); this one stays
  await svc.from('logbook_sessions').update({ revoked_at: new Date().toISOString() }).eq('person_id', u.id).neq('id', (u as any).session).is('revoked_at', null)
  return { ok: true }
}
async function addTopic(u: { id: number }, b: any) {
  const name = clean(b?.name, 40)
  if (!name) throw new HttpError(400, 'empty')
  const id = 't' + crypto.randomUUID().slice(0, 8)
  must(await svc.from('logbook_topics').insert({ id, name, created_by: u.id, sort: 1000 }))
  return { ok: true, id }
}

// 1.9 (Max 12/12): anyone signed in may correct a name found in the entries (other ways of calling it, rename, hide). Nothing is deleted; changes are signed.
async function entitySave(u: { id: number }, b: any) {
  const key = clean(b?.key, 80)
  if (!/^(name|eq|date):[a-z0-9/ -]{1,60}$/.test(key)) throw new HttpError(400, 'key')
  const kind = key.split(':')[0]
  const name = clean(b?.name, 60)
  const old = must(await svc.from('logbook_entities').select('key,name,aliases,hidden').eq('key', key).maybeSingle()) as any
  // 2.0: «addAliases» ADDS to what is saved now (two people adding at the same time do not overwrite each other); «aliases» still replaces the whole list
  const clAl = (x: unknown) => Array.isArray(x) ? x.map((a: unknown) => clean(a, 60)).filter((a: string) => a.length >= 3) : []
  const aliases = Array.isArray(b?.addAliases) ? [...new Set([...(old?.aliases ?? []), ...clAl(b.addAliases)])].slice(0, 20) : Array.isArray(b?.aliases) ? [...new Set(clAl(b.aliases))].slice(0, 20) : null
  const row: Record<string, unknown> = { key, kind, updated_by: u.id, updated_at: new Date().toISOString(),
    name: name || old?.name || clean(b?.fallbackName, 60) || key.split(':')[1],
    aliases: aliases ?? old?.aliases ?? [], hidden: typeof b?.hidden === 'boolean' ? b.hidden : (old?.hidden ?? false) }
  if (old) must(await svc.from('logbook_entities').update(row).eq('key', key))
  else must(await svc.from('logbook_entities').insert(row))
  return { ok: true }
}

// 1.4: T.E.C.'s own door. A key linked to one person. 1.5: it can add an entry, find recent notes (read only), add a comment under a
// note and edit the notes of its own person. Never delete, never a PIN, never a new topic. The same situation is never written twice.
async function tecKey(req: Request) {
  const h = req.headers.get('authorization') || ''
  const key = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!/^[0-9a-f]{64}$/.test(key)) throw new HttpError(401, 'unauthorized')
  const k = must(await svc.from('logbook_tec_keys').select('id,person_id,active,expires_at').eq('key_hash', await sha256hex(key)).maybeSingle()) as any
  if (!k || !k.active || (k.expires_at && new Date(k.expires_at) <= new Date())) throw new HttpError(401, 'unauthorized')
  const p = must(await svc.from('logbook_people').select('id,active').eq('id', k.person_id).maybeSingle()) as any
  if (!p || !p.active) throw new HttpError(401, 'unauthorized')
  // 2.0: T.E.C. is counted like Muse: at most 60 calls a minute per key
  const since = new Date(Date.now() - 60_000).toISOString()
  const { count } = await svc.from('logbook_tec_calls').select('id', { count: 'exact', head: true }).eq('key_id', k.id).gte('at', since)
  if ((count ?? 0) >= 60) throw new HttpError(429, 'rate_limit')
  await svc.from('logbook_tec_calls').insert({ key_id: k.id, op: 'call' })
  return { keyId: k.id as number, id: p.id as number }
}
function tecSituation(b: any) {
  const sit = clean(b?.situation, 80)
  if (!/^[\w.:-]{3,80}$/.test(sit)) throw new HttpError(400, 'situation')
  return sit
}
async function tecAddEntry(req: Request, b: any) {
  const u = await tecKey(req)
  const sit = tecSituation(b)
  const done = must(await svc.from('logbook_tec_log').select('entry_id').eq('situation', sit).maybeSingle()) as any
  if (done) return { ok: true, already: true }
  const made = await addEntry({ id: u.id }, b)   // 2.0: uses the id that comes back, not «the last entry of this person»
  must(await svc.from('logbook_tec_log').insert({ situation: sit, entry_id: made.id, key_id: u.keyId }))
  return { ok: true, already: false }
}
// 1.5: recent notes, newest first, text only (no photos), at most 15; q = a word to look for
async function tecFind(req: Request, b: any, authFn: (r: Request) => Promise<{ keyId: number; id: number }> = tecKey) {
  const u = await authFn(req)
  const q = clean(b?.q, 60).toLowerCase()
  const [topics, people, entries] = await Promise.all([
    svc.from('logbook_topics').select('id,name').then(must),
    svc.from('logbook_people').select('id,name').then(must),
    (b?.hidden === true ? svc.from('logbook_entries').select('id,topic_id,person_id,body,amount,created_at,edited_at,hidden_at,status').not('hidden_at', 'is', null) : svc.from('logbook_entries').select('id,topic_id,person_id,body,amount,created_at,edited_at,hidden_at,status').is('hidden_at', null)).order('created_at', { ascending: false }).limit(200).then(must),
  ]) as any[][]
  const tn = Object.fromEntries(topics.map(t => [t.id, t.name])), pn = Object.fromEntries(people.map(p => [p.id, p.name]))
  const hit = entries.filter(e => !q || String(e.body).toLowerCase().includes(q)).slice(0, 15)
  const ids = hit.map(e => e.id)
  const comments = ids.length ? (await svc.from('logbook_comments').select('entry_id,body,created_at').in('entry_id', ids).order('created_at').then(must)) as any[] : []
  return { ok: true, notes: hit.map(e => ({
    id: e.id, topic: tn[e.topic_id] || e.topic_id, who: pn[e.person_id] || '?', mine: e.person_id === u.id, at: e.created_at, edited: e.edited_at || null,
    txt: String(e.body).slice(0, 400), amount: e.amount === null ? null : Number(e.amount), hidden: e.hidden_at || null, status: e.status || null,
    comments: comments.filter(c => c.entry_id === e.id).map(c => String(c.body).slice(0, 200)),
  })) }
}
async function tecAddComment(req: Request, b: any) {
  const u = await tecKey(req)
  const sit = tecSituation(b)
  const entry = clean(b?.entry, 40), body = clean(b?.text, 2000)
  if (!/^[0-9a-f-]{36}$/.test(entry)) throw new HttpError(400, 'entry')
  if (!body) throw new HttpError(400, 'empty')
  const done = must(await svc.from('logbook_tec_log').select('entry_id').eq('situation', sit).maybeSingle()) as any
  if (done) return { ok: true, already: true }
  const e = must(await svc.from('logbook_entries').select('id').eq('id', entry).maybeSingle()) as any
  if (!e) throw new HttpError(404, 'not_found')
  must(await svc.from('logbook_comments').insert({ entry_id: entry, person_id: u.id, body }))
  must(await svc.from('logbook_tec_log').insert({ situation: sit, entry_id: entry, key_id: u.keyId, kind: 'comment' }))
  return { ok: true, already: false }
}
// only the notes of the key's own person (the same rule as in the app: you edit your own)
async function tecEditEntry(req: Request, b: any) {
  const u = await tecKey(req)
  return await editEntry({ id: u.id, keyId: u.keyId } as any, b)
}

// 1.6 (Max 13/11): T.E.C. can HIDE (never delete) a note it wrote itself, put it back, or move it to ANOTHER EXISTING section. Only notes of the key's own
// person that have T.E.C.'s register row; nothing is deleted, no PIN, no new section; hidden notes stay in the database and can be restored.
async function tecOwnNote(req: Request, b: any) {
  const u = await tecKey(req)
  const id = clean(b?.entry, 40)
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'entry')
  const e = must(await svc.from('logbook_entries').select('id,person_id,topic_id,amount,hidden_at,hidden_by').eq('id', id).maybeSingle()) as any
  if (!e) throw new HttpError(404, 'not_found')
  if (e.person_id !== u.id) throw new HttpError(403, 'not_yours')
  const reg = must(await svc.from('logbook_tec_log').select('entry_id,kind').eq('entry_id', id)) as any[]
  if (!reg.some(r => !r.kind || r.kind === 'entry')) throw new HttpError(403, 'not_written_by_tec')
  return e
}
async function tecHideEntry(req: Request, b: any) {
  const e = await tecOwnNote(req, b)
  if (e.hidden_at) return { ok: true, already: true }
  must(await svc.from('logbook_entries').update({ hidden_at: new Date().toISOString(), hidden_by: 'tec' }).eq('id', e.id).is('hidden_at', null))
  return { ok: true, already: false }
}
async function tecRestoreEntry(req: Request, b: any) {
  const e = await tecOwnNote(req, b)
  if (!e.hidden_at) return { ok: true, already: true }
  if (e.hidden_by !== 'tec') throw new HttpError(403, 'hidden_by_someone_else')
  must(await svc.from('logbook_entries').update({ hidden_at: null, hidden_by: null }).eq('id', e.id))
  return { ok: true, already: false }
}
async function tecMoveEntry(req: Request, b: any) {
  const e = await tecOwnNote(req, b)
  const topic = clean(b?.topic, 40)
  const t = must(await svc.from('logbook_topics').select('id,has_amount').eq('id', topic).maybeSingle()) as any
  if (!t) throw new HttpError(400, 'topic')                       // only existing sections, never a new one
  if (e.topic_id === topic) return { ok: true, already: true }
  if (e.amount !== null && e.amount !== undefined && !t.has_amount) throw new HttpError(409, 'amount_would_be_lost')   // nothing is lost silently
  must(await svc.from('logbook_entries').update({ topic_id: topic, edited_at: new Date().toISOString() }).eq('id', e.id))
  return { ok: true, already: false }
}

// 1.7 (Max 29/11, B-139): Muse's own door. A key linked to one person (Max), shown as that person. It expires, it is rate-limited,
// every call is registered (when, op, outcome, never texts). It can add, find, comment and edit entries of its person (hand-written too);
// the text BEFORE every edit is saved first (no saved copy = no edit). Never delete, never hide, never a PIN, never a new topic.
async function museKey(req: Request) {
  const h = req.headers.get('authorization') || ''
  const key = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!/^[0-9a-f]{64}$/.test(key)) throw new HttpError(401, 'unauthorized')
  const k = must(await svc.from('logbook_muse_keys').select('id,person_id,active,expires_at').eq('key_hash', await sha256hex(key)).maybeSingle()) as any
  if (!k || !k.active || new Date(k.expires_at) <= new Date()) throw new HttpError(401, 'unauthorized')
  const p = must(await svc.from('logbook_people').select('id,active').eq('id', k.person_id).maybeSingle()) as any
  if (!p || !p.active) throw new HttpError(401, 'unauthorized')
  const since = new Date(Date.now() - 60_000).toISOString()
  const { count } = await svc.from('logbook_muse_log').select('id', { count: 'exact', head: true }).eq('key_id', k.id).gte('created_at', since)
  if ((count ?? 0) >= 30) { await svc.from('logbook_muse_log').insert({ key_id: k.id, op: 'rate_limit', ok: false }); throw new HttpError(429, 'rate_limit') }
  return { keyId: k.id as number, id: p.id as number }
}
async function museRun(req: Request, op: string, fn: (u: { keyId: number; id: number }) => Promise<any>) {
  const u = await museKey(req)
  let ok = false, entry: string | null = null
  try { const r = await fn(u); ok = true; entry = typeof r?.entry_id === 'string' ? r.entry_id : null; return r }
  finally { await svc.from('logbook_muse_log').insert({ key_id: u.keyId, op, ok, entry_id: entry }) }
}
async function museAddEntry(req: Request, b: any) {
  return museRun(req, 'add_entry', async u => {
    const r = await addEntry({ id: u.id }, b)
    must(await svc.from('logbook_muse_made').insert({ item_id: r.id, kind: 'entry', key_id: u.keyId }))
    return { ok: true, id: r.id, entry_id: r.id }
  })
}
async function museAddComment(req: Request, b: any) {
  return museRun(req, 'add_comment', async u => {
    const body = clean(b?.text, 2000), entry = clean(b?.entry, 40)
    if (!body) throw new HttpError(400, 'empty')
    if (!/^[0-9a-f-]{36}$/.test(entry)) throw new HttpError(400, 'entry')
    const e = must(await svc.from('logbook_entries').select('id').eq('id', entry).maybeSingle()) as any
    if (!e) throw new HttpError(404, 'not_found')
    const c = must(await svc.from('logbook_comments').insert({ entry_id: entry, person_id: u.id, body }).select('id').single()) as any
    must(await svc.from('logbook_muse_made').insert({ item_id: String(c.id), kind: 'comment', key_id: u.keyId }))
    return { ok: true, entry_id: entry }
  })
}
async function museEditEntry(req: Request, b: any) {
  return museRun(req, 'edit_entry', async u => {
    const e = await ownEntry({ id: u.id }, b)
    const cur = must(await svc.from('logbook_entries').select('body,amount,edited_at').eq('id', e.id).maybeSingle()) as any
    // saved FIRST (inside editEntry, with this key): if this fails, the edit does not happen
    void cur
    await editEntry({ id: u.id, keyId: u.keyId } as any, b)
    return { ok: true, entry_id: e.id }
  })
}
// 1.8 (Max 30/11, richiesta di Muse): allegare UNA foto a una voce esistente di Max. Solo se la voce non ha già una foto (mai sostituire, mai togliere);
// stessa regola dell'app e del contenitore: solo JPEG in base64, massimo 3 MB; nessun URL (la funzione non scarica nulla da fuori). Non segna la voce come «modificata».
async function musePhoto(req: Request, b: any) {
  return museRun(req, 'attach_photo', async u => {
    const m = typeof b?.photo === 'string' ? /^data:image\/(jpeg|png|webp|heic|heif|gif);base64,([A-Za-z0-9+\/=\s]+)$/.exec(b.photo) : null
    if (!m) throw new HttpError(400, 'photo')
    if (m[1] !== 'jpeg') throw new HttpError(400, 'only_jpeg')
    let bin: Uint8Array
    try { bin = Uint8Array.from(atob(m[2].replace(/\s/g, '')), c => c.charCodeAt(0)) } catch { throw new HttpError(400, 'photo') }
    if (bin.length > 3_000_000) throw new HttpError(400, 'photo_too_big')
    if (!(bin[0] === 0xff && bin[1] === 0xd8)) throw new HttpError(400, 'photo')
    const e = await ownEntry({ id: u.id }, b)
    const hid = must(await svc.from('logbook_entries').select('hidden_at').eq('id', e.id).maybeSingle()) as any
    if (hid.hidden_at) throw new HttpError(404, 'not_found')
    await addPhotoTo(e.id, bin, u.id)   // più foto per voce: aggiunge, non sostituisce mai (era: 409 has_photo)
    const total = 1 + (must(await svc.from('logbook_entry_photos').select('id').eq('entry_id', e.id)) as any[]).length
    return { ok: true, entry_id: e.id as string, photos: total }
  })
}
// the saved earlier texts of one entry, newest first (to restore one: edit the entry with that text)
async function museHistory(req: Request, b: any) {
  return museRun(req, 'history', async () => {
    const id = clean(b?.entry, 40)
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'entry')
    const rows = must(await svc.from('logbook_entry_history').select('id,body_before,amount_before,edited_at_before,created_at').eq('entry_id', id).order('created_at', { ascending: false }).limit(20)) as any[]
    return { ok: true, versions: rows.map(r => ({ id: r.id, txt: r.body_before, amount: r.amount_before === null ? null : Number(r.amount_before), saved_at: r.created_at })), entry_id: id }
  })
}

Deno.serve(async req => {
  const H = cors(req.headers.get('origin') || '')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: H })
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers: H })
  try {
    const b = await req.json().catch(() => ({}))
    let out: unknown
    if (b.op === 'people') {
      const ps = must(await svc.from('logbook_people').select('name,pin_chosen').eq('active', true).order('id')) as any[]
      out = { build: BUILD, people: ps.map(p => p.name), firstTime: ps.filter(p => !p.pin_chosen).map(p => p.name) }
    }
    else if (b.op === 'login') out = await login(req, b)
    else if (b.op === 'claim_pin') out = await claimPin(b)
    else if (b.op === 'tec_add_entry') out = await tecAddEntry(req, b)
    else if (b.op === 'tec_find') out = await tecFind(req, b)
    else if (b.op === 'tec_add_comment') out = await tecAddComment(req, b)
    else if (b.op === 'tec_edit_entry') out = await tecEditEntry(req, b)
    else if (b.op === 'tec_hide_entry') out = await tecHideEntry(req, b)
    else if (b.op === 'tec_restore_entry') out = await tecRestoreEntry(req, b)
    else if (b.op === 'tec_move_entry') out = await tecMoveEntry(req, b)
    else if (b.op === 'muse_add_entry') out = await museAddEntry(req, b)
    else if (b.op === 'muse_find') out = await museRun(req, 'find', u => tecFind(req, b, async () => u))
    else if (b.op === 'muse_add_comment') out = await museAddComment(req, b)
    else if (b.op === 'muse_edit_entry') out = await museEditEntry(req, b)
    else if (b.op === 'muse_history') out = await museHistory(req, b)
    else if (b.op === 'muse_attach_photo') out = await musePhoto(req, b)
    else {
      const u = await auth(req)
      switch (b.op) {
        case 'state': out = { me: u.name, choosePin: !u.pinChosen, ...(await state(u.id)) }; break
        case 'set_pin': out = await setPin(u, b); break
        case 'add_entry': out = await addEntry(u, b); break
        case 'edit_entry': out = await editEntry(u, b); break
        case 'delete_entry': out = await deleteEntry(u, b); break
        case 'add_photo': out = await addPhoto(u, b); break
        case 'add_comment': out = await addComment(u, b); break
        case 'add_topic': out = await addTopic(u, b); break
        case 'entity_save': out = await entitySave(u, b); break
        case 'set_status': out = await setStatus(u, b); break
        case 'logout': await svc.from('logbook_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', u.session); out = { ok: true }; break
        default: throw new HttpError(400, 'op')
      }
      // 1.3: after a change the fresh logbook comes back in the same answer (one call instead of two)
      if (['add_entry', 'edit_entry', 'delete_entry', 'add_photo', 'add_comment', 'add_topic', 'entity_save', 'set_status'].includes(b.op))
        out = { ...(out as object), state: { me: u.name, choosePin: !u.pinChosen, ...(await state(u.id)) } }
    }
    return new Response(JSON.stringify(out), { headers: H })
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500
    const code = e instanceof HttpError ? e.code : 'server'
    if (st === 500) console.error(e)
    return new Response(JSON.stringify({ error: code }), { status: st, headers: H })
  }
})
