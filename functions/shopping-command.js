// Pure, fail-closed family transaction planner for shoppingCommand.
// This module is independent of Firebase transport; production uses Admin SDK transaction,
// local tests also exercise the same planner against real RTDB emulator using ETag CAS.
"use strict";
const { createHash } = require("node:crypto");
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const key = s => typeof s === "string" && ID.test(s) && !["__proto__", "prototype", "constructor"].includes(s);
const own = (o,k) => o != null && Object.hasOwn(o,k);
const obj = x => x !== null && typeof x === "object" && !Array.isArray(x);
const receiptAge = 100 * 864e5;
class CommandError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const reject = (code,message) => { throw new CommandError(code,message); };
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
// Expected projection includes legacy identity and confirmation-relevant metadata.
// v1 mutations replace revision even when status returns to the same value.
function projection(row) {
  return [row.shoppingRevision ?? null, row.status ?? null, row.claimedBy ?? null,
    row.claimedAt ?? null, row.completedBy ?? null, row.completedAt ?? null,
    row.requestedBy ?? null, row.requestedAt ?? null, row.name ?? null,
    row.diff ?? null, row.urgent ?? null, row.assignedTo ?? null];
}
function normalize(input) {
  if (!obj(input) || Object.keys(input).sort().join(",") !== "allowOther,expected,familyId,id,kind,opId" ||
      !key(input.familyId) || !key(input.id) || typeof input.opId !== "string" || !UUID.test(input.opId) ||
      !["claim","unclaim","complete","reopen","delete"].includes(input.kind) ||
      typeof input.allowOther !== "boolean" || (input.allowOther && input.kind !== "complete") ||
      !Array.isArray(input.expected) || input.expected.length !== 12 ||
      input.expected.some(x => x !== null && !["string","number","boolean"].includes(typeof x) ||
        typeof x === "string" && x.length > 512 ||
        typeof x === "number" && !Number.isSafeInteger(x))) {
    reject("invalid-argument","INVALID_COMMAND");
  }
  return { familyId: input.familyId, id: input.id, kind: input.kind, opId: input.opId,
    allowOther: input.allowOther, expected: [...input.expected] };
}
function map(parent,k) {
  if (parent[k] == null) parent[k] = {};
  if (!obj(parent[k])) reject("failed-precondition","INVALID_RECORD");
  return parent[k];
}
function readCount(node,k) {
  const v = node[k] ?? 0;
  if (!Number.isSafeInteger(v) || v < 0) reject("failed-precondition","INVALID_COUNTER");
  return v;
}
function inc(node,k,delta) {
  const v = Math.max(0,readCount(node,k)+delta);
  if (!Number.isSafeInteger(v)) reject("failed-precondition","INVALID_COUNTER");
  node[k]=v;
}
function stat(f,uid,field,delta,at) {
  if (!key(uid)) reject("failed-precondition","INVALID_ACTOR");
  const item=map(map(f,"stats"),uid); inc(item,field,delta);
  if (delta>0) item.lastActiveAt=at;
}
function pts(row) {return (row.diff==="extreme"?3:row.diff==="hard"?2:1)+(row.urgent===true?1:0);}
function weeklyKey(at) {
  const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(at));
  const v=k=>Number(p.find(x=>x.type===k).value);
  const d=new Date(Date.UTC(v("year"),v("month")-1,v("day")));
  d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7)+3);
  const first=new Date(Date.UTC(d.getUTCFullYear(),0,4));
  first.setUTCDate(first.getUTCDate()-((first.getUTCDay()+6)%7)+3);
  return d.getUTCFullYear()+"-W"+String(1+Math.round((d-first)/6048e5)).padStart(2,"0");
}
function point(f,uid,delta){inc(map(f,"points"),uid,delta);}
function addWeekly(f,uid,week,urgent,at) {
  const w=map(map(map(f,"weekly"),week),uid);
  inc(w,"completed",1);
  if(urgent)inc(w,"urgentCompleted",1);
  const awards=map(w,"awards"), earned=[];
  for(const [id,metric,target,bonus,title] of [
    ["complete3","completed",3,3,"おつかいを3回完了する"],
    ["urgent1","urgentCompleted",1,2,"急ぎのおつかいを1回完了する"]
  ]) {
    if(readCount(w,metric)>=target && !own(awards,id)){
      awards[id]=at;point(f,uid,bonus);earned.push({id,bonus,title});
    }
  }
  return earned;
}
function undoWeekly(f,c){
  // Archive may have dropped the original week. Never subtract the current week's progress.
  const w=f.weekly?.[c.week]?.[c.uid];
  if(w!=null){
    if(!obj(w))reject("failed-precondition","INVALID_COUNTER");
    inc(w,"completed",-1);
    if(c.urgent)inc(w,"urgentCompleted",-1);
  }
}
function plan(family,uid,raw,at=Date.now()){
  const cmd=normalize(raw);
  if(!key(uid))reject("unauthenticated","AUTH_REQUIRED");
  if(!obj(family)||!own(family.members,uid)||!obj(family.members[uid]))reject("permission-denied","FAMILY_FORBIDDEN");
  if(!Number.isSafeInteger(at)||at<1)reject("internal","INVALID_CLOCK");
  const f=structuredClone(family), ops=map(f,"shoppingOps"), fp=hash([uid,cmd]);
  if(own(ops,cmd.opId)) {
    const old=ops[cmd.opId];
    if(!obj(old)||old.fp!==fp||old.uid!==uid)reject("already-exists","OP_ID_REUSED");
    return {replay:true,receipt:{opId:cmd.opId,status:old.status,revision:old.revision},awards:[]};
  }
  const row=own(f.requests,cmd.id)?f.requests[cmd.id]:null;
  if(!obj(row)||JSON.stringify(projection(row))!==JSON.stringify(cmd.expected))reject("failed-precondition","STALE_STATE");
  if(typeof row.name!=="string"||!row.name || !["open","claimed","done"].includes(row.status))reject("failed-precondition","INVALID_REQUEST");
  const expected={claim:"open",unclaim:"claimed",complete:"claimed",reopen:"done"};
  if(cmd.kind!=="delete" && row.status!==expected[cmd.kind])reject("failed-precondition","STALE_STATE");
  if(cmd.kind==="unclaim"&&row.claimedBy!==uid)reject("permission-denied","NOT_CLAIMANT");
  if(cmd.kind==="complete"&&(!key(row.claimedBy)||row.claimedBy!==uid&&!cmd.allowOther))reject("failed-precondition","CONFIRM_OTHER");
  if(cmd.kind==="delete"&&row.requestedBy!==uid)reject("permission-denied","NOT_REQUESTER");
  let status, awards=[];
  if(cmd.kind==="claim"){
    Object.assign(row,{status:"claimed",claimedBy:uid,claimedAt:at});
    stat(f,uid,"claimedCount",1,at);
  }else if(cmd.kind==="complete"){
    const week=weeklyKey(at), p=pts(row);
    Object.assign(row,{status:"done",completedBy:uid,completedAt:at,
      shoppingCompletion:{opId:cmd.opId,uid,week,points:p,urgent:row.urgent===true}});
    stat(f,uid,"completedCount",1,at);
    if(f.stocks!=null&&!obj(f.stocks))reject("failed-precondition","INVALID_STOCK");
    for(const s of Object.values(f.stocks||{})){
      if(obj(s)&&s.name===row.name&&["low","out"].includes(s.level)){
        Object.assign(s,{level:"ok",updatedBy:uid,updatedAt:at,lastFilledAt:at});
      }
    }
    point(f,uid,p);
    awards=addWeekly(f,uid,week,row.urgent===true,at);
  }else if(cmd.kind==="reopen"||cmd.kind==="unclaim"){
    if(cmd.kind==="reopen"){
      const c=row.shoppingCompletion, done=c&&ops[c.opId];
      if(!obj(c)||!obj(done)||done.kind!=="complete"||done.id!==cmd.id||
        done.uid!==c.uid||row.completedBy!==c.uid||c.opId!==row.shoppingRevision||
        !key(c.uid)||!Number.isSafeInteger(c.points)||c.points<1||c.points>4||
        typeof c.week!=="string"||!/^\d{4}-W\d{2}$/.test(c.week))reject("failed-precondition","LEGACY_RECONCILE");
      stat(f,c.uid,"completedCount",-1,at);point(f,c.uid,-c.points);undoWeekly(f,c);
    }
    row.status="open";
    for(const k of ["claimedBy","claimedAt","completedBy","completedAt","shoppingCompletion"])delete row[k];
    // Physical stock is not undone merely because a record was reopened.
  }else {
    // Preserve existing explicit-delete semantics: deleting history does not refund purchased goods/points.
    delete f.requests[cmd.id];status="deleted";
  }
  if(cmd.kind!=="delete"){
    Object.assign(row,{shoppingRevision:cmd.opId,shoppingMutation:"atomic-v1"});
    status=row.status;
  }
  // Retain receipts through the 90-day archive window; never prune a live completion's
  // original receipt. Expired operations cannot repeat because row revisions changed.
  const live=new Set(Object.values(f.requests||{}).map(r=>r?.shoppingCompletion?.opId).filter(Boolean));
  for(const [id,r] of Object.entries(ops)){
    if(obj(r)&&Number.isSafeInteger(r.at)&&r.at<at-receiptAge&&!live.has(id))delete ops[id];
  }
  if(Object.keys(ops).length>=20000)reject("resource-exhausted","RECEIPT_CAPACITY");
  ops[cmd.opId]={fp,uid,id:cmd.id,kind:cmd.kind,status,revision:cmd.opId,at};
  return {next:f,replay:false,receipt:{opId:cmd.opId,status,revision:cmd.opId},awards};
}
// Admin SDK transaction wrapper. All writes (including receipt) happen in one committed family node.
// No network side effect is performed from the retried transaction callback.
async function withTransactionData(ref,run){
  // Keep the SDK subscription live through the transaction. A one-shot read can
  // unsubscribe before the callback runs, so the callback sees a cold null.
  let listener;
  try {
    await new Promise((resolve,reject)=>{listener=ref.on("value",resolve,reject);});
    return await run();
  } finally {
    if(listener)ref.off("value",listener);
  }
}
async function transact(ref,uid,raw,at=Date.now()){
  const cmd=normalize(raw);
  return withTransactionData(ref,async()=>{
    let outcome, problem;
    const result=await ref.transaction(family=>{
      outcome=undefined;problem=undefined;
      try {outcome=plan(family,uid,cmd,at);return outcome.replay?undefined:outcome.next;}
      catch(e){problem=e;return undefined;}
    },undefined,false);
    if(problem)throw problem;
    if(!outcome||(!outcome.replay&&!result.committed))reject("aborted","CONTENTION_RETRY");
    return outcome;
  });
}
// The scheduler must re-check current status/age inside the same family transaction.
function planArchive(family,cutoff){
  if(!obj(family)) return undefined;
  const f=structuredClone(family);
  let moved=0,changed=false;
  for(const [rid,row] of Object.entries(f.requests||{})){
    if(!obj(row)||row.status!=="done"||!Number.isSafeInteger(row.completedAt)||row.completedAt<1||row.completedAt>=cutoff)continue;
    // Never overwrite existing archive data if a malformed/reused ID is encountered.
    if(own(f.archive?.requests,rid)||own(f.archive?.comments,rid))continue;
    map(map(f,"archive"),"requests")[rid]=row;
    delete f.requests[rid];
    if(own(f.comments,rid)){
      map(map(f,"archive"),"comments")[rid]=f.comments[rid];delete f.comments[rid];
    }
    moved++;changed=true;
  }
  const weeks=Object.keys(f.weekly||{}).sort().reverse();
  for(const old of weeks.slice(5)){delete f.weekly[old];changed=true;}
  return changed?{next:f,moved}:undefined;
}
async function archiveFamily(ref,cutoff){
  return withTransactionData(ref,async()=>{
    let outcome;
    const result=await ref.transaction(family=>{
      outcome=planArchive(family,cutoff);
      return outcome?.next;
    },undefined,false);
    return result.committed?outcome?.moved||0:0;
  });
}
module.exports={CommandError,key,projection,normalize,plan,transact,weeklyKey,planArchive,archiveFamily};
