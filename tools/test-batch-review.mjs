import assert from 'node:assert/strict';
import {openDB} from '../content/local-db.mjs';
import {seed,submit,review,checkedPending,batchReview,pending,listCards,history,api} from '../content/service.mjs';
const db=openDB(':memory:');await seed(db,[],[{id:'tech',name:'科技'}]);
const card=id=>({id,baseVersion:0,cat:'tech',title:'标题'+id,concept:'概念'+id,body:'正文',insight:'启发',sources:[{title:'真实文件位置',url:''}]});
const good=await submit(db,{cards:[card('good')]}),bad=await submit(db,{cards:[card('bad')]}),dupes=await submit(db,{cards:[card('dup-a'),{...card('dup-b'),concept:'概念dup-a'}]});
await db.prepare('UPDATE submissions SET data=? WHERE id=?').bind(JSON.stringify({...card('bad'),sources:[]}),bad.ids[0]).run();
const checks=await checkedPending(db);assert.equal(checks.filter(s=>s.canPublish).length,1);
const ids=[...good.ids,...bad.ids,...dupes.ids];const result=await batchReview(db,{action:'publish',submissionIds:ids});assert.equal(result.processed,1);assert.equal(result.skipped,3);assert.equal((await pending(db)).length,3);
assert.equal((await listCards(db))[0].verification,'unverified');assert.equal((await history(db,'good')).length,1);
assert.equal((await batchReview(db,{action:'publish',submissionIds:good.ids})).processed,0);
const update=await submit(db,{cards:[{...card('good'),baseVersion:1}]}),concurrent=await submit(db,{cards:[{...card('good'),baseVersion:1}]});await review(db,update.ids[0],{action:'publish',verified:true});
assert((await checkedPending(db)).find(x=>x.id===concurrent.ids[0]).issues.some(x=>x.includes('版本')));
assert.equal((await batchReview(db,{action:'publish',submissionIds:concurrent.ids})).processed,0);
await assert.rejects(()=>batchReview(db,{action:'publish',submissionIds:[]}));await assert.rejects(()=>batchReview(db,{action:'publish',submissionIds:Array(51).fill('x')}));
const rejected=await batchReview(db,{action:'reject',submissionIds:[...bad.ids,...dupes.ids,...concurrent.ids]});assert.equal(rejected.processed,4);assert.equal((await pending(db)).length,0);assert.equal((await listCards(db)).length,1);
const env={DB:db,ADMIN_TOKEN:'admin',IMPORT_TOKEN:'import'};
for(const route of ['/api/admin/check','/api/admin/batch-review']){const r=await api(new Request('http://localhost'+route,{headers:{Authorization:'Bearer import'}}),env);assert.equal(r.status,401);}
console.log('PASS: mixed batches, source errors, duplicates, version conflicts, unverified publication, history, retry safety, reject, limits and role isolation.');db.close();
