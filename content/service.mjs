export class ApiError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const fail=(message,status)=>{throw new ApiError(message,status);};
export function validateBatch(input,categories){
 if(!input||!Array.isArray(input.cards)||!input.cards.length||input.cards.length>50)fail('每批需包含 1–50 张 cards');
 const ids=new Set(),validCats=new Set(categories.map(c=>c.id));
 return input.cards.map(raw=>{
  if(!raw||typeof raw!=='object')fail('卡片格式错误');
  const c={};
  for(const [key,max] of Object.entries({id:80,cat:60,title:120,concept:80,body:1800,insight:raw.cat==='shared'?800:300})){if(typeof raw[key]!=='string'||!raw[key].trim()||raw[key].length>max)fail(`${key} 缺失或超过 ${max} 字符`);c[key]=raw[key].trim();}
  if(!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(c.id)||ids.has(c.id))fail('ID 仅允许小写字母、数字、横线，且批内不能重复');ids.add(c.id);
  if(!validCats.has(c.cat))fail(`未知分类：${c.cat}`);
  if(!Number.isInteger(raw.baseVersion)||raw.baseVersion<0)fail('baseVersion 必须是非负整数，新卡为 0');c.baseVersion=raw.baseVersion;
  if(!Array.isArray(raw.sources)||!raw.sources.length||raw.sources.length>10)fail('需提供 1–10 条来源');
  c.sources=raw.sources.map(s=>{if(!s||typeof s.title!=='string'||!s.title.trim()||s.title.length>500)fail('来源标题不能为空或过长');const url=s.url||'';if(typeof url!=='string'||url.length>2000)fail('来源地址格式错误');if(url){let u;try{u=new URL(url);}catch{fail('来源地址须为完整网址');}if(!['http:','https:'].includes(u.protocol))fail('来源仅支持 HTTP(S)');}return{title:s.title.trim(),url};});
  c.tags=raw.tags??[];if(!Array.isArray(c.tags)||c.tags.length>12||c.tags.some(t=>typeof t!=='string'||t.length>40))fail('标签格式错误');
  c.difficulty=raw.difficulty??'入门';if(!['入门','进阶'].includes(c.difficulty))fail('难度须为入门或进阶');
  c.example=raw.example??'';if(typeof c.example!=='string'||c.example.length>1000)fail('例子过长');
  return c;
 });
}
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
export async function categories(db){return (await all(db,'SELECT data FROM categories ORDER BY id')).map(r=>JSON.parse(r.data));}
export async function listCards(db,privateView=false){return (await all(db,'SELECT data FROM cards ORDER BY id')).map(r=>JSON.parse(r.data)).filter(c=>privateView||['published','demo'].includes(c.status));}
export async function seed(db,cards,cats){await db.batch([...cats.map(c=>db.prepare('INSERT OR IGNORE INTO categories(id,data) VALUES (?,?)').bind(c.id,JSON.stringify(c))),...cards.map(c=>db.prepare('INSERT OR IGNORE INTO cards(id,data,version) VALUES (?,?,?)').bind(c.id,JSON.stringify(c),c.version))]);}
export async function submit(db,input){
 const batch=validateBatch(input,await categories(db)),existing=await listCards(db,true),warnings=[];
 for(const c of batch){const prior=existing.find(x=>x.id===c.id);if((prior?.version??0)!==c.baseVersion)fail(`版本冲突：${c.id}，请获取最新版本`,409);const same=existing.find(x=>x.id!==c.id&&(x.title===c.title||x.concept===c.concept));if(same)warnings.push(`${c.id} 与 ${same.id} 的标题或概念相同，请审核重复内容`);}
 const now=new Date().toISOString(),ids=batch.map(()=>crypto.randomUUID());
 await db.batch(batch.map((c,i)=>db.prepare('INSERT INTO submissions(id,target_id,base_version,data,state,created_at) VALUES (?,?,?,?,?,?)').bind(ids[i],c.id,c.baseVersion,JSON.stringify({...c,status:'draft',verification:'unverified'}),'pending',now)));
 return{ids,count:ids.length,warnings,state:'pending'};
}
export async function pending(db){return(await all(db,"SELECT * FROM submissions WHERE state='pending' ORDER BY created_at DESC")).map(r=>({...r,data:JSON.parse(r.data)}));}
export async function review(db,id,input,options={}){
 const s=(await all(db,'SELECT * FROM submissions WHERE id=?',id))[0];if(!s||s.state!=='pending')fail('提案不存在或已处理',409);
 if(input.action==='reject'){await db.prepare("UPDATE submissions SET state='rejected' WHERE id=? AND state='pending'").bind(id).run();return{state:'rejected'};}
 if(!['publish','archive'].includes(input.action))fail('不支持的审核操作');
 if(input.action==='publish'&&input.verified!==true&&!options.batchChecked)fail('发布前须确认已核对事实与来源');
 const c=validateBatch({cards:[input.card||JSON.parse(s.data)]},await categories(db))[0];if(c.id!==s.target_id||c.baseVersion!==s.base_version)fail('不能修改提案 ID 或基准版本');
 const prior=(await listCards(db,true)).find(x=>x.id===c.id);if((prior?.version??0)!==s.base_version)fail('现有卡片已更新，请重新提交最新版本',409);
 const now=new Date().toISOString(),next={...c,status:input.action==='archive'?'archived':'published',verification:input.action==='publish'?(options.batchChecked?'unverified':'verified'):(prior?.verification||'unverified'),version:s.base_version+1,updatedAt:now};delete next.baseVersion;
 const closeSubmission=db.prepare("UPDATE submissions SET state=? WHERE id=? AND state='pending'").bind(input.action==='publish'?'published':'archived',id);
 return saveRevision(db,prior,next,closeSubmission);
}

async function saveRevision(db, prior, next, closeSubmission) {
 // Unique revision key makes concurrent approvals of the same version fail atomically.
 const now=next.updatedAt;
 const writes=[];
 if(prior)writes.push(db.prepare('INSERT OR IGNORE INTO revisions(id,card_id,version,data,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),prior.id,prior.version,JSON.stringify(prior),now));
 writes.push(db.prepare('INSERT INTO revisions(id,card_id,version,data,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),next.id,next.version,JSON.stringify(next),now));
 writes.push(db.prepare('INSERT INTO cards(id,data,version) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=excluded.version').bind(next.id,JSON.stringify(next),next.version));
 if(closeSubmission) writes.push(closeSubmission);
 try{await db.batch(writes);}catch(e){if(/UNIQUE|constraint/i.test(e.message))fail('并发版本冲突，请刷新后重试',409);throw e;}return next;
}

async function manageCard(db, input) {
  if (!['update','archive'].includes(input?.action)) fail('不支持的卡片操作');
  const prior = (await listCards(db)).find(card => card.id === input.id);
  if (!prior || prior.version !== input.baseVersion) fail('卡片已更新或移出抽卡，请刷新页面后重试',409);

  let next = {...prior};
  if (input.action === 'update') {
    const editable = ['cat','title','concept','body','example','insight','difficulty','tags','sources'];
    const fields = Object.fromEntries(editable.filter(key => Object.hasOwn(input.card ?? {}, key)).map(key => [key,input.card[key]]));
    const [validated] = validateBatch({cards:[{...prior,...fields,baseVersion:prior.version}]}, await categories(db));
    const changed = editable.some(key => JSON.stringify(validated[key]) !== JSON.stringify(prior[key]));
    if (!changed) return prior;
    next = {...prior,...validated,verification:'unverified'};
    delete next.baseVersion;
  } else {
    next.status = 'archived';
  }
  next.version = prior.version + 1;
  next.updatedAt = new Date().toISOString();
  return saveRevision(db,prior,next);
}
const normalized=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export async function checkedPending(db){
 const rows=await pending(db),cats=await categories(db),existing=await listCards(db,true);
 return rows.map(s=>{const issues=[];let c;
  try{c=validateBatch({cards:[s.data]},cats)[0];}catch(e){issues.push(e.message);}
  if(c){
   if(c.id!==s.target_id||c.baseVersion!==s.base_version)issues.push('提案标识与内容不一致');
   if((existing.find(x=>x.id===c.id)?.version??0)!==s.base_version)issues.push('版本冲突，请重新提交最新版本');
   const duplicate=x=>normalized(x.title)===normalized(c.title)||normalized(x.concept)===normalized(c.concept);
   if(existing.some(x=>x.id!==c.id&&duplicate(x)))issues.push('与已有卡片标题或概念重复');
   if(rows.some(x=>x.id!==s.id&&(x.target_id===s.target_id||duplicate(x.data))))issues.push('与其他待审草稿重复');
  }
  return {...s,issues,canPublish:issues.length===0};
 });
}
export async function batchReview(db,input){
 if(!['publish','reject'].includes(input?.action))fail('批量操作仅支持发布或退回');
 const ids=input.submissionIds;
 if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(x=>typeof x!=='string'||!x)||new Set(ids).size!==ids.length)fail('请选择 1–50 个不重复的提案');
 const checked=await checkedPending(db),results=[];
 for(const id of ids){
  const s=checked.find(x=>x.id===id);
  if(!s){results.push({id,state:'skipped',reason:'提案不存在或已处理'});continue;}
  if(input.action==='publish'&&!s.canPublish){results.push({id,state:'skipped',reason:s.issues.join('；')});continue;}
  try{await review(db,id,{action:input.action},{batchChecked:true});results.push({id,state:input.action==='publish'?'published':'rejected'});}
  catch(e){results.push({id,state:'skipped',reason:e instanceof ApiError?e.message:'处理失败，请刷新确认后再操作'});}
 }
 return {results,processed:results.filter(x=>x.state!=='skipped').length,skipped:results.filter(x=>x.state==='skipped').length};
}
export async function history(db,id){return(await all(db,'SELECT data FROM revisions WHERE card_id=? ORDER BY version DESC',id)).map(r=>JSON.parse(r.data));}
export async function authorize(request,expected){if(!expected)fail('服务尚未配置口令',503);const supplied=request.headers.get('Authorization')?.replace(/^Bearer /,'')||'';const a=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(supplied))),b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(expected)));let delta=0;for(let i=0;i<a.length;i++)delta|=a[i]^b[i];if(delta)fail('口令无效',401);}
export async function api(request,env){
 const url=new URL(request.url),p=url.pathname,db=env.DB;
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 try{
  if(request.method==='GET'&&p==='/api/categories')return json(await categories(db));
  if(request.method==='GET'&&p==='/api/cards')return json(await listCards(db));
  if(p.startsWith('/api/admin/'))await authorize(request,env.ADMIN_TOKEN);else if(p==='/api/import')await authorize(request,env.IMPORT_TOKEN);else return json({error:'Not found'},404);
  if(request.method==='GET'&&p==='/api/admin/pending')return json(await pending(db));
  if(request.method==='GET'&&p==='/api/admin/check')return json(await checkedPending(db));
  if(request.method==='GET'&&p==='/api/admin/export')return json({cards:await listCards(db,true),categories:await categories(db)});
  if(request.method==='GET'&&p==='/api/admin/history')return json(await history(db,url.searchParams.get('id')||''));
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  const origin=request.headers.get('Origin');if(origin&&origin!==url.origin)fail('不允许跨站提交',403);
  if(!request.headers.get('content-type')?.includes('application/json'))fail('须使用 application/json',415);
  if(Number(request.headers.get('content-length')||0)>262144)fail('数据超过 256KB',413);
  const reader=request.body?.getReader();let size=0,chunks=[];if(!reader)fail('请求内容为空');while(true){const{value,done}=await reader.read();if(done)break;size+=value.length;if(size>262144){await reader.cancel();fail('数据超过 256KB',413);}chunks.push(value);}const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}let input;try{input=JSON.parse(new TextDecoder().decode(bytes));}catch{fail('JSON 格式错误');}
  if(p==='/api/import')return json(await submit(db,input),201);
  if(p==='/api/admin/review')return json(await review(db,input.submissionId,input));
  if(p==='/api/admin/card')return json(await manageCard(db,input));
  if(p==='/api/admin/batch-review')return json(await batchReview(db,input));
  if(p==='/api/admin/seed'){await seed(db,env.SEED_CARDS,env.SEED_CATEGORIES);return json({ok:true});}
  return json({error:'Not found'},404);
 }catch(e){return json({error:e instanceof ApiError?e.message:'服务处理失败，请稍后重试'},e.status||500);}
}
