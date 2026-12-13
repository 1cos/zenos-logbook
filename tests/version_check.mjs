// One version everywhere: app (APP_V), service worker cache and server BUILD must say the same «major.minor». Run: node tests/version_check.mjs
import fs from 'fs'
const app = /APP_V="([\d.]+)"/.exec(fs.readFileSync('web/index.html', 'utf8'))?.[1]
const sw = /zenos-logbook-([\d.]+)'/.exec(fs.readFileSync('web/sw.js', 'utf8'))?.[1]
const srv = /BUILD = 'logbook-([\d.]+)'/.exec(fs.readFileSync('supabase/functions/zenos-logbook-api/index.ts', 'utf8'))?.[1]
console.log({ app, sw, srv }); const same = app && app === sw && app === srv
console.log(same ? 'PASS same version' : 'FAIL versions differ'); process.exit(same ? 0 : 1)
