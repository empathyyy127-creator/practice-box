import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import app from '../.build/worker.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
let inject=false;
function wrap(q, args=[]){
 const st=()=>sql.prepare(q);
 return {q,bind:(...a)=>wrap(q,a),run:()=>({meta:{changes:st().run(...args).changes}}),
  first:()=>st().get(...args)??null,all:()=>({results:st().all(...args)})};
}
const db={prepare:wrap,async batch(ops){
 sql.exec('BEGIN');
 try{
  const res=ops.map(op=>{if(inject&&op.q.startsWith('DELETE FROM pbox_admin_log'))throw Error('synthetic storage fault');return /^(?:SELECT|WITH)/i.test(op.q)?op.all():op.run()});
  sql.exec('COMMIT');return res;
 }catch(e){sql.exec('ROLLBACK');throw e;}
}};
const env={BOX_ACCOUNTS:db,BOX_PEPPER:'00'.repeat(32),BOX_ADMIN_USERNAME:'testowner',BOX_ADMIN_TOTP_SECRET:'A'.repeat(32)};
const token=['ab','cd','ef'].map(s=>s.repeat(32));
const cookie=t=>'__Host-pbox_session='+t;
const req=(route,t,body,origin='https://preview.test')=>new Request('https://preview.test'+route,{method:body?'POST':'GET',headers:{Cookie:cookie(t),...(body?{'Content-Type':'application/json',Origin:origin}:{})},...(body?{body:JSON.stringify(body)}:{})});
const call=(path,t,b,o)=>app.fetch(req(path,t,b,o),env,null);
assert.equal((await call('/api/account/admin-list',token[0])).status,403);
const stamp=1700000000, next=Math.floor(Date.now()/1000)+3600;
const tables={
 pbox_disabled_accounts:n=>[n],pbox_admin_log:n=>[null,n,stamp,'192.0.2.x'],
 pbox_rank_public_names:n=>[n],pbox_rank_users:n=>[n,'alias-'+n,1],
 pbox_rank_finishes:n=>[n,'bank','test',1,1],pbox_v3_receipts:n=>['bank','test',n,stamp],
 pbox_v3_visibility:n=>[n,stamp],pbox_v3_board:n=>['bank','test',n,1,1,1],
 pbox_v3_recovery:n=>[n,'synthetic',stamp],pbox_study_v4:n=>[n,'test',1,'{}'],
 pbox_admin_mfa_steps:n=>[n,'test',0],
};
const insert=(table,a)=>sql.prepare('INSERT INTO '+table+' VALUES('+a.map(()=>'?').join(',')+')').run(...a);
const users=['testowner','delete_me','keep_me','disabled_fixture'];
for(const [i,n] of users.entries()){
 insert('pbox_users',[n,'00'.repeat(16),'ff'.repeat(32),stamp+i]);
 if(i<3)insert('pbox_sessions',[createHash('sha256').update(token[i]).digest('hex'),n,next]);
 if(i)for(const [table,values] of Object.entries(tables)){if(table==='pbox_disabled_accounts'&&i!==3)continue;insert(table,values(n))}
}
const proof=createHmac('sha256',Buffer.alloc(32)).update('practice-box-admin-totp-v1:'+'00'.repeat(20)).digest('hex');
const adminHash=createHash('sha256').update(token[0]).digest('hex');
const targetHash=createHash('sha256').update(token[1]).digest('hex');
insert('pbox_admin_mfa_sessions',[targetHash,'synthetic']);
const del='/api/account/admin-delete', body={username:'delete_me',confirmation:'delete_me',createdAt:stamp+1};
assert.equal((await call(del,token[0],body)).status,403,'password-only owner rejected');
insert('pbox_admin_mfa_sessions',[adminHash,proof]);
assert.equal((await call(del,token[2],body)).status,403,'ordinary user rejected');
assert.equal((await call(del,token[0],body,'https://other.test')).status,403,'cross-origin rejected');
assert.equal((await call(del,token[0],{...body,confirmation:'typo'})).status,400);
assert.equal((await call(del,token[0],{...body,createdAt:stamp})).status,409);
assert.equal((await call(del,token[0],{username:'testowner',confirmation:'testowner',createdAt:stamp})).status,400);
const targetCount=(table,n)=>sql.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE username=?').get(n).n;
inject=true;
assert.equal((await call(del,token[0],body)).status,503);
assert.equal(targetCount('pbox_rank_users','delete_me'),1);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM pbox_deleted_names').get().n,0);
inject=false;
assert.equal((await call('/admin',token[0])).status,200);
const r=await call(del,token[0],body);
assert.equal(r.status,200);assert.deepEqual(await r.json(),{deleted:true});
assert.equal((await call(del,token[0],body)).status,404);
for(const table of ['pbox_users','pbox_sessions',...Object.keys(tables)]){
 assert.equal(targetCount(table,'delete_me'),0,table);
 if(table!=='pbox_disabled_accounts')assert.equal(targetCount(table,'keep_me'),1,table+' unchanged');
}
assert.equal(sql.prepare('SELECT 1 FROM pbox_admin_mfa_sessions WHERE token_hash=?').get(targetHash),undefined);
assert.equal((await call('/api/account/study-pull',token[1],{})).status,401);
const ds=await call(del,token[0],{username:'disabled_fixture',confirmation:'disabled_fixture',createdAt:stamp+3});
assert.equal(ds.status,200);
assert.equal(targetCount('pbox_disabled_accounts','disabled_fixture'),0);
const tomb=createHmac('sha256',Buffer.alloc(32)).update('practice-box-deleted-account-v1:delete_me').digest('hex');
assert.ok(sql.prepare('SELECT 1 FROM pbox_deleted_names WHERE name_key=?').get(tomb));
assert.ok(sql.prepare('SELECT 1 FROM pbox_users WHERE username=?').get('testowner'));
const list=await (await call('/api/account/admin-list',token[0])).json();
assert.deepEqual(list.users.map(u=>u.username),['keep_me','testowner']);
console.log('PASS: cross-origin, MFA and administrator self-protection; wrong/stale confirmation; atomic rollback; removal of active/disabled synthetic accounts, sessions, ranks, logs and cloud records; unrelated account unchanged; admin list refresh data.');
