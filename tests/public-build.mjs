import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import app from '../.build/worker.mjs';

const read = path => readFileSync(new URL(path,import.meta.url),'utf8');
const practice = read('../src/practice.html');
const worker = read('../src/worker.template.mjs');
const demo = read('../.build/demo.html');
const deployed = read('../.build/worker.mjs');
for(const html of [practice, demo]){
  const text=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  new vm.Script(text);
  const get = name => JSON.parse(text.match(new RegExp('^const '+name+'\\s*=\\s*(.*);$','m'))[1]);
  let count=0;
  for(const [source,manifest] of [['learningBank','rankManifest'],['numeracyBank','numeracyRankManifest']]){
    const rows=JSON.parse(worker.match(new RegExp('^const '+manifest+'=(.*);$','m'))[1]);
    get(source).questions.forEach((q,i)=>{
      count++;
      assert.equal(q.media,undefined);
      assert.equal(q.source,undefined);
      if(q.type==='简答')assert.equal(rows['q'+(i+1)],undefined);
      else assert.deepEqual(rows['q'+(i+1)][2], [q.answer].flat().map(x=>x.charCodeAt(0)-65));
    });
  }
  assert.equal(count,6);
  if(html===demo){
    assert.ok(html.includes('const publicOffline=true;'));
    assert.ok(html.includes("connect-src 'none'"));
    assert.ok(html.includes(createHash('sha256').update(text).digest('base64')));
  }
}
assert.ok(deployed.includes('const publicOffline=false;'));
const origin='https://example.test';
const request=path=>app.fetch(new Request(origin+path),{},null);
assert.equal((await request('/')).status,200);
assert.ok(!(await (await request('/')).text()).includes('隔几天复习'));
assert.equal((await request('/admin')).status,403);
assert.equal((await request('/api/account/session')).status,503);
console.log('PASS: original example data, aligned leaderboard keys, demo CSP, no offline flags in deployed app; new instance gates unauthenticated requests.');
