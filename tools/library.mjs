import fs from 'node:fs';import path from 'node:path';import {openDB,root} from '../content/local-db.mjs';import {seed,submit,pending,review,listCards,categories} from '../content/service.mjs';
const db=openDB();await seed(db,JSON.parse(fs.readFileSync(path.join(root,'cards.json'))),JSON.parse(fs.readFileSync(path.join(root,'categories.json'))));
const[action,file]=process.argv.slice(2);try{
if(action==='import')console.log(JSON.stringify(await submit(db,JSON.parse(fs.readFileSync(file,'utf8'))),null,2));
else if(action==='pending')console.log(JSON.stringify(await pending(db),null,2));
else if(action==='review'){const input=JSON.parse(fs.readFileSync(file,'utf8'));console.log(JSON.stringify(await review(db,input.submissionId,input),null,2));}
else if(action==='export'){if(!file)throw Error('请指定导出路径');fs.writeFileSync(file,JSON.stringify({cards:await listCards(db,true),categories:await categories(db)},null,2));console.log('Exported');}
else console.log('node tools/library.mjs import batch.json | pending | review decision.json | export backup.json');
}finally{db.close();}
