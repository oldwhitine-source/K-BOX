import fs from 'node:fs';fs.mkdirSync('dist/server',{recursive:true});fs.copyFileSync('src/index.js','dist/server/index.js');
