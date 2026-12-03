import fs from 'node:fs';
const origin='https://jianshi-box-knowledge.gentle-berry-9114.chatgpt.site';
const [command,file]=process.argv.slice(2);
const routes={cards:['GET','/api/cards'],categories:['GET','/api/categories'],pending:['GET','/api/admin/pending'],export:['GET','/api/admin/export'],import:['POST','/api/import'],review:['POST','/api/admin/review'],seed:['POST','/api/admin/seed']};
try {
 if(!routes[command])throw Error('用法：node tools/remote-library.mjs cards|categories|pending|export|import|review|seed [JSON文件]');
 const [method,route]=routes[command],headers={};
 if(!['cards','categories'].includes(command)){
  const keys=JSON.parse(fs.readFileSync(new URL('../content/private/access.json',import.meta.url),'utf8'));
  headers.Authorization=`Bearer ${keys[command==='import'?'IMPORT_TOKEN':'ADMIN_TOKEN']}`;
 }
 let body;
 if(method==='POST'){headers['Content-Type']='application/json';body=command==='seed'?'{}':JSON.stringify(JSON.parse(fs.readFileSync(file,'utf8')));}
 const response=await fetch(origin+route,{method,headers,body,signal:AbortSignal.timeout(30000)});
 const result=await response.text();
 if(!response.ok)throw Error(`HTTP ${response.status}: ${result.slice(0,500)}`);
 if(command==='export'&&file){fs.writeFileSync(file,result);console.log('备份已保存');}else console.log(result);
}catch(error){console.error(error.message);process.exitCode=1;}
