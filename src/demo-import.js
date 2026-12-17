// This script is included only in the offline / no-login demo.
function parsePracticeBoxBank(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  const hasText = (x,max) => typeof x==='string' && !!x.trim() && x.trim().length<=max;
  if (!hasText(data?.name,60)) throw Error('请填写 1–60 字的题库名称 name。');
  if (!Array.isArray(data.questions) || data.questions.length<1 || data.questions.length>400)
    throw Error('questions 需要包含 1–400 道题。');
  const questions=data.questions.map((q,i)=>{
    const check=(test,message)=>{if(!test)throw Error('第 '+(i+1)+' 题：'+message);};
    check(hasText(q?.prompt,4000),'题干 prompt 不能为空，最多 4000 字。');
    check(q.topic==null||hasText(q.topic,60),'章节 topic 最多 60 字。');
    check(q.explanation==null||typeof q.explanation==='string'&&q.explanation.length<=4000,'解析 explanation 最多 4000 字。');
    check(q.type==null||q.type==='判断'||q.type==='简答','客观题不填 type，其他题型只填「判断」或「简答」。');
    const row={topic:q.topic||'未分类',prompt:q.prompt,explanation:q.explanation||''};
    if (q.type==='简答'){
      check(Array.isArray(q.modelAnswer)&&q.modelAnswer.length>=1&&q.modelAnswer.length<=12&&
        q.modelAnswer.every(x=>hasText(x,1200)),'modelAnswer 应是 1–12 条文本。');
      return {...row,type:'简答',modelAnswer:q.modelAnswer};
    }
    check(Array.isArray(q.options)&&q.options.length>=2&&q.options.length<=10&&
      q.options.every(x=>hasText(x,1200)),'options 应是 2–10 个非空选项。');
    const values=Array.isArray(q.answer)?q.answer:[q.answer];
    const letters='ABCDEFGHIJ'.slice(0,q.options.length);
    check(values.length>0&&values.every(x=>typeof x==='string'&&/^[A-J]$/.test(x)&&letters.includes(x))&&
      new Set(values).size===values.length,'answer 必须是有效选项字母，且不能重复。');
    if(q.type==='判断')check(q.options.length===2&&values.length===1,'判断题需要两个选项和一个答案。');
    return {...row,...(q.type?{type:q.type}:{}),options:q.options,answer:q.answer};
  });
  return {name:data.name,questions};
}
if (typeof document!=='undefined'){
 const input=document.getElementById('box-import-file');
 const status=document.getElementById('box-import-status');
 // No credentials, remote requests, or HTML from the imported file.
 input?.addEventListener('change',async ()=>{
  const file=input.files?.[0];
  input.value='';
  if (!file)return;
  status.textContent='';
  try {
    if(file.size>262144)throw Error('题库文件须小于或等于 256 KB。');
    const raw=parsePracticeBoxBank(await file.text());
    const id='local-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
    const imported=normalizeBank(raw,id);
    state.banks.push(imported);
    if(!saveState({quiet:true})){
      state.banks.pop();
      throw Error('浏览器未能保存题库；原有记录没有改动。');
    }
    chooseBank(id);
    if(view!=='bank')navigate('bank');
    status.textContent='已添加「'+imported.name+'」：'+imported.questions.length+' 道题，原题库仍保留。';
  } catch(e) {
    status.textContent='导入失败：'+(e instanceof SyntaxError?'文件不是有效的 JSON。':e.message);
  }
 });
 document.getElementById('box-download-template')?.addEventListener('click',()=>{
  const blob=new Blob([boxTemplateText],{type:'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='question-bank.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
 });
}
