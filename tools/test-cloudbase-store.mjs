import assert from 'node:assert/strict';
import {api} from '../content/service.mjs';
import {snapshotToRows,withLibrary} from '../cloudbase/store.mjs';
import fs from 'node:fs';

const snapshot = JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
let record = {revision:0,payload:JSON.stringify(snapshotToRows(snapshot))};
let concurrentChange = true;
const store = {
  read:async()=>({...record}),
  async replace(revision,payload) {
    if (concurrentChange) {
      concurrentChange = false;
      record.revision++;
      return false;
    }
    if (record.revision!==revision) return false;
    record = {revision:revision+1,payload};
    return true;
  }
};
const request = (route, {token,body}={}) => withLibrary(store, DB=>api(
  new Request('https://cloudbase.example.test'+route,{
    method:body?'POST':'GET',
    headers:token?{Authorization:'Bearer '+token,'Content-Type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined
  }),
  {DB,IMPORT_TOKEN:'test-import',ADMIN_TOKEN:'test-admin'}
));
const original = await (await request('/api/cards')).json();
assert.equal(original.length,snapshot.cards.filter(c=>['published','demo'].includes(c.status)).length);
const drafts = ['publish','reject'].map(action=>({
  id:'migration-test-'+action, baseVersion:0, cat:snapshot.categories[0].id,
  title:'虚构迁移测试 '+action, concept:'迁移测试 '+action, body:'本地验证数据',
  insight:'仅本地测试', sources:[{title:'测试脚本',url:''}]
}));
const created = await request('/api/import',{token:'test-import',body:{cards:drafts}});
assert.equal(created.status,201);
const {ids}=await created.json();
assert.equal(record.revision,2);
assert.equal((await (await request('/api/cards')).json()).length,original.length);
assert.equal((await request('/api/admin/check',{token:'test-import'})).status,401);
for (const [i,action] of ['publish','reject'].entries()) {
  const result = await request('/api/admin/batch-review',{token:'test-admin',body:{action,submissionIds:[ids[i]]}});
  assert.equal((await result.json()).processed,1);
}
const cards = await (await request('/api/cards')).json();
assert.equal(cards.length,original.length+1);
assert.equal(cards.find(c=>c.id===drafts[0].id).verification,'unverified');
assert.equal((await (await request('/api/admin/history?id='+drafts[0].id,{token:'test-admin'})).json()).length,1);
console.log('PASS: migration snapshot, retry on concurrent updates, role isolation, publish and reject, and revision persistence.');
