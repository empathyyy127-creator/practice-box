import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const template=read('../examples/question-bank.json');
const demo=read('../.build/demo.html');
const source=read('../src/practice.html');
const importer=read('../src/demo-import.js');
const worker=read('../.build/worker.mjs');
const scripts=[...demo.matchAll(/<script>([\s\S]+?)<\/script>/g)].map(m=>m[1]);
assert.equal(scripts.length,2);
for(const code of scripts){
 new vm.Script(code);
 assert.ok(demo.includes(createHash('sha256').update(code).digest('base64')));
}
assert.ok(demo.includes('id="box-import-file"')&&demo.includes("connect-src 'none'"));
assert.ok(!worker.includes('box-import-file'));
const c=vm.createContext({});
const take=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+1));
vm.runInContext(
 "const letters='ABCDEFGHIJKLMNOPQRSTUVWXYZ';\nconst modes={seq:1};\n"+
 take('const learningBank=','const storageKey')+'\n'+
 take('function normalizeBank(raw','// 旧版的浏览器记录')+'\n'+
 importer,c);
const run=(text,f='parsePracticeBoxBank(payload)')=>{c.payload=text;return vm.runInContext(f,c);};
const bank=run(template);
assert.equal(bank.questions.length,4);
assert.equal(run(template,'normalizeBank(parsePracticeBoxBank(payload),"test-bank").questions[3].type'),'简答题');
assert.equal(run('\uFEFF'+template).questions.length,4);
assert.throws(()=>run('{oops'),{name:'SyntaxError'});
assert.throws(()=>run('{"name":"测试","questions":[]}'),/400/);
for (const change of [
 b=>{b.questions[0].answer='Q'},
 b=>{b.questions[1].answer=['A','A']},
 b=>{b.questions[2].options.push('额外')},
 b=>{delete b.questions[3].modelAnswer}
]){
 const source=JSON.parse(template);change(source);assert.throws(()=>run(JSON.stringify(source)),/第/);
}
assert.equal(run(template,'let b=loadState(); b.banks.push(normalizeBank(parsePracticeBoxBank(payload),"test-bank")); JSON.stringify(loadState(b).banks.map(x=>x.questions.length));'),'[3,3,4]');
console.log('PASS: no-login import, four examples, invalid JSON and invalid answers, CSP hashes, isolation from cloud app.');
