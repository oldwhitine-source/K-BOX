import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {openDB,root} from '../content/local-db.mjs';import {seed,submit,review,pending,listCards,history,api} from '../content/service.mjs';
const db=openDB(':memory:'),cards=JSON.parse(fs.readFileSync(path.join(root,'cards.json'))),cats=JSON.parse(fs.readFileSync(path.join(root,'categories.json')));await seed(db,cards,cats);const initial=await listCards(db);assert.equal(initial.length,9);assert(initial.every(c=>c.status==='demo'&&c.verification==='unverified'));
const card={...cards[0],id:'test-card',baseVersion:0};const created=await submit(db,{cards:[card]});assert.equal((await listCards(db)).length,9);assert.equal((await pending(db)).length,1);
await assert.rejects(()=>submit(db,{cards:[card,{...card,id:'bad-card',cat:'missing'}]}));assert.equal((await pending(db)).length,1);
await assert.rejects(()=>review(db,created.ids[0],{action:'publish',verified:false}));
await review(db,created.ids[0],{action:'publish',verified:true});assert.equal((await listCards(db)).length,10);
const a=await submit(db,{cards:[{...card,baseVersion:1,body:'修订内容'}]}),b=await submit(db,{cards:[{...card,baseVersion:1,body:'冲突内容'}]});await review(db,a.ids[0],{action:'publish',verified:true});await assert.rejects(()=>review(db,b.ids[0],{action:'publish',verified:true}),/版本/);assert.equal((await history(db,'test-card')).length,2);
const env={DB:db,IMPORT_TOKEN:'test-import',ADMIN_TOKEN:'test-admin'};for(const[p,token,status]of[['/api/admin/pending','test-import',401],['/api/import','wrong',401]]){const r=await api(new Request('http://localhost'+p,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'}),env);assert.equal(r.status,status);}
const cross=await api(new Request('http://localhost/api/import',{method:'POST',headers:{Authorization:'Bearer test-import','Content-Type':'application/json',Origin:'https://other.test'},body:JSON.stringify({cards:[{...card,id:'cross-site'}]})}),env);assert.equal(cross.status,403);
const hostile=await submit(db,{cards:[{...card,id:'text-only',title:'<img src=x onerror=alert(1)>'}]});assert(hostile.ids.length); // Rendering uses textContent, never HTML.
const manage = (body, token = 'test-admin') => api(new Request('http://localhost/api/admin/card', {
  method: 'POST',
  headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
  body: JSON.stringify({id: 'test-card', ...body})
}), env);
const pendingBefore = await pending(db);
assert.equal((await manage({action:'archive', baseVersion:2}, 'test-import')).status, 401);
assert.equal((await manage({action:'update', baseVersion:2, card:{title:''}})).status, 400);
const updates = await Promise.all(['首页修改 A','首页修改 B'].map(title =>
  manage({action:'update', baseVersion:2, card:{title, status:'archived', verification:'verified'}})
));
assert.deepEqual(updates.map(response => response.status).sort(), [200,409]);
const changed = await updates.find(response => response.ok).json();
assert.match(changed.title,/^首页修改/);
assert.equal(changed.version,3);
assert.equal(changed.status,'published');
assert.equal(changed.verification,'unverified');
const noChange = await manage({action:'update', baseVersion:3, card:{title:changed.title}});
assert.equal((await noChange.json()).version,3);
const archived = await manage({action:'archive', baseVersion:3});
assert.equal((await archived.json()).status,'archived');
assert.equal((await manage({action:'archive', baseVersion:3})).status,409);
assert(!(await listCards(db)).some(card => card.id === 'test-card'));
assert.deepEqual((await history(db,'test-card')).map(card => card.version),[4,3,2,1]);
assert.deepEqual(await pending(db),pendingBefore);
db.close();
console.log('PASS: drafts, review, admin card editing and archive, versions, role auth, and cross-origin rejection.');
