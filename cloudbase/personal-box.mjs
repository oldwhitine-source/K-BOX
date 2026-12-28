import {createHmac, randomUUID} from 'node:crypto';
import {authorize} from '../content/service.mjs';

const cookieName = '__Host-jianshi-box';
const idPattern = /^(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|link-[a-f0-9]{64})$/;
const revisionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const selection = 'select=id,revision,data,has_photo';
const limits = {question:120,answer:220,note:800,category:24};
const fail = (error,status=400) => Response.json({error},{status});

function cleanCard(value) {
  const card = {};
  for (const [key,max] of Object.entries(limits)) {
    if (typeof value[key] !== 'string' || value[key].trim().length > max) return null;
    card[key] = value[key].trim();
  }
  return card.question ? {...card,updatedAt:Date.now()} : null;
}

function validPhoto(photo) {
  if (photo === undefined || photo === null) return true;
  if (typeof photo !== 'string' || photo.length > 350000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo) || photo.length % 4) return false;
  const bytes = Buffer.from(photo,'base64');
  return bytes.length > 4 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255 &&
    bytes.at(-2)===255 && bytes.at(-1)===217;
}

function publicCard(row) {
  return {...row.data,id:row.id,revision:row.revision,
    photoUrl:row.has_photo?'/api/personal-box/photo?id='+row.id+'&rev='+row.revision:null};
}

export function createPersonalBox(query, password, origin) {
  const session = password ? createHmac('sha256',password).update('jianshibox-personal-session-v1').digest('hex') : '';
  const cookie = age => `${cookieName}=${age ? session : ''}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;

  return async function handle(request) {
    const url = new URL(request.url);
    const route = url.pathname;
    if (!password) return fail('个人云端盒尚未开通',503);
    if (request.method === 'POST' && request.headers.get('origin') !== origin) return fail('请在见识盒网页内操作',403);
    if (route === '/api/personal-box/login' && request.method === 'POST') {
      await authorize(request,password);
      return Response.json({ok:true},{headers:{'Set-Cookie':cookie(2592000)}});
    }
    if (route === '/api/personal-box/logout' && request.method === 'POST') {
      return Response.json({ok:true},{headers:{'Set-Cookie':cookie(0)}});
    }
    const token = request.headers.get('cookie')?.split(';').map(v=>v.trim())
      .find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1) || '';
    await authorize(new Request(url,{headers:{Authorization:'Bearer '+token}}),session);
    if (request.method === 'GET' && route === '/api/personal-box') {
      const paged = url.searchParams.get('page') === '1';
      const after = paged ? url.searchParams.get('after') || '' : '';
      if (after && !idPattern.test(after)) return fail('卡片分页位置无效');
      const size = 200;
      const range = after ? '&id=gt.'+after : '';
      const rows = await query('?'+selection+'&deleted=eq.false&order=id.asc&limit='+(paged ? size + 1 : 1000)+range);
      if (!paged) return Response.json(rows.map(publicCard));
      const cards = rows.slice(0,size).map(publicCard);
      return Response.json({cards,next:rows.length > size ? cards.at(-1).id : null});
    }
    if (request.method === 'GET' && route === '/api/personal-box/photo') {
      const id = url.searchParams.get('id');
      if (!idPattern.test(id || '')) return fail('卡片不存在',404);
      const [row] = await query('?select=photo&id=eq.'+id+'&deleted=eq.false');
      if (!row?.photo) return fail('照片不存在',404);
      return new Response(Buffer.from(row.photo,'base64'),{headers:{'Content-Type':'image/jpeg'}});
    }
    if (request.method !== 'POST' || route !== '/api/personal-box') return fail('找不到此操作',404);
    let input;
    try { input = await request.json(); } catch { return fail('卡片数据无法读取'); }
    if (!input || typeof input !== 'object' || typeof input.id !== 'string' || !idPattern.test(input.id)) return fail('卡片编号无效');
    const revision = randomUUID();
    if (input.action === 'create') {
      const data = cleanCard(input);
      if (!data || !validPhoto(input.photo)) return fail('请填写问题，并检查字数或照片大小');
      const [row] = await query('?'+selection,'POST',{id:input.id,revision,data,photo:input.photo??null},true);
      return row ? Response.json(publicCard(row),{status:201}) : Response.json({state:'exists'});
    }
    if (typeof input.revision !== 'string' || !revisionPattern.test(input.revision)) return fail('卡片版本无效');
    const params = '?'+selection+'&id=eq.'+input.id+'&revision=eq.'+input.revision;
    let changes;
    if (input.action === 'update') {
      const data = cleanCard(input);
      if (!data || !validPhoto(input.photo)) return fail('请填写问题，并检查字数或照片大小');
      changes = {data,revision,...(input.photo === undefined ? {} : {photo:input.photo})};
    } else if (input.action === 'delete' || input.action === 'restore') {
      changes = {deleted:input.action === 'delete',revision};
    } else return fail('找不到此操作',404);
    const [updated] = await query(params+'&deleted=eq.'+(input.action==='restore'),'PATCH',changes);
    if (!updated) return fail('卡片已在另一台设备更新，请刷新后重试',409);
    return Response.json(publicCard(updated));
  };
}
