import fs from 'node:fs';
import path from 'node:path';
import {openDB} from '../content/local-db.mjs';

const [action, snapshotFile, location, site='legacy'] = process.argv.slice(2);
const oldOrigin = 'https://jianshi-box-knowledge.gentle-berry-9114.chatgpt.site';
const mainOrigin = 'https://greasy-cobra-d0gufk5lr1abc0d7b-1550027719.ap-shanghai.app.tcloudbase.com';

async function capture() {
  if (!['legacy','cloudbase'].includes(site)) throw new Error('快照来源只支持 legacy 或 cloudbase');
  const origin = site==='cloudbase' ? mainOrigin : oldOrigin;
  const {ADMIN_TOKEN} = JSON.parse(fs.readFileSync(location, 'utf8'));
  if (!ADMIN_TOKEN) throw new Error('找不到原站管理员口令');
  async function get(route) {
    const res = await fetch(origin + route, {
      headers: {Authorization: 'Bearer ' + ADMIN_TOKEN},
      redirect: 'error',
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error(`读取 ${route} 失败（HTTP ${res.status}）`);
    return res.json();
  }
  const read = async () => ({
    ...await get('/api/admin/export'),
    pending: await get('/api/admin/pending')
  });
  const data = await read();
  const revisions = [];
  for (let i=0; i<data.cards.length; i+=5) {
    const batch = await Promise.all(data.cards.slice(i,i+5).map(card=>get('/api/admin/history?id=' + encodeURIComponent(card.id))));
    revisions.push(...batch.flat());
  }
  const canonical = snapshot => JSON.stringify({
    ...snapshot, pending: [...snapshot.pending].sort((a,b)=>a.id.localeCompare(b.id))
  });
  if (canonical(data) !== canonical(await read())) {
    throw new Error('采集期间原库发生变更，请在暂停写入后重试');
  }
  fs.writeFileSync(snapshotFile, JSON.stringify({format:1,...data,revisions}), {mode:0o600,flag:'wx'});
  console.log(`已保存 ${data.cards.length} 张卡片、${data.pending.length} 条待审、${revisions.length} 个修订版本`);
}

async function restore() {
  const data = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  if (data.format !== 1 || !['cards','categories','pending','revisions'].every(key=>Array.isArray(data[key]))) {
    throw new Error('快照格式无效');
  }
  const privateDir = path.resolve(location);
  fs.mkdirSync(privateDir,{recursive:true,mode:0o700});
  const database = path.join(privateDir,'library.sqlite');
  fs.closeSync(fs.openSync(database,'wx',0o600));
  const db = openDB(database);
  const insert = (sql, values) => db.prepare(sql).bind(...values);
  try {
    await db.batch([
      ...data.categories.map(c=>insert('INSERT INTO categories VALUES (?,?)',[c.id,JSON.stringify(c)])),
      ...data.cards.map(c=>insert('INSERT INTO cards VALUES (?,?,?)',[c.id,JSON.stringify(c),c.version])),
      ...data.pending.map(s=>insert('INSERT INTO submissions VALUES (?,?,?,?,?,?)',[s.id,s.target_id,s.base_version,JSON.stringify(s.data),'pending',s.created_at])),
      ...data.revisions.map(r=>insert('INSERT INTO revisions VALUES (?,?,?,?,?)',[`${r.id}:${r.version}`,r.id,r.version,JSON.stringify(r),r.updatedAt]))
    ]);
    console.log(`恢复 ${data.cards.length} 张卡片、${data.pending.length} 条待审、${data.revisions.length} 个修订版本`);
  } finally {
    db.close();
  }
}

try {
  if (!snapshotFile || !location || !['capture','restore'].includes(action)) {
    throw new Error('用法：migrate-library.mjs capture 快照 文件口令路径，或 restore 快照 目标数据目录');
  }
  await (action === 'capture' ? capture() : restore());
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
