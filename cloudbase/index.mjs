import http from 'node:http';
import fs from 'node:fs';
import {api, authorize} from '../content/service.mjs';
import {withLibrary, snapshotToRows} from './store.mjs';
import {createPersonalBox} from './personal-box.mjs';

const origin = new URL(process.env.JIANSHI_PUBLIC_ORIGIN).origin;
const dbUrl = `https://${process.env.JIANSHI_ENV_ID}.api.tcloudbasegateway.com/v1/rdb/rest/`;
async function query(params, method='GET', body, table='jianshibox_test', ignoreDuplicates=false) {
  const response = await fetch(dbUrl+table+params,{
    method,
    headers:{
      Authorization:'Bearer '+process.env.CLOUDBASE_APIKEY,
      'Content-Type':'application/json',
      Prefer:ignoreDuplicates?'return=representation, resolution=ignore-duplicates':'return=representation'
    },
    body:body===undefined?undefined:JSON.stringify(body),
    redirect:'error',
    signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) {
    const error = new Error('CloudBase database request failed');
    const details = await response.json().catch(()=>null);
    error.code = 'DB_'+response.status+'_'+(details?.code??'UNKNOWN');
    throw error;
  }
  return response.json();
}
const personalBox = createPersonalBox((params,method,body,ignoreDuplicates)=>query(params,method,body,'jianshibox_personal',ignoreDuplicates),process.env.PERSONAL_BOX_TOKEN,origin);
const store = {
  async read() {
    return (await query('?select=payload,revision&id=eq.1&limit=1'))[0];
  },
  async replace(revision,payload) {
    const rows = await query('?id=eq.1&revision=eq.'+revision+'&select=id','PATCH',{payload,revision:revision+1});
    return rows.length===1;
  }
};
const secrets = {ADMIN_TOKEN:process.env.ADMIN_TOKEN, IMPORT_TOKEN:process.env.IMPORT_TOKEN};
const routes = {
  '/':'index.html', '/style.css':'style.css', '/app.js':'app.js','/glass.js':'glass.js','/glass.css':'glass.css',
  '/my-box':'my-box.html', '/my-box.css':'my-box.css', '/my-box.js':'my-box.js',
  '/import':'manage.html', '/admin':'manage.html', '/manage.js':'manage.js',
  '/import-guide':'import-guide.html'
};
const assets = new Map(Object.entries(routes).map(([route,file]) => [
  route, fs.readFileSync(new URL('../prototype/'+file, import.meta.url))
]));
const headers = {
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'"
};

async function handle(incoming) {
  const url = new URL(origin + incoming.url);
  const route = url.pathname;
  if (!route.startsWith('/api/')) {
    const body = assets.get(route);
    if (!body) return new Response('Not found',{status:404});
    return new Response(body,{headers:{...headers,'Content-Type':
      (route.endsWith('.js')?'text/javascript':route.endsWith('.css')?'text/css':'text/html')+'; charset=utf-8'
    }});
  }
  const method = incoming.method;
  const reqHeaders = new Headers(incoming.headers);
  if (method === 'GET' && route === '/api/public-photo') {
    // Only serve a frozen, metadata-stripped public copy while its public
    // card is live. Never proxy the personal photo API or accept a file path.
    const id = url.searchParams.get('id') || '';
    const missing = () => new Response('Not found', {status:404});
    if (!/^share-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return missing();
    const image = new URL('../published-images/' + id + '.jpg', import.meta.url);
    if (!fs.existsSync(image)) return missing();
    const record = await store.read();
    const row = record && JSON.parse(record.payload).cards.find(item => item.id === id);
    const card = row && JSON.parse(row.data);
    if (card?.status !== 'published' || card.photoUrl !== '/api/public-photo?id=' + id) return missing();
    return new Response(await fs.promises.readFile(image), {headers:{'Content-Type':'image/jpeg'}});
  }
  if (route === '/api/personal-box' || route.startsWith('/api/personal-box/')) {
    const chunks = [];
    let size = 0;
    if (method === 'POST') {
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > 400000) return Response.json({error:'图片或卡片太大，请换一张更小的照片'},{status:413});
        chunks.push(chunk);
      }
    }
    return personalBox(new Request(url,{method,headers:reqHeaders,...(method==='POST'?{body:Buffer.concat(chunks)}:{})}));
  }
  const caller = route.startsWith('/api/admin/')?secrets.ADMIN_TOKEN:route==='/api/import'?secrets.IMPORT_TOKEN:null;
  if (caller || route.startsWith('/api/admin/') || route==='/api/import') {
    await authorize(new Request(url, {headers:reqHeaders}),caller);
  } else if (method!=='GET' || !['/api/cards','/api/categories'].includes(route)) {
    return new Response('Not found',{status:404});
  }
  if (route==='/api/admin/seed') return new Response('Not found',{status:404});
  let body;
  if (method!=='GET' && method!=='HEAD') {
    if (reqHeaders.has('origin') && reqHeaders.get('origin')!==origin) {
      return Response.json({error:'不允许跨站提交'},{status:403});
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of incoming) {
      size += chunk.length;
      if (size > 262144) return Response.json({error:'数据超过 256KB'},{status:413});
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  if (route==='/api/admin/initialize') {
    if (method!=='POST') return new Response('Method not allowed',{status:405});
    if (await store.read()) {
      return Response.json({error:'已初始化'},{status:409});
    }
    const snapshot = JSON.parse(body.toString('utf8'));
    if (snapshot.format!==1) return Response.json({error:'快照版本不支持'},{status:400});
    const payload = JSON.stringify(snapshotToRows(snapshot));
    if (Buffer.byteLength(payload)>480000) return new Response('Too large',{status:413});
    await query('','POST',{id:1,revision:0,payload});
    return Response.json({cards:snapshot.cards.length,pending:snapshot.pending.length,revisions:snapshot.revisions.length},{status:201});
  }
  return withLibrary(store, DB=>api(new Request(url,{method,headers:reqHeaders,body}),{...secrets,DB}));
}

http.createServer(async (req,res) => {
  let response;
  try { response = await handle(req); }
  catch (error) {
    if (!error.status) console.error(error.name,error.code||'');
    response = Response.json({error:error.status?error.message:'服务处理失败，请稍后重试'},{status:error.status||500});
  }
  res.writeHead(response.status,{...headers,...Object.fromEntries(response.headers)});
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(9000,'0.0.0.0');
