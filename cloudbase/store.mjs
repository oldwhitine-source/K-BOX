import {openDB} from '../content/local-db.mjs';

const tables = {
  cards: ['id', 'data', 'version'],
  categories: ['id', 'data'],
  submissions: ['id', 'target_id', 'base_version', 'data', 'state', 'created_at'],
  revisions: ['id', 'card_id', 'version', 'data', 'created_at']
};

export function snapshotToRows(snapshot) {
  return {
    cards: snapshot.cards.map(c => ({id:c.id, data:JSON.stringify(c), version:c.version})),
    categories: snapshot.categories.map(c => ({id:c.id, data:JSON.stringify(c)})),
    submissions: snapshot.pending.map(s => ({...s, data:JSON.stringify(s.data)})),
    revisions: snapshot.revisions.map(c => ({
      id:`${c.id}:${c.version}`, card_id:c.id, version:c.version, data:JSON.stringify(c), created_at:c.updatedAt
    }))
  };
}

export async function withLibrary(store, handle) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const record = await store.read();
    if (!record) return new Response('知识库尚未初始化', {status:503});
    const db = openDB(':memory:');
    try {
      const rows = JSON.parse(record.payload);
      await db.batch(Object.entries(tables).flatMap(([table, fields]) =>
        rows[table].map(row =>
          db.prepare(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')})`)
            .bind(...fields.map(field=>row[field]))
        )
      ));
      let dirty = false;
      const adapter = {
        prepare(sql) {
          return {bind(...args) {
            const statement = db.prepare(sql).bind(...args);
            return {...statement, async run() {
              const result = await statement.run();
              dirty ||= result.changes > 0;
              return result;
            }};
          }};
        },
        async batch(statements) {
          const result = await db.batch(statements);
          dirty = true;
          return result;
        }
      };
      const response = await handle(adapter);
      if (!dirty) return response;
      const next = {};
      for (const table of Object.keys(tables)) {
        next[table] = (await db.prepare(`SELECT * FROM ${table}`).bind().all()).results;
      }
      const payload = JSON.stringify(next);
      if (Buffer.byteLength(payload) > 480000) {
        return Response.json({error:'试用知识库已达到容量上限，未写入本次变更'}, {status:507});
      }
      if (await store.replace(record.revision,payload)) return response;
    } finally {
      db.close();
    }
  }
  return Response.json({error:'知识库正在更新，请刷新后重试'}, {status:409});
}
