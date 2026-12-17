const rankManifest={"q1":["复习安排",3,[0],"box-learning-q1"],"q2":["复习安排",3,[0,1],"box-learning-q2"]};
const numeracyRankManifest={"q1":["四则运算",3,[1],"box-numeracy-q1"],"q2":["四则运算",2,[0],"box-numeracy-q2"]};
const rankRules={"box-learning":{"version":"box-learning-1","manual":["q3"]},"box-numeracy":{"version":"box-numeracy-1","manual":["q3"]}};
const appPrivateHtml=__PRACTICE_BOX_PRIVATE_HTML__;
const appLoginHtml=__PRACTICE_BOX_LOGIN_HTML__;
const appAdminHtml=__PRACTICE_BOX_ADMIN_HTML__;
const appPrivateCsp="default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; script-src 'sha256-__PRACTICE_BOX_PRIVATE_HASH_0__' https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'";
const appLoginCsp="default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; script-src 'sha256-__PRACTICE_BOX_LOGIN_HASH_0__' https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'";
const appAdminCsp="default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; script-src 'sha256-__PRACTICE_BOX_ADMIN_HASH_0__' https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'";
const rankingSchema=[
 'CREATE TABLE IF NOT EXISTS pbox_rank_public_names (username TEXT PRIMARY KEY REFERENCES pbox_users(username))',
 'CREATE TABLE IF NOT EXISTS pbox_rank_users (username TEXT PRIMARY KEY REFERENCES pbox_users(username), alias TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1)',
 'CREATE TABLE IF NOT EXISTS pbox_rank_finishes (username TEXT NOT NULL REFERENCES pbox_users(username), bank TEXT NOT NULL, version TEXT NOT NULL, n INTEGER NOT NULL, right_count INTEGER NOT NULL CHECK(right_count BETWEEN 0 AND n), PRIMARY KEY(username,bank))',
 'CREATE INDEX IF NOT EXISTS pbox_rank_finishes_by_bank ON pbox_rank_finishes(bank,version,right_count)'
];
const rankBanks={
 'box-learning':rankManifest,
 'box-numeracy':numeracyRankManifest
};
function rankBank(id){
 const key=id??'box-learning';
 return typeof key==='string'&&Object.hasOwn(rankBanks,key)?rankBanks[key]:null;
}
// Shared by the Pages API and the optional scheduled Worker. Timestamps are UTC seconds.
const week=604800;
function cutoffAt(seconds){
  // 1970-01-05 02:00 UTC is Monday 10:00 in Asia/Shanghai.
  const base=4*86400+7200;
  return base+Math.floor((seconds-base)/week)*week;
}
const boardTables=[
  'CREATE TABLE IF NOT EXISTS pbox_v3_receipts (bank TEXT,version TEXT,username TEXT,received INTEGER NOT NULL,PRIMARY KEY(bank,version,username))',
  'CREATE TABLE IF NOT EXISTS pbox_v3_visibility (username TEXT PRIMARY KEY, since INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS pbox_v3_due (bank TEXT,version TEXT,cut INTEGER,PRIMARY KEY(bank,version,cut))',
  'CREATE TABLE IF NOT EXISTS pbox_v3_board (bank TEXT,version TEXT,username TEXT,n INTEGER,right_count INTEGER,position INTEGER,PRIMARY KEY(bank,version,username))',
  'CREATE INDEX IF NOT EXISTS pbox_v3_order ON pbox_v3_board(bank,version,position,username)',
  'CREATE TABLE IF NOT EXISTS pbox_v3_edition (bank TEXT PRIMARY KEY,version TEXT,cut INTEGER NOT NULL)'
];
function markBoards(db,who,now){
  return query(db,`INSERT OR IGNORE INTO pbox_v3_due
    SELECT bank,version,? FROM pbox_rank_finishes WHERE username=?`,cutoffAt(now)+week,who);
}
async function settleBoard(db,bank,version,now){
  const cut=cutoffAt(now);
  const state=await query(db,`SELECT e.version,e.cut,
    EXISTS(SELECT 1 FROM pbox_v3_due WHERE bank=? AND version=? AND cut<=?) AS dirty
    FROM pbox_v3_edition e WHERE e.bank=?`,bank,version,cut,bank).first();
  if(state?.version===version&&!state.dirty)return cut;
  if(state?.cut>cut)return state.cut;
  // Atomic replacement. All reads use live visibility, never a snapshot of real names.
  const fence='NOT EXISTS (SELECT 1 FROM pbox_v3_edition WHERE bank=? AND cut>?)';
  await db.batch([
    query(db,'DELETE FROM pbox_v3_board WHERE bank=? AND '+fence,bank,bank,cut),
    query(db,`INSERT INTO pbox_v3_board
      SELECT f.bank,f.version,f.username,f.n,f.right_count,RANK() OVER(ORDER BY f.right_count DESC)
      FROM pbox_rank_finishes f JOIN pbox_rank_users u USING(username)
      LEFT JOIN pbox_v3_receipts t USING(bank,version,username)
      LEFT JOIN pbox_v3_visibility v USING(username)
      WHERE f.bank=? AND f.version=? AND u.active=1
      AND COALESCE(t.received,0)<? AND COALESCE(v.since,0)<? AND `+fence,
      bank,version,cut,cut,bank,cut),
    query(db,'DELETE FROM pbox_v3_due WHERE bank=? AND version=? AND cut<=?',bank,version,cut),
    query(db,`INSERT INTO pbox_v3_edition VALUES(?,?,?)
      ON CONFLICT(bank) DO UPDATE SET version=excluded.version,cut=excluded.cut
      WHERE excluded.cut>=pbox_v3_edition.cut`,bank,version,cut)
  ]);
  return cut;
}

const recoveryTables=[
 'CREATE TABLE IF NOT EXISTS pbox_v3_recovery (username TEXT PRIMARY KEY REFERENCES pbox_users(username) ON DELETE CASCADE,digest TEXT NOT NULL,issued INTEGER NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pbox_v3_attempts (subject TEXT PRIMARY KEY,tries INTEGER NOT NULL,last_at INTEGER NOT NULL)',
 'CREATE INDEX IF NOT EXISTS pbox_v3_attempt_expiry ON pbox_v3_attempts(last_at)',
 'CREATE INDEX IF NOT EXISTS pbox_v3_user_sessions ON pbox_sessions(username)'
];
const recoveryDigest=async(env,username,code)=>hex(await peppered(env.BOX_PEPPER,'practice-box-recovery-v3:'+username+':'+code));
function canRecover(env,name){
 const owner=adminName(env);
 return !!owner&&!!name&&name!==owner;
}
async function newCode(env,name){
 // 20 symbols from a 32-character alphabet, grouped for manual entry.
 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
 const raw=Array.from(crypto.getRandomValues(new Uint8Array(20)),n=>alphabet[n&31]).join('');
 return {code:raw.match(/.{4}/g).join('-'),digest:await recoveryDigest(env,name,raw)};
}
async function renewCode(db,env,request,token){
 const row=await findSession(db,token);
 if(!row||!canRecover(env,row.username))return fail('请使用普通账号重新登录。',403);
 const name=row.username,input=await readBody(request);
 const pw=input?.password;
 if(typeof pw!=='string'||!pw||pw.length>128)return fail('请输入当前密码。',400);
 const bucket=Math.floor(clock()/900);
 if(await limited(db,'renew:'+name,8,bucket))return rateReply(900-clock()%900);
 const user=await query(db,'SELECT salt,password_hash FROM pbox_users WHERE username=?',name).first();
 if(!user||!safeEqual(user.password_hash,await hashPassword(pw,user.salt,env.BOX_PEPPER)))return fail('当前密码不正确。',403);
 const fresh=await newCode(env,name);
 const changed=await query(db,`INSERT INTO pbox_v3_recovery
   SELECT username,?,? FROM pbox_users WHERE username=? AND salt=? AND EXISTS
   (SELECT 1 FROM pbox_sessions WHERE username=? AND token_hash=? AND expires>?)
   ON CONFLICT(username) DO UPDATE SET digest=excluded.digest,issued=excluded.issued`,
   fresh.digest,clock(),name,user.salt,name,await sha(token),clock()).run();
 if(!changed.meta.changes)return fail('账号状态已更新，请重新登录。',401);
 return json({recoveryCode:fresh.code});
}
async function resetWithCode(db,env,name,input,now){
 const subject=hex(await peppered(env.BOX_PEPPER,'reset-limit:'+name));
 // The compare and increment is a single SQL statement. Login uses independent counters.
 const slot=await query(db,`INSERT INTO pbox_v3_attempts VALUES(?,1,?)
   ON CONFLICT(subject) DO UPDATE SET tries=CASE WHEN last_at<=excluded.last_at-900 THEN 1 ELSE tries+1 END,
   last_at=excluded.last_at WHERE tries<5 OR last_at<=excluded.last_at-900 RETURNING tries`,subject,now).first();
 const blocked=()=>json({error:'恢复尝试次数过多，请在最后一次失败 15 分钟后重试。仍可正常登录。'},429,{'Retry-After':'900'});
 if(!slot)return blocked();
 const invalid=()=>slot.tries>=5?blocked():fail('用户名或恢复码不正确，或恢复码已失效。',400);
 const raw=typeof input.recoveryCode==='string'?input.recoveryCode.replace(/[\s-]/g,'').toUpperCase():'';
 const digest=await recoveryDigest(env,name,raw);
 const prior=await query(db,`SELECT digest FROM pbox_v3_recovery WHERE username=?
   AND NOT EXISTS (SELECT 1 FROM pbox_disabled_accounts WHERE username=?)`,name,name).first();
 if(!canRecover(env,name)||!safeEqual(digest,prior?.digest||'0'.repeat(64))||!prior)return invalid();
 const salt=random(16),hash=await hashPassword(input.password,salt,env.BOX_PEPPER),fresh=await newCode(env,name);
 // Only the winner of the conditional password update owns this new salt.
 const won='EXISTS (SELECT 1 FROM pbox_users WHERE username=? AND salt=?)';
 const [result]=await db.batch([
   query(db,`UPDATE pbox_users SET password_hash=?,salt=? WHERE username=?
      AND EXISTS (SELECT 1 FROM pbox_v3_recovery WHERE username=? AND digest=?)
      AND NOT EXISTS (SELECT 1 FROM pbox_disabled_accounts WHERE username=?)`,hash,salt,name,name,digest,name),
   query(db,'UPDATE pbox_v3_recovery SET digest=?,issued=? WHERE username=? AND '+won,fresh.digest,now,name,name,salt),
   query(db,'DELETE FROM pbox_sessions WHERE username=? AND '+won,name,name,salt),
   query(db,'DELETE FROM pbox_v3_attempts WHERE subject=? AND '+won,subject,name,salt)
 ]);
 if(!result.meta.changes)return invalid();
 return json({recoveryCode:fresh.code},200,{'Set-Cookie':sessionCookie('',0)});
}

async function ranking(part,request,db,url,who,received){
 if(!who)return fail('登录后才能查看题库排名。',401);
 const profile=await query(db,'SELECT u.alias,u.active,p.username IS NOT NULL AS public_name FROM pbox_rank_users u LEFT JOIN pbox_rank_public_names p USING(username) WHERE u.username=?',who).first();
 if(part==='rank-join'){
   const choice=await readBody(request);
   const updates=[
    query(db,'INSERT OR IGNORE INTO pbox_rank_users VALUES(?,?,1)',who,'同学·'+random(5).toUpperCase()),
    query(db,'UPDATE pbox_rank_users SET active=1 WHERE username=?',who)];
   if(!profile?.active)updates.push(query(db,'INSERT OR REPLACE INTO pbox_v3_visibility VALUES(?,?)',who,received),markBoards(db,who,received));
   if(choice?.publicName===true)updates.push(query(db,'INSERT OR IGNORE INTO pbox_rank_public_names(username) VALUES(?)',who));
   await db.batch(updates);
   const row=await query(db,'SELECT alias FROM pbox_rank_users WHERE username=?',who).first();
   return json({active:true,alias:row.alias});
 }
 if(part==='rank-hide'){
   await db.batch([query(db,'UPDATE pbox_rank_users SET active=0 WHERE username=?',who),
     query(db,'DELETE FROM pbox_rank_public_names WHERE username=?',who),markBoards(db,who,clock())]);
   return json({active:false,alias:profile?.alias??null});
 }
 if(part==='rank-finish'){
   if(!profile?.active)return fail('你没有加入公开排名。',403);
   const data=await readBody(request,48*1024);
   const manifest=rankBank(data?.bank), rule=manifest&&rankRules[data.bank];
   if(!rule)return fail('该题库没有排名。',400);
   if(data.version!==rule.version)return fail('题库已更新，请刷新后再上传。',409);
   const {answers,manual}=data, questions=Object.entries(manifest);
   if(!answers||typeof answers!=='object'||Array.isArray(answers)||Object.keys(answers).length!==questions.length||
       !Array.isArray(manual)||manual.length!==rule.manual.length)return fail('完成整套题库后才能上传。',400);
   const doneManual=new Set(manual);
   if(!rule.manual.every(id=>doneManual.has(id)))return fail('还有主观题未完成自评。',400);
   let right=0;
   for(const [id,[,max,expected]] of questions){
    const picked=Object.hasOwn(answers,id)?answers[id]:null;
    if(!Array.isArray(picked)||!picked.length||picked.length>max||(expected.length===1&&picked.length!==1)||
       new Set(picked).size!==picked.length||picked.some(n=>!Number.isInteger(n)||n<0||n>=max))return fail('答题记录不完整。',400);
    right+=Number(picked.length===expected.length&&picked.every(n=>expected.includes(n)));
   }
   const [,added]=await db.batch([
     query(db,`INSERT OR IGNORE INTO pbox_v3_receipts
       SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM pbox_rank_finishes WHERE username=? AND bank=? AND version=?)
       AND EXISTS(SELECT 1 FROM pbox_rank_users WHERE username=? AND active=1)`,
       data.bank,rule.version,who,received,who,data.bank,rule.version,who),
     query(db,`INSERT INTO pbox_rank_finishes(username,bank,version,n,right_count)
       SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM pbox_rank_users WHERE username=? AND active=1)
       ON CONFLICT(username,bank) DO UPDATE SET version=excluded.version,n=excluded.n,right_count=excluded.right_count
       WHERE pbox_rank_finishes.version<>excluded.version`,who,data.bank,rule.version,questions.length,right,who),
     query(db,`INSERT OR IGNORE INTO pbox_v3_due
       SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM pbox_v3_receipts
       WHERE bank=? AND version=? AND username=? AND received=?)`,
       data.bank,rule.version,cutoffAt(received)+week,data.bank,rule.version,who,received)
   ]);
   return json({recorded:Boolean(added.meta.changes)});
 }
 const bankId=url.searchParams.get('bank')??'box-learning', manifest=rankBank(bankId);
 if(!manifest)return fail('该题库没有排名。',400);
 const rule=rankRules[bankId],{version}=rule;
  const now=clock();
  let cut;
  try{cut=await settleBoard(db,bankId,version,now);}
  catch(error){
    // A failed replacement is rolled back by D1. Show the last complete board if available.
    const prior=await query(db,'SELECT cut FROM pbox_v3_edition WHERE bank=? AND version=?',bankId,version).first();
    if(!prior)throw error;
    cut=prior.cut;
  }
  const eligible=` FROM pbox_v3_board f JOIN pbox_rank_users u USING(username)
      LEFT JOIN pbox_v3_visibility v USING(username)
      LEFT JOIN pbox_rank_public_names p USING(username)
      WHERE f.bank=? AND f.version=? AND u.active=1 AND COALESCE(v.since,0)<?`;
  const [front,personal,receipt]=await db.batch([
    query(db,`SELECT CASE WHEN p.username IS NULL THEN u.alias ELSE f.username END AS alias,
      f.n,f.right_count,f.position,f.username=? AS self`+eligible+' ORDER BY f.position,f.username LIMIT 30',who,bankId,version,cut),
    query(db,'SELECT f.position'+eligible+' AND f.username=?',bankId,version,cut,who),
    query(db,'SELECT n,right_count FROM pbox_rank_finishes WHERE username=? AND bank=? AND version=?',who,bankId,version)
  ]);
  const single=front.results.length<2;
  const own=receipt.results[0];
  const mine=own?{...own,pending:!!profile?.active&&!personal.results.length,
    position:single?null:personal.results[0]?.position??null}:null;
  return json({bank:bankId,version,cut,stale:cut<cutoffAt(now),next:cutoffAt(now)+week,total:Object.keys(manifest).length+rule.manual.length,
    active:Boolean(profile?.active),publicName:Boolean(profile?.public_name),
    alias:profile?.public_name?who:(profile?.alias??null),rows:single?[]:front.results,mine});
}

const adminSchema=[
 'CREATE TABLE IF NOT EXISTS pbox_deleted_names (name_key TEXT PRIMARY KEY)',
 'CREATE TABLE IF NOT EXISTS pbox_disabled_accounts (username TEXT PRIMARY KEY REFERENCES pbox_users(username))',
 'CREATE TABLE IF NOT EXISTS pbox_admin_log (id INTEGER PRIMARY KEY, username TEXT NOT NULL REFERENCES pbox_users(username), logged_at INTEGER NOT NULL, network TEXT NOT NULL)',
 'CREATE INDEX IF NOT EXISTS pbox_admin_log_time ON pbox_admin_log(logged_at DESC)'
];
const auditLife=7*86400;
function adminName(env){
 return typeof env.BOX_ADMIN_USERNAME==='string'?env.BOX_ADMIN_USERNAME.normalize('NFKC').trim().toLowerCase():'';
}
function personInfo(username,isAdmin=false){
 return username?{username,...(isAdmin?{admin:true}:{})}:null;
}
function maskedNetwork(request){
 const addr=request.headers.get('CF-Connecting-IP')?.trim()||'';
 const v4=addr.split('.');
 if(v4.length===4&&v4.every(n=>/^\d{1,3}$/.test(n)&&Number(n)<=255))return v4.slice(0,3).join('.')+'.x';
 if(/^[\da-f:]+$/i.test(addr)&&addr.includes(':')){
  try{const normalized=new URL('http://['+addr+']/').hostname.slice(1,-1).toLowerCase();
   const [front,back]=normalized.split('::'),prefix=front?front.split(':'):[];
   const tail=back?back.split(':'):[];
   const expanded=back===undefined?prefix:[...prefix,...Array(8-prefix.length-tail.length).fill('0'),...tail];
   return expanded.slice(0,3).join(':')+'::/48';
  }catch{}
 }
 return '未知';
}
async function findSession(db,token){
 if(!token)return null;
 return query(db,`SELECT s.username,m.proof FROM pbox_sessions s LEFT JOIN pbox_disabled_accounts d USING(username) LEFT JOIN pbox_admin_mfa_sessions m USING(token_hash)
 WHERE s.token_hash=? AND s.expires>? AND d.username IS NULL`,await sha(token),clock()).first();
}
const deletedNameKey=async(env,name)=>hex(await peppered(env.BOX_PEPPER,'practice-box-deleted-account-v1:'+name));
async function removeAccount(db,env,owner,body){
 const name=body?.username, created=body?.createdAt;
 if(typeof name!=='string'||!name||name.length>48||name===owner||body.confirmation!==name||!Number.isSafeInteger(created))return fail('不能删除该账号，或用户名确认不正确。',400);
 const user=await query(db,'SELECT created_at FROM pbox_users WHERE username=?',name).first();
 if(!user)return fail('账号不存在或已删除。',404);
 if(user.created_at!==created)return fail('账号已变化，请刷新后再试。',409);
 const key=await deletedNameKey(env,name);
 // D1 batch is atomic. Dependent rows without ON DELETE CASCADE are removed first.
 const rows=await db.batch([
   query(db,'INSERT OR IGNORE INTO pbox_deleted_names(name_key) SELECT ? FROM pbox_users WHERE username=? AND created_at=?',key,name,created),
   query(db,'DELETE FROM pbox_rank_public_names WHERE username=?',name),
   query(db,'DELETE FROM pbox_rank_finishes WHERE username=?',name),
   query(db,'DELETE FROM pbox_rank_users WHERE username=?',name),
   query(db,'DELETE FROM pbox_v3_receipts WHERE username=?',name),
   query(db,'DELETE FROM pbox_v3_visibility WHERE username=?',name),
   query(db,'DELETE FROM pbox_v3_board WHERE username=?',name),
   query(db,'DELETE FROM pbox_admin_log WHERE username=?',name),
   query(db,'DELETE FROM pbox_disabled_accounts WHERE username=?',name),
   query(db,'DELETE FROM pbox_users WHERE username=? AND created_at=?',name,created)
 ]);
 return rows.at(-1).meta.changes===1?json({deleted:true}):fail('账号不存在或已删除。',404);
}
async function adminApi(part,request,env,db,token){
 const owner=adminName(env), who=await findSession(db,token);
 if(!owner||!await adminActive(env,who))return fail('仅管理员可访问。',403);
 if(part==='admin-list'){
   const offset=Math.min(100000,Math.max(0,Math.trunc(Number(new URL(request.url).searchParams.get('offset')))||0));
   const cutoff=clock()-auditLife;
   const [users,events]=await db.batch([
    query(db,`SELECT u.username,u.created_at,d.username IS NOT NULL AS disabled
      FROM pbox_users u LEFT JOIN pbox_disabled_accounts d USING(username)
      ORDER BY u.created_at DESC,u.username LIMIT 51 OFFSET ?`,offset),
    query(db,'SELECT username,logged_at,network FROM pbox_admin_log WHERE logged_at>=? ORDER BY logged_at DESC,id DESC LIMIT 80',cutoff)
   ]);
   return json({users:users.results.slice(0,50),more:users.results.length>50,events:events.results,owner});
 }
 const inBody=await readBody(request);
 if(part==='admin-delete')return removeAccount(db,env,owner,inBody);
 const username=inBody?.username;
 if(typeof username!=='string'||username.length>48||username===owner||typeof inBody.disabled!=='boolean')return fail('不能修改该账号。',400);
 if(!await query(db,'SELECT username FROM pbox_users WHERE username=?',username).first())return fail('账号不存在。',404);
 if(inBody.disabled){await db.batch([
    query(db,'INSERT OR IGNORE INTO pbox_disabled_accounts VALUES(?)',username),
    query(db,'DELETE FROM pbox_sessions WHERE username=?',username)
  ]);}
 else await query(db,'DELETE FROM pbox_disabled_accounts WHERE username=?',username).run();
 return json({updated:true});
}

const adminMfaSchema=[
 'CREATE TABLE IF NOT EXISTS pbox_admin_mfa_sessions (token_hash TEXT PRIMARY KEY REFERENCES pbox_sessions(token_hash) ON DELETE CASCADE, proof TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pbox_admin_mfa_steps (username TEXT PRIMARY KEY REFERENCES pbox_users(username) ON DELETE CASCADE, proof TEXT NOT NULL, step INTEGER NOT NULL)'
];
const adminLifetime=8*3600;
const base32Alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function adminSecret(env){
 const encoded=env.BOX_ADMIN_TOTP_SECRET;
 if(typeof encoded!=='string'||!(/^[A-Z2-7]{32}$/.test(encoded)))return null;
 const bytes=new Uint8Array(20);
 let acc=0,bits=0,n=0;
 for(const char of encoded){acc=(acc<<5)|base32Alphabet.indexOf(char);bits+=5;if(bits>=8){bits-=8;bytes[n++]=(acc>>>bits)&255;}}
 return bytes;
}
async function adminProof(secret,env){
 return hex(await peppered(env.BOX_PEPPER,'practice-box-admin-totp-v1:'+hex(secret)));
}
async function totpStep(secret,code,now){
 if(typeof code!=='string'||!/^[0-9]{6}$/.test(code))return null;
 const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const current=Math.floor(now/30);
 for(const step of [current,current-1,current+1]){
  const counter=new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0,BigInt(step),false);
  const mac=new DataView(await crypto.subtle.sign('HMAC',key,counter));
  const value=(mac.getUint32(mac.getUint8(mac.byteLength-1)&15)&0x7fffffff)%1000000;
  if(safeEqual(String(value).padStart(6,'0'),code))return step;
 }
 return null;
}
async function adminActive(env,row){
 if(!row?.proof||row.username!==adminName(env))return false;
 const secret=adminSecret(env);
 return !!secret&&safeEqual(row.proof,await adminProof(secret,env));
}

const cookieName='__Host-pbox_session';
const encoder=new TextEncoder(), limit=4096, iterations=100000, lifetime=60*60*24*14;
const clock=()=>Math.floor(Date.now()/1000);
const hex=(buf)=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
const unhex=(str)=>Uint8Array.from(str.match(/../g)||[],c=>parseInt(c,16));
const random=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sha=async text=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
async function peppered(pepper,text){
  const k=await crypto.subtle.importKey('raw',unhex(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return await crypto.subtle.sign('HMAC',k,encoder.encode(text));
}
const hashPassword=async(password,salt,pepper)=>{
  const key=await crypto.subtle.importKey('raw',await peppered(pepper,'pw:'+password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-512',iterations,salt:unhex(salt)},key,256));
};
const safeEqual=(a,b)=>{
  if(a.length!==b.length)return false;
  let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);
  return d===0;
};
const schema=[
  'CREATE TABLE IF NOT EXISTS pbox_users (username TEXT PRIMARY KEY, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS pbox_sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES pbox_users(username) ON DELETE CASCADE, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS pbox_sessions_expiry ON pbox_sessions(expires)',
  'CREATE TABLE IF NOT EXISTS pbox_rate (k TEXT PRIMARY KEY, bucket INTEGER NOT NULL, count INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS pbox_rate_bucket ON pbox_rate(bucket)'
];
let initialized;
const query=(db,sql,...values)=>values.length?db.prepare(sql).bind(...values):db.prepare(sql);
function json(payload,status=200,extra={}){
  return new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',...extra}});
}
// Per-isolate burst shield kept in memory, before Turnstile/SQL. The existing
// persistent D1 limits still apply to validated account credentials.
const bursts=new Map();
let sweptBucket=-1;
function burstRetry(request,kind,ceiling){
 const width=60,now=clock(),bucket=Math.floor(now/width);
 if(bucket!==sweptBucket){
   for(const [key,value] of bursts)if(value.bucket!==bucket)bursts.delete(key);
   sweptBucket=bucket;
 }
 // This header is set by Cloudflare on the deployed edge; no X-Forwarded-For fallback.
 const address=request.headers.get('CF-Connecting-IP')||'unknown';
 const key=kind+'\u0000'+address.slice(0,64);
 const prior=bursts.get(key);
 if((prior?.count??0)>=ceiling||(!prior&&bursts.size>=4096))return width-(now%width);
 bursts.set(key,{bucket,count:(prior?.count??0)+1});
 return 0;
}
const rateReply=after=>json({error:'操作过于频繁，请稍后再试。'},429,{'Retry-After':String(after)});
const fail=(error,status)=>json({error},status);
function sessionCookie(token,maxAge){
  return `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}
function readToken(request){
  const cookies=(request.headers.get('Cookie')||'').split(';');
  return cookies.map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1).match(/^[a-f0-9]{64}$/)?.[0];
}
async function limited(db, key, max, bucket){
  const row=await query(db,`INSERT INTO pbox_rate(k,bucket,count) VALUES(?,?,1) ON CONFLICT(k)
    DO UPDATE SET count=CASE WHEN bucket=excluded.bucket THEN count+1 ELSE 1 END,bucket=excluded.bucket RETURNING count`, key,bucket).first();
  return row.count>max;
}
async function readBody(request,maxBytes=limit){
  const reader=request.body?.getReader();
  if(!reader)return null;
  const dec=new TextDecoder();let bytes=0,text='';
  while(true){
    const {value,done}=await reader.read();if(done)break;
    bytes+=value.length;if(bytes>maxBytes){await reader.cancel();return null;}
    text+=dec.decode(value,{stream:true});
  }
  try{return JSON.parse(text+dec.decode());}catch{return null;}
}
function turnstileConfig(env,hostname){
  try{
    const c=JSON.parse(env.BOX_TURNSTILE||'null');
    return c?.hostname===hostname && /^[a-zA-Z0-9_-]{10,100}$/.test(c.sitekey||'')
      && /^[a-zA-Z0-9_-]{10,150}$/.test(c.secret||'') ? c : null;
  }catch{return null;}
}
async function humanCheck(c,input,part){
  if(!c)return fail('人机验证尚未配置，请稍后再试。',503);
  if(typeof input!=='string'||!input||input.length>2048)return fail('请先完成人机验证。',400);
  let result;
  try{
    const res=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({secret:c.secret,response:input}),
      signal:AbortSignal.timeout(4500)
    });
    if(!res.ok)throw new Error('verification unavailable');
    result=await res.json();
  }catch{return fail('人机验证暂时无法连接，请重试。',503);}
  if(result?.success!==true||result.hostname!==c.hostname||result.action!==part)
    return fail('人机验证未通过或已过期，请重试。',403);
  return null;
}
function sessionResult(person,c){return {person,...(c?{turnstileSitekey:c.sitekey}:{})};}
async function inviteCheck(env,input,username){
  const isAdmin=username===adminName(env);
  const expected=isAdmin?env.BOX_ADMIN_BOOTSTRAP_SHA256:env.BOX_INVITE_SHA256;
  if(!/^[a-f0-9]{64}$/.test(expected||''))return isAdmin
    ? fail('这个用户名不可注册。',409)
    : fail('注册尚未开放，请联系管理员。',503);
  const code=typeof input==='string'?input.trim():'';
  if(code.length<12||code.length>80)return fail('请输入有效的邀请码。',400);
  if(!safeEqual(await sha(code),expected))return fail('邀请码无效，请联系管理员。',403);
  return null;
}
// One bounded, versioned row per account and bank edition. No new writes on answering.
// The build embeds the browser's exact wire validator here.
// Study wire format (also compiled into the authenticated Worker).
// Only numbered banks, question numbers, numeric choices, counts and scope codes.
// Each scope uses mode, first question of the chapter and filter index, never a locale sort.
const studyBooks=[["box-learning","box-learning-1",3],["box-numeracy","box-numeracy-1",3],["demo","",12]];
const studyEdition='practice-box-sync1/'+studyBooks.map(b=>b.join('@')).join('/');
const studyModes=['seq','rand','wrong','saved','retry','short'];
const shortCell5=k=>/^[0-2]\.[sap]\.5\d{5}(?:\.|$)/.test(k);
const sameStudy=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
const uint4=(n,max=9000000000000)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const qnum4=(book,n)=>uint4(n,studyBooks[book][2])&&n>0;
function scopeValid4(book,n){
 return uint4(n,599999)&&Math.floor(n%100000/100)<=studyBooks[book][2]&&n%100<=18;
}
function validCell(k,v){
 const match=/^([0-2])\.([rifspav])\.(0|[1-9]\d{0,5})(?:\.([1-9]\d{0,2}))?$/.exec(k);
 if(!match||!Array.isArray(v))return false;
 const [,book,kind,t,sub]=match, num=Number(t), q=n=>qnum4(book,n);
 const choices=a=>a.length>0&&a.length<=10&&new Set(a).size===a.length&&a.every(x=>uint4(x,9));
 if(kind!=='a'&&sub)return false;
 if(kind==='v'){
   const [answer,first,fix,last,status,step,due,edit,miss,correct]=v;
   if(book==='2'||!q(num)||v.length!==10||!v.every(x=>uint4(x)))return false;
   const scheduled=status===2||status===3, active=scheduled||status===1;
   return status<=4&&step<=3&&due<=110000&&active===(due>0)&&
     (scheduled||step===0)&&edit>=answer&&miss<=1023&&correct<=1023;
 }
 if('rif'.includes(kind)){
   if(!q(num))return false;
   if(kind==='i')return choices(v);
   if(kind==='f')return v.length===2&&uint4(v[0],1)&&uint4(v[1]);
   return v.length===5&&uint4(v[0],1e7)&&v[0]>0&&uint4(v[1],v[0])&&uint4(v[2],1)&&uint4(v[3],1)&&uint4(v[4]);
 }
 if(!scopeValid4(book,num)||!uint4(v[0])||v[0]<1)return false;
 if(kind==='s'){
   const [gen,parent,order]=v;
   return v.length===3&&(parent===null||Array.isArray(parent)&&parent.length===2&&uint4(parent[0],2)&&scopeValid4(parent[0],parent[1]))&&
    Array.isArray(order)&&order.length>0&&order.length<=studyBooks[book][2]&&order.every(q)&&new Set(order).size===order.length;
 }
 if(kind==='p')return v.length===4&&uint4(v[1])&&q(v[2])&&(v[3]===0||q(v[3]));
 return q(Number(sub))&&uint4(v[1],1)&&uint4(v[2],1)&&(v[2]?v.length===3:choices(v.slice(3)));
}
// End study wire format
const studyLimit=256*1024;
const studySchema='CREATE TABLE IF NOT EXISTS pbox_study_v4 (username TEXT NOT NULL REFERENCES pbox_users(username) ON DELETE CASCADE, edition TEXT NOT NULL, rev INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(username,edition))';
async function studyApi(part,request,db,token){
 const person=token&&await findSession(db,token);
 if(!person)return fail('登录已过期。请重新登录原账号，再手动重试。',401);
 const {username}=person;
 const input=await readBody(request,part==='study-upload'?studyLimit:2048);
 if(!input||input.owner!==username)return fail('当前登录账号已改变。请刷新并核对账号。',403);
 if(input.edition!==studyEdition)return fail('题库版本不一致，请刷新后再操作。',409);
 const pulling=part==='study-pull', changes=input.changes;
 if(pulling){
   if(!uint4(input.after))return fail('同步版本无效。',400);
 }else{
   if(!/^[0-9a-f]{32}$/.test(input.batch)||typeof input.batch!=='string'||!Array.isArray(changes)||!changes.length||
     changes.length>5000||!changes.every(c=>Array.isArray(c)&&c.length===3&&typeof c[0]==='string'&&uint4(c[1])&&validCell(c[0],c[2]))||
     new Set(changes.map(c=>c[0])).size!==changes.length)return fail('学习记录格式有误，请保留本机记录。',400);
 }
 const row=await query(db,'SELECT rev,payload FROM pbox_study_v4 WHERE username=? AND edition=?',username,studyEdition).first();
 const rev=row?.rev||0, data=row?JSON.parse(row.payload):{cells:{},batches:[]};
 const {batches}=data;
 // Older clients only see the V4 scopes. Short rounds have a separate pull watermark.
 const cells={...data.cells,...data.shortCells,...data.reviewCells};
 if(pulling){
   if(input.after>rev)return fail('云端版本异常。请先导出本机备份。',409);
   const delta=Object.entries(cells).filter(([k,c])=>k.includes('.v.')?uint4(input.reviewAfter)&&c[0]>input.reviewAfter:shortCell5(k)?uint4(input.shortAfter)&&c[0]>input.shortAfter:c[0]>input.after);
   return json({edition:studyEdition,owner:username,rev,delta});
 }
 const digest=await sha(JSON.stringify(changes));
 const prev=batches.find(b=>b[0]===input.batch);
 const stale=()=>fail('另一台设备更新了同一项，请先点“同步云端”，核对后再上传。',409);
 if(prev&&prev[1]!==digest)return fail('该批次与上次不同，请重新同步。',409);
 const applied=[];
 // Last-seen version is per cell. A successful push never advances the pull watermark.
 // Check generations even for old devices adding an answer that the new round lacks.
 for(const [k,base,val] of changes){
   const old=cells[k],kind=k.split('.')[1];
   if((old?.[0]||0)!==base&&!sameStudy(old?.[1],val)&&kind!=='i')return stale();
   if(old&&(sameStudy(old[1],val)||kind==='i'))continue;
   if(kind==='r'&&old&&old[1][0]>val[0])return stale();
   if(kind==='s'&&old&&old[1][0]!==val[0]){
     const [b,,scope]=k.split('.');
     if(Object.entries(cells).some(([path,c])=>path.startsWith(b+'.a.'+scope+'.')&&c[0]!==input.known?.[path]))return stale();
   }
   applied.push([k,val]);
 }
 const next=applied.length?rev+1:rev;
 for(const [k,val] of applied)cells[k]=[next,val];
 for(const [k,,val] of changes){
   const [b,kind,s,id]=k.split('.');
       if(kind==='v'){
      const record=cells[b+'.r.'+s]?.[1];
      if(!record||record[4]!==val[0]||(!record[2])!==(val[4]===1))return stale();
    }
    if(kind==='a'||kind==='p'){
     const meta=cells[b+'.s.'+s]?.[1];
     if(!meta||meta[0]!==val[0]||!meta[2].includes(kind==='a'?+id:val[2]))return stale();
   }
 }
 if(applied.length){
   batches.unshift([input.batch,digest]);batches.length=Math.min(12,batches.length);
   data.shortCells||={};data.reviewCells||={};
   for(const [k] of applied)(k.includes('.v.')?data.reviewCells:shortCell5(k)?data.shortCells:data.cells)[k]=cells[k];
   const payload=JSON.stringify(data);
   if(encoder.encode(payload).length>1400000)return fail('该账号的云端记录已达容量上限。请先导出文件备份。',413);
   const write=row?query(db,'UPDATE pbox_study_v4 SET payload=?,rev=? WHERE username=? AND edition=? AND rev=?',payload,next,username,studyEdition,rev)
      :query(db,'INSERT OR IGNORE INTO pbox_study_v4(username,edition,rev,payload) VALUES(?,?,?,?)',username,studyEdition,next,payload);
   if(!(await write.run()).meta.changes)return stale();
 }
 return json({edition:studyEdition,owner:username,batch:input.batch,rev:next,accepted:changes.map(([k])=>cells[k][0]),
  first:changes.filter(([k,,v])=>k.includes('.i.')&&!sameStudy(cells[k][1],v)).map(([k])=>[k,cells[k][1]])});
}

async function initializeAccount(db){
 if(!initialized)initialized=db.batch([...schema,...rankingSchema,...adminSchema,...adminMfaSchema,
   ...recoveryTables,...boardTables,studySchema].map(sql=>query(db,sql))).then(()=>true).catch(e=>{initialized=undefined;throw e;});
 await initialized;
}
async function route(request,env,ctx,url){
  const verb=request.method;
  const part=url.pathname.slice('/api/account/'.length);
  if(!['session','recover','renew-code','register','login','admin-login','logout','rank-board','rank-join','rank-hide','rank-finish','admin-list','admin-account','admin-delete','study-upload','study-pull'].includes(part))return fail('未找到接口。',404);
  if(verb!==(['session','rank-board','admin-list'].includes(part)?'GET':'POST'))return fail('不支持该请求方式。',405);
  if(verb==='POST' && (request.headers.get('Origin')!==url.origin || !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')))return fail('请从当前网站操作。',403);
  const origin=request.headers.get('Origin'), site=request.headers.get('Sec-Fetch-Site');
  if((origin&&origin!==url.origin)||site==='cross-site'||site==='same-site')return fail('请从当前网站操作。',403);
  if(verb==='POST'){
    const bytes=request.headers.get('Content-Length');
    if(bytes!==null&&(!/^\d+$/.test(bytes)||Number(bytes)>(part==='study-upload'?studyLimit:part==='rank-finish'?48*1024:limit)))return fail('请求内容太大。',413);
  }
  const token=readToken(request);
  if(part.startsWith('rank-')&&!token)return fail('登录后才能查看题库排名。',401);
  const db=env.BOX_ACCOUNTS;
  if(!db||!/^[a-f0-9]{64}$/.test(env.BOX_PEPPER||''))return fail('账号服务尚未连接。',503);
  const now=clock(), pepper=env.BOX_PEPPER;
  if(part==='session'&&!token)return json(sessionResult(null,turnstileConfig(env,url.hostname)));
  const kind=part.startsWith('study-')?'study':part==='recover'||part==='renew-code'||part==='login'||part==='admin-login'||part==='register'?'auth':part==='rank-finish'?'finish':part.startsWith('rank-')?'rank':'session';
  const budget=kind==='study'?32:kind==='auth'?45:kind==='finish'?15:kind==='rank'?100:120;
  const after=burstRetry(request,kind,budget);
  if(after)return rateReply(after);
  await initializeAccount(db);
  if(part.startsWith('study-'))return studyApi(part,request,db,token);
  if(part==='renew-code')return renewCode(db,env,request,token);
  if(part==='admin-list'||part==='admin-account'||part==='admin-delete')return adminApi(part,request,env,db,token);
  if(part.startsWith('rank-')){
    const who=await findSession(db,token);
    return ranking(part,request,db,url,who?.username,now);
  }
  if(part==='session'){
    const human=turnstileConfig(env,url.hostname);
    const row=await findSession(db,token);
    return json(sessionResult(row?{...personInfo(row.username,await adminActive(env,row)),canRecover:canRecover(env,row.username)}:null,human),200,row?{}:{'Set-Cookie':sessionCookie('',0)});
  }
  if(part==='logout'){
    if(token)await query(db,'DELETE FROM pbox_sessions WHERE token_hash=?',await sha(token)).run();
    return json({person:null},200,{'Set-Cookie':sessionCookie('',0)});
  }
  const input=await readBody(request), username=typeof input?.username==='string'?input.username.normalize('NFKC').trim().toLowerCase():'', password=typeof input?.password==='string'?input.password:'';
  const elevate=part==='admin-login';
  const mfaSecret=elevate?adminSecret(env):null;
  if(elevate&&!mfaSecret)return fail('管理员动态码尚未绑定，请联系站点所有者。',503);
  if(!((part==='login'||part==='recover'||elevate)&&/^[a-z0-9_]{3,24}$/.test(username))&&(!/^[a-z0-9_\p{Script=Han}·-]+$/u.test(username)||[...username].length<2||[...username].length>24||!/[a-z0-9\p{Script=Han}]/u.test(username))||!password||password.length>128||((part==='register'||part==='recover')&&[...password].length<12))return fail('请检查用户名和密码格式。',400);
  const challenge=await humanCheck(turnstileConfig(env,url.hostname),input?.challengeToken,part);
  if(challenge)return challenge;
  const net=hex(await peppered(pepper,'net:'+Math.floor(now/900)+':'+(request.headers.get('CF-Connecting-IP')||'unknown')));
  const bucket=Math.floor(now/900);
  if(await limited(db,'net:'+part+':'+net,part==='register'?8:30,bucket)||(part!=='recover'&&await limited(db,'tuple:'+part+':'+net+':'+username,6,bucket)))return rateReply(900-(now%900));
  if(part==='register'){
    const invalidInvite=await inviteCheck(env,input?.invite,username);
    if(invalidInvite)return invalidInvite;
  }
  if(ctx&&Math.random()<.08)ctx.waitUntil(db.batch([
    query(db,'DELETE FROM pbox_sessions WHERE expires<=?',now),query(db,'DELETE FROM pbox_rate WHERE bucket<?',bucket-4),query(db,'DELETE FROM pbox_v3_attempts WHERE last_at<?',now-3600)
  ]).catch(()=>{}));
  if(part==='recover')return resetWithCode(db,env,username,input,now);
  let issued=null;
  const existing=await query(db,'SELECT username,salt,password_hash FROM pbox_users WHERE username=?',username).first();
  if(part==='register'){
    const deletedKey=await deletedNameKey(env,username);
    if(existing||await query(db,'SELECT 1 FROM pbox_deleted_names WHERE name_key=?',deletedKey).first())return fail('该用户名不可用。',409);
    const salt=random(16), hash=await hashPassword(password,salt,pepper);
    if(canRecover(env,username))issued=await newCode(env,username);
    const ops=[query(db,'INSERT OR IGNORE INTO pbox_users SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM pbox_deleted_names WHERE name_key=?)',username,salt,hash,now,deletedKey)];
    if(issued)ops.push(query(db,`INSERT INTO pbox_v3_recovery
       SELECT username,?,? FROM pbox_users WHERE username=? AND salt=?`,issued.digest,now,username,salt));
    const [added]=await db.batch(ops);
    if(!added.meta.changes)return fail('这个用户名已被使用。',409);
  }else{
    const candidate=await hashPassword(password,existing?.salt??'7a2f15cb8d0f6c31b9e4017a6d2e3950',pepper);
    if(!existing||!safeEqual(candidate,existing.password_hash))return fail('用户名或密码不正确。',401);
    if(await query(db,'SELECT username FROM pbox_disabled_accounts WHERE username=?',username).first())return fail('账号已停用，请联系管理员。',403);
  }
  let proof=null;
  if(elevate){
    const invalid=()=>fail('管理员账号、密码或动态码不正确，或动态码已使用。',401);
    if(username!==adminName(env))return invalid();
    if(await limited(db,'admin-otp:'+username,12,bucket))return rateReply(900-(now%900));
    const step=await totpStep(mfaSecret,input?.otp,clock());
    if(step===null)return invalid();
    proof=await adminProof(mfaSecret,env);
    const claim=await query(db,`INSERT INTO pbox_admin_mfa_steps VALUES(?,?,?) ON CONFLICT(username)
      DO UPDATE SET proof=excluded.proof,step=excluded.step
      WHERE proof<>excluded.proof OR excluded.step>step RETURNING step`,username,proof,step).first();
    if(!claim)return invalid();
  }
  const ttl=proof?adminLifetime:lifetime;
  const next=random(32), nextHash=await sha(next), ops=[part==='register'?query(db,'INSERT INTO pbox_sessions VALUES(?,?,?)',nextHash,username,now+ttl):
    query(db,'INSERT INTO pbox_sessions SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM pbox_users WHERE username=? AND salt=?)',nextHash,username,now+ttl,username,existing.salt)];
  if(proof)ops.push(query(db,'INSERT INTO pbox_admin_mfa_sessions SELECT ?,? WHERE EXISTS(SELECT 1 FROM pbox_sessions WHERE token_hash=?)',nextHash,proof,nextHash));
  if(token)ops.unshift(query(db,'DELETE FROM pbox_sessions WHERE token_hash=?',await sha(token)));
  if(part==='register'&&input.publicRanking===true){
    ops.push(query(db,'INSERT INTO pbox_rank_users VALUES(?,?,1)',username,'同学·'+random(5).toUpperCase()));
    ops.push(query(db,'INSERT INTO pbox_rank_public_names(username) VALUES(?)',username));
  }
  ops.push(query(db,'DELETE FROM pbox_admin_log WHERE logged_at<?',now-auditLife));
  ops.push(query(db,'INSERT INTO pbox_admin_log(username,logged_at,network) VALUES(?,?,?)',username,now,maskedNetwork(request)));
  const results=await db.batch(ops);
  if(results[token?1:0].meta.changes!==1)return fail('账号状态已更新，请重新登录。',401);
  return json({person:{...personInfo(username,!!proof),canRecover:canRecover(env,username)},...(issued?{recoveryCode:issued.code}:{})},part==='register'?201:200,{'Set-Cookie':sessionCookie(next,ttl)});
}
function protectedHeaders(csp){
 return {'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()',...(csp?{'Content-Security-Policy':csp}:{})};
}
async function verifiedSession(env,request){
 const token=readToken(request),db=env.BOX_ACCOUNTS;
 if(!token||!db||!/^[a-f0-9]{64}$/.test(env.BOX_PEPPER||''))return null;
 if(burstRetry(request,'page',160))return null;
 await initializeAccount(db);
 return findSession(db,token);
}
async function serveProtected(request,env,url){
 const page=['/','/index','/index.html'].includes(url.pathname);
 const admin=url.pathname==='/admin';
 const illustration=/^\/media\/[a-z0-9-]{2,44}\.webp$/.test(url.pathname);
 if(!page&&!illustration&&!admin)return fail('未找到页面。',404);
 if(!['GET','HEAD'].includes(request.method))return fail('不支持该请求方式。',405);
 let signed=null;
 try{signed=await verifiedSession(env,request);}catch{/* Fail closed. */}
 if(admin&&!await adminActive(env,signed))return fail('仅管理员可访问。',403);
 if(page||admin){
   const study=signed&&url.searchParams.get('admin')!=='1';
   const body=admin?appAdminHtml:study?appPrivateHtml:appLoginHtml;
   return new Response(request.method==='HEAD'?null:body,{headers:{...protectedHeaders(admin?appAdminCsp:study?appPrivateCsp:appLoginCsp),'Content-Type':'text/html; charset=utf-8'}});
 }
 if(!signed)return fail('登录后才能查看题图。',401);
 const result=await env.ASSETS.fetch(request);
 const headers=new Headers(result.headers);
 for(const [name,value] of Object.entries(protectedHeaders()))headers.set(name,value);
 return new Response(result.body,{status:result.status,headers});
}
export default {async fetch(request,env,ctx){
 const url=new URL(request.url);
 try{
   return url.pathname.startsWith('/api/account/')?await route(request,env,ctx,url):await serveProtected(request,env,url);
 }catch(e){console.error('Practice Box account operation failed',e?.name);return fail('服务暂不可用，请稍后再试。',503);}
}};
