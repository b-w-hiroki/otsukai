"use strict";
// Local-only audit: direct trigger handler invocation, not Functions Emulator dispatch.
// No real account, no FCM, no mail. Legacy and new events must not mutate
// points/weekly; delayed legacy events must be logged for manual reconciliation.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const vm = require("node:vm");
const project = "demo-otsukai-release-check";
const dbHost = "127.0.0.1:9100", authHost = "127.0.0.1:9199";
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== dbHost ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== authHost ||
    process.env.GCLOUD_PROJECT !== project) throw Error("demo emulator only");
process.env.FIREBASE_CONFIG = JSON.stringify({
  projectId: project, databaseURL: "http://" + dbHost + "/?ns=" + project + "-default-rtdb"
});
const filename = path.resolve("candidate/functions/index.js");
const req = createRequire(filename);
const admin = req("firebase-admin");
const shopping = req("./shopping-command");
const moduleObj={ exports:{} };
// Execute exact index source with real Functions SDK and Admin SDK.
// Missing, unused email dependency is replaced by a fail-closed stub.
const guardedRequire = name => name === "nodemailer"
  ? { createTransport(){ throw Error("mail prohibited in QA"); } } : req(name);
vm.runInThisContext(require("node:module").wrap(readFileSync(filename,"utf8")), {filename})(
  moduleObj.exports, guardedRequire, moduleObj, filename, path.dirname(filename)
);
const trigger = moduleObj.exports.awardPoints.run;
assert.equal(typeof trigger, "function");
admin.messaging().sendEachForMulticast = async () => { throw Error("FCM prohibited in QA"); };
const db=admin.database(), familyId="qa-cutover-event";
const ref=db.ref("families/"+familyId);
const value=async r=>(await r.once("value")).val();
const now=Date.now();
const row={name:"卵",status:"claimed",requestedBy:"alice",requestedAt:now-1000,claimedBy:"bob",claimedAt:now-500};
const ev=(before,after,id="egg",eventId=randomUUID())=>trigger({before:{val:()=>before},after:{val:()=>after}},{params:{familyId,requestId:id},eventId,timestamp:new Date(now).toISOString()});
const cmd=(id,kind,r)=>({familyId,id,kind,expected:shopping.projection(r),allowOther:false,opId:randomUUID()});
const timer=setTimeout(()=>{console.error("INCOMPLETE: audit timed out");process.exit(2)},45000);
(async()=>{
try {
  await ref.set({members:{alice:{role:"admin"},bob:{role:"member"}},requests:{egg:row},stocks:{egg:{name:"卵",level:"out"}}});
  await shopping.transact(ref,"bob",cmd("egg","complete",row),now);
  const done=await value(ref);
  assert.equal(done.points.bob,1);
  const atomicEvent=randomUUID();
  await ev(row,done.requests.egg,"egg",atomicEvent);
  await ev(row,done.requests.egg,"egg",atomicEvent);
  assert.deepEqual(await value(ref),done);
  console.log("PASS duplicate atomic completion event: no extra points/weekly");

  // Real RTDB stays unchanged even though a prior event (same ID twice)
  // would have granted or subtracted points on the old handler.
  const oldDone={...row,status:"done",completedAt:now-800,completedBy:"bob"};
  const oldOpen={...row,status:"open"};
  const lateId=randomUUID(), undoId=randomUUID();
  const audit=[], originalWarn=console.warn;
  console.warn=(...args)=>{ audit.push(args); originalWarn(...args); };
  try {
    for (const enabled of [true,false]) {
      await db.ref("shoppingRelease/atomicV1Enabled").set(enabled);
      const before=await value(ref);
      await ev(row,oldDone,"legacy-event",lateId);
      await ev(row,oldDone,"legacy-event",lateId);
      await ev(oldDone,oldOpen,"legacy-event",undoId);
      assert.deepEqual(await value(ref),before);
      console.log("PASS legacy completion replay and delayed undo leave all family data unchanged; gate="+enabled);
    }
  } finally {
    console.warn=originalWarn;
  }
  assert.equal(audit.length,6);
  for(const [marker,rec] of audit) {
    assert.equal(marker,"LEGACY_SHOPPING_EVENT_AFTER_CUTOVER");
    assert.deepEqual(Object.keys(rec).sort(),["eventId","familyId","requestId"]);
    assert.equal(rec.familyId,familyId);
    assert.equal(rec.requestId,"legacy-event");
    assert.ok([lateId,undoId].includes(rec.eventId));
  }
  console.log("PASS legacy audit includes only event/family/request IDs");
  await shopping.transact(ref,"bob",cmd("egg","reopen",done.requests.egg),now+1);
  const reopened=await value(ref);
  const undoEvent=randomUUID();
  await ev(done.requests.egg,reopened.requests.egg,"egg",undoEvent);
  await ev(row,done.requests.egg,"egg",atomicEvent);
  await ev(done.requests.egg,reopened.requests.egg,"egg",undoEvent);
  assert.deepEqual(await value(ref),reopened);
  assert.equal(reopened.points.bob,0);
  assert.equal(reopened.stocks.egg.level,"ok");
  console.log("PASS duplicate atomic undo and delayed atomic completion: no extra changes");
  console.log("ALL PASS: five direct trigger cases with real RTDB; legacy deployment queue still needs human drain/audit");
} finally {
 clearTimeout(timer);
 await admin.app().delete();
}
})().catch(e=>{console.error("AUDIT ERROR", e);process.exitCode=1});
