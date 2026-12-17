import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const practice=read('../src/practice.html');
const worker=read('../src/worker.template.mjs');
const block=(s,start,end)=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
const logic=block(practice,'const day6=','// Each list keeps its own filters.');
const setup=`
const q={id:'q1',answer:[0],options:['Correct','Incorrect'],explanation:'First paragraph\\n\\nSecond paragraph'};
const b={id:'box-learning',records:{},questions:[q],favorites:{},review6:{}};
const state={banks:[b]}, pref5={focus:false};
const round={answers:{},lastSubmitted:'q1'};
let view='practice',showSummary=false,justSubmitted=round,lessMotion=false;
const bank=()=>b,session=()=>round,studyNum=()=>1,chapterOf=()=>'',icon=()=>'',now4=()=>Date.now();
const getQuestion=()=>q,stopAuto5=()=>{},saveState=()=>true,drawIcon=s=>'<svg>'+s+'</svg>';
const sameStudy=(a,b)=>JSON.stringify(a)===JSON.stringify(b),refresh6=()=>{},announce=()=>{};
let undo; const at=Date.now();
function answer(i,correct){
 const old=b.records.q1;
 round.lastAt=at+i;
 round.answers.q1={correct,selected:[correct?0:1]};
 b.records.q1={attempts:(old?.attempts||0)+1,correct:(old?.correct||0)+Number(correct),last:correct,changed4:round.lastAt};
 record6(round,'q1',old);
}
`;
vm.runInNewContext(setup+logic+`
refreshMarks6=()=>{}; offer6=(message,f)=>{undo=f};
answer(1,true);
const panel=()=>markPanel6(q,round.answers.q1);
assert.equal(info6(b,q)[4],4);
assert.equal(due6().length,0);
assert.match(panel(),/data-mark="guess"[^>]*><svg/);
confidence6('guess');
assert.equal(info6(b,q)[4],3);
assert.equal(due6()[0].guess,true);
assert.equal(b.records.q1.correct,1);
undo();
assert.equal(info6(b,q)[4],4);
assert.equal(due6().length,0);
answer(2,false);
assert.equal(panel(),'');
assert.equal(due6()[0].v[4],1);
answer(3,true);
assert.equal(due6().length,0);
assert.equal(rows6()[0].fixed,true);
assert.equal(rows6()[0].v[3],at+2);
`,{assert});

const compare=block(practice,'function answerCompare(','function questionPanel(');
const from=practice.indexOf('function questionPanel(');
const body=block(practice.slice(from),'  const feedback = result ?','  const saved = Boolean');
const question={options:['First choice','Second choice'],answer:[0],explanation:'First paragraph\n\nSecond paragraph'};
const result={correct:false,selected:[1]};
const output=vm.runInNewContext(compare+body+'feedback',{question,result,letters:'AB',escapeHTML:s=>s,markPanel6:()=>'',questionSource:()=>''});
assert.match(output,/<div class="your-answer">/);
assert.match(output,/<div class="right-answer">/);
assert.match(output,/<p>First paragraph<\/p><p>Second paragraph<\/p>/);
assert.doesNotMatch(output,/answer-fold|study-note-seal/);

const validation=block(worker,'const studyBooks=','async function studyApi(');
vm.runInNewContext(validation+`
const stamp=1766000000000;
assert.ok(validCell('0.v.1',[stamp,0,0,0,3,0,20555,stamp+1,0,0]));
assert.ok(validCell('0.v.1',[stamp,0,0,0,4,0,0,stamp,0,0]));
assert.equal(validCell('0.v.1',[stamp,0,0,0,4,0,20555,stamp,0,0]),false);
assert.equal(validCell('2.v.1',[stamp,0,0,0,3,0,20555,stamp,0,0]),false);
assert.equal(validCell('0.v.999',[stamp,0,0,0,3,0,20555,stamp,0,0]),false);
`,{assert});
console.log('PASS: review queue, guessed state, correction, answer cards and review-cell validation.');
