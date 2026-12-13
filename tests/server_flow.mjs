const U='http://127.0.0.1:8794/'; let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m)}
const call=async(op,d={},tok)=>{const r=await fetch(U,{method:'POST',headers:{'content-type':'application/json',...(tok?{authorization:'Bearer '+tok}:{})},body:JSON.stringify({op,...d})});return {s:r.status,...(await r.json())}}
const max=await call('login',{name:'Max',pin:'4826'}); const mon=await call('login',{name:'Monica',pin:'7391'}); const T=max.token,M=mon.token
ok(max.ok&&mon.ok,'login Max e Monica')
let r=await call('add_entry',{topic:'maintenance',text:'OPEN\nAxis oven door hinge broken',key:'abcd1234-1'},T); ok(r.ok&&r.id,'add entry OPEN')
const id=r.id
let r2=await call('add_entry',{topic:'maintenance',text:'OPEN\nAxis oven door hinge broken',key:'abcd1234-1'},T); ok(r2.already===true&&r2.id===id,'stessa chiave = stessa voce, niente doppione')
let st=await call('state',{},T); ok(st.entries.length===1&&st.entries[0].status==='open','stato = open dalla prima riga')
ok(st.total===1&&st.truncated===false,'total/truncated')
r=await call('set_status',{entry:id,status:'done'},M); ok(r.ok&&r.state.entries[0].status==='done'&&r.state.entries[0].closedBy==='Monica','Monica chiude la voce di Max')
ok(/^DONE\n/.test(r.state.entries[0].txt),'prima riga allineata a DONE')
ok(r.state.entries[0].edited===null,'non segnata come modificata')
r=await call('set_status',{entry:id,status:'open'},T); ok(r.state.entries[0].status==='open'&&r.state.entries[0].closedAt===null&&/^OPEN\n/.test(r.state.entries[0].txt),'riaperta')
r=await call('set_status',{entry:id,status:'wrong'},T); ok(r.s===400,'stato non valido rifiutato')
const hist=globalThis.fetch&&0
r=await call('add_entry',{topic:'daily',text:'Greg fixed the cooler'},T); const id2=r.id
r=await call('set_status',{entry:id2,status:'open'},M); ok(r.state.entries.find(e=>e.id===id2).status==='open'&&r.state.entries.find(e=>e.id===id2).txt==='Greg fixed the cooler','voce senza stato: stato in colonna, testo intatto')
r=await call('edit_entry',{entry:id2,text:'DONE\nGreg fixed the cooler'},T); ok(r.state.entries.find(e=>e.id===id2).status==='done','modifica con prima riga DONE -> stato done')
r=await call('edit_entry',{entry:id2,text:'x'},M); ok(r.s===403,'Monica non modifica la voce di Max')
r=await call('add_comment',{entry:id,text:'ok'},M); r=await call('delete_entry',{entry:id},T); ok(r.s===409&&r.error==='has_comments','con commento altrui: non si cancella')
r=await call('delete_entry',{entry:id2},T); ok(r.ok&&r.state.entries.length===1,'cancella = cancella (atomico)')
r=await call('entity_save',{key:'name:greg',fallbackName:'Greg',addAliases:['plumber']},T); r=await call('entity_save',{key:'name:greg',addAliases:['electrician']},M)
ok(JSON.stringify(r.state.fixes[0].aliases)==='["plumber","electrician"]','alias si sommano, non si sovrascrivono')
r=await call('set_pin',{current:'4826',pin:'2580'},T); ok(r.ok,'cambio PIN')
r=await call('state',{},M); ok(r.me==='Monica','altra persona non toccata')
const old=await call('login',{name:'Max',pin:'2580'}); const r3=await call('state',{},T); ok(r3.me==='Max','sessione corrente resta dopo cambio PIN')
for(let i=0;i<6;i++) await call('login',{name:'Monica',pin:'0000'}); const lk=await call('login',{name:'Monica',pin:'7391'}); ok(lk.locked===true,'blocco dopo 5 errori dalla stessa connessione')
console.log(`\n${pass} pass, ${fail} fail`)
