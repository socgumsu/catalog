"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const code = fs.readFileSync("assets/social.js","utf8");
const part = (start,end) => code.slice(code.indexOf("function "+start+"("),code.indexOf("function "+end+"(",code.indexOf("function "+start+"(")));
async function progress(enabled, jump, changeUser) {
  let now=0, events={}, updates=0, reads=0, notices=0;
  const state={user:{uid:"owner"}}, data={numberIds:["n"]};
  if (enabled) data.autoRemove=true;
  const ctx={state, views:[], fdoc:id=>id, performance:{now:()=>now}, document:{addEventListener:(k,fn)=>events[k]=fn},
    fb:{db:{},f:{arrayRemove:id=>id, runTransaction:(_,fn)=>fn({
      get:async ref=>{assert.equal(ref,"watchLater/owner"); reads++; return {data:()=>data};},
      update:(ref,v)=>{assert.equal(v.numberIds,"n");updates++;}
    })}}};
  vm.runInNewContext(part("laterRef","panelPlaylists"),ctx);
  ctx.laterProgress("n",()=>notices++);
  for(let i=0;i<=100;i++){
    now+=1000;
    if(changeUser && i===60){state.user.uid="other";ctx.views.forEach(fn=>fn());}
    events["sg:playback"]({detail:{id:"n",time:300+i+(jump&&i>15?60:0),start:300,end:400}});
    if(i<80) assert.equal(reads,0);
    if(!jump && !changeUser && i===80) assert.equal(reads,1);
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(updates,enabled&&!jump&&!changeUser?1:0);
  assert.equal(notices,updates);
}
async function pages(){
  const source=Array.from({length:33},(_,i)=>({id:String(i),...(i<13?{likeCount:i%4}: {})}));
  let calls=0;
  const ctx={sortMode:"top",state:{admin:false},nid:"n",fcol:()=>false,fb:{f:{
    query:(q,...criteria)=>q||criteria.includes("likeCount"),where:()=>null,orderBy:x=>x
  }},orderedPage:async (ranked,field,dir,top,after,limit)=>{
    assert.ok(++calls<=2 && limit<=5);
    const rows=ranked?source.filter(c=>c.likeCount>0).sort((a,b)=>b.likeCount-a.likeCount):source;
    const pos=after?after.pos:0,list=rows.slice(pos,pos+limit);
    return {list,cursor:list.length?{pos:pos+list.length}:null};
  }};
  vm.runInNewContext(part("docToComment","loadComments"),ctx);
  const all=[];let cursor=null,steps=0;
  do {calls=0;const p=await ctx.fetchPage(5,cursor);all.push(...p.list);cursor=p.cursor;assert.ok(++steps<15);}while(cursor);
  assert.deepEqual(all,source.slice().sort((a,b)=>(b.likeCount||0)-(a.likeCount||0)));
}
(async()=>{await pages();await progress(false);await progress(true);await progress(true,true);await progress(true,false,true);console.log("OK");})().catch(err=>{console.error(err);process.exitCode=1;});
