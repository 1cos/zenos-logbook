// LB-12 laboratorio: server del Logbook in locale su 127.0.0.1:8794, finto database; /__lab per le prove
const orig = Deno.serve.bind(Deno)
;(Deno as any).serve = (h: any) => orig({ port: 8794, hostname: '127.0.0.1', onListen: () => console.log('LAB_PRONTO') }, async (req: Request) => {
  const u = new URL(req.url)
  if (u.pathname === '/__lab') {
    const G = globalThis as any
    if (req.method === 'POST') { const b = await req.json(); if ('failSetPin' in b) G.__failSetPin = !!b.failSetPin; if (b.reset) Object.assign(G.__DB.logbook_people.find((p: any) => p.name === b.reset), { pin_chosen: false }) }
    return new Response(JSON.stringify(G.__DB.logbook_people.map((p: any) => ({ name: p.name, pin_chosen: p.pin_chosen, pin_hash: p.pin_hash })), null, 0), { headers: { 'content-type': 'application/json' } })
  }
  return h(req)
})
await import(Deno.args[0])
