// Production-shaped client on an isolated demo Firebase Auth + RTDB emulator.
// Test-only delivery rewrites config/SDK URLs and injects useEmulator; no deployed functions/ads.
const fs=require("node:fs"), path=require("node:path"), http=require("node:http"), assert=require("node:assert/strict");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||"candidate"), sdk=path.dirname(require.resolve("firebase/package.json"));
const project="demo-otsukai-release-check", ns=project+"-default-rtdb";
const web="http://127.0.0.1:4183", authHost="http://127.0.0.1:9199", dbHost="http://127.0.0.1:9100";
const fnHost="http://127.0.0.1:5002";
const originAllow=new Set([web,authHost,dbHost,"ws://127.0.0.1:9100",fnHost]);
const pass=s=>console.log("PASS",s), red=s=>console.log("RELEASE BLOCKER REPRODUCED",s);
let server,browser,errs=[];
const db=async(p,method="GET",body,token="owner")=>{
  const r=await fetch(dbHost+"/"+p+".json?ns="+ns,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
  const json=await r.json();assert(r.ok,JSON.stringify(json));return json;
};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,desc,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await sleep(80);}throw Error(desc);}
const f="families/qa-family";
const {plan,projection,CommandError,transact}=require("./candidate/functions/shopping-command");
const {randomUUID}=require("node:crypto");
let C;
const command=(row,id,kind,allowOther=false)=>({familyId:"qa-family",id,kind,allowOther,expected:projection(row),opId:randomUUID()});
function setFault(f){fs.writeFileSync(path.join(__dirname,"qa-functions","fault.txt"),f);}
async function execute(uid,cmd){
  const token=[A,B,C].find(u=>u?.uid===uid)?.token;
  const r=await fetch(fnHost+"/"+project+"/asia-southeast1/shoppingCommand",{
    method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
    body:JSON.stringify({data:cmd})
  });
  const j=await r.json();
  if(!r.ok){const e=new Error(j.error?.message||JSON.stringify(j));e.code=j.error?.status;throw e;}
  return j.result;
}
async function seed(){
  const users=[];
  for(const label of ["a","b","c"]){
    const email="qa-"+label+"-"+Date.now()+"@example.test",password="Demo-Only-123";
    const response=await fetch(authHost+"/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-otsukai-release-check-key",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password,returnSecureToken:true})});const u=await response.json();assert(response.ok,JSON.stringify(u));users.push({email,password,uid:u.localId,token:u.idToken,label});
  }
  [A,B,C]=users;const profiles={},members={},stats={};
  for(const u of [A,B]){profiles[u.uid]={name:u.label,emoji:"🙂",familyId:"qa-family",onboardingSeen:true};members[u.uid]={name:u.label,emoji:"🙂",role:u===A?"admin":"member",memberRole:"parent"};stats[u.uid]={completedCount:0,claimedCount:0};}
  const item=(name)=>({name,status:"open",category:"food",requestedBy:A.uid,requestedAt:Date.now(),diff:"normal"});
  await db("","PUT",{users:profiles,families:{"qa-family":{meta:{name:"QA家族",createdBy:A.uid},members,stats,requests:{egg:item("卵"),milk:item("牛乳"),tea:item("お茶")},stocks:{egg:{name:"卵",level:"low"},milk:{name:"牛乳",level:"out"},tea:{name:"お茶",level:"low"}}}}});
}
function serve(){server=http.createServer((req,res)=>{
 try{
  if(req.headers.host!=="127.0.0.1:4183") {res.writeHead(403);return res.end();}
  const p=new URL(req.url,web).pathname;
  
  let data;
  if(p==="/firebase-config.js")data='if(location.origin!=="'+web+'")throw Error("QA only"); self.FIREBASE_CONFIG={apiKey:"demo-otsukai-release-check-key",appId:"demo-otsukai-release-check-app",projectId:"'+project+'",authDomain:"127.0.0.1",databaseURL:"'+dbHost+'/?ns='+ns+'"};self.FIREBASE_VAPID_KEY="";';
  else if(p.startsWith("/sdk/")){
    const file=p.split("/").at(-1);
    data=["firebase-app-compat.js","firebase-auth-compat.js","firebase-database-compat.js","firebase-functions-compat.js"].includes(file)?fs.readFileSync(path.join(sdk,file)):"// disabled in QA";
  }else{
    const file=path.resolve(root,"."+p);
    if(!file.startsWith(root+path.sep))throw Error("path");
    data=fs.readFileSync(file);
    if(p==="/app.html")data=String(data).replace(/https:\/\/www\.gstatic\.com\/firebasejs\/9\.23\.0\//g,"/sdk/").replace(/<script[^>]+cdn\.jsdelivr[^>]*><\/script>/g,"").replace(/<link[^>]+fonts\.googleapis[^>]*>/g,"");
    if(p==="/app-core.js")data=String(data).replace("db = firebase.database();",'db = firebase.database(); auth.useEmulator("'+authHost+'",{disableWarnings:true}); db.useEmulator("127.0.0.1",9100);').replace("s.onload = () => resolve();",'s.onload = () => { firebase.app().functions("asia-southeast1").useEmulator("127.0.0.1",5002); resolve(); };');
  }
  const type=p.endsWith(".html")?"text/html":p.endsWith(".js")?"text/javascript":p.endsWith(".css")?"text/css":p.endsWith(".json")?"application/json":p.endsWith(".png")?"image/png":"application/octet-stream";
  res.writeHead(200,{"content-type":type,"cache-control":"no-store","x-robots-tag":"noindex","content-security-policy":"default-src 'self'; connect-src 'self' "+authHost+" "+dbHost+" ws://127.0.0.1:9100 "+fnHost+"; script-src 'self' 'unsafe-inline' "+dbHost+"; style-src 'self' 'unsafe-inline'; frame-src "+dbHost+"; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'"});res.end(data);
 }catch{res.writeHead(404);res.end();}
});return new Promise(r=>server.listen(4183,"127.0.0.1",r));}
async function open(user){
 const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
 await c.route("**/*",r=>originAllow.has(new URL(r.request().url()).origin)?r.continue():r.abort());
 await c.routeWebSocket("**/*",ws=>originAllow.has(new URL(ws.url()).origin)?ws.connectToServer():ws.close());
 const p=await c.newPage();p.setDefaultTimeout(15000);p.on("pageerror",e=>errs.push(String(e)));p.on("dialog",d=>d.accept());
 await p.goto(web+"/app.html");
 if(await p.locator("#btn-welcome-login").isVisible())await p.click("#btn-welcome-login");
 await p.fill("#auth-email",user.email);await p.fill("#auth-password",user.password);await p.click("#btn-auth-submit");
 await p.waitForSelector("#screen-main.active");
 if(await p.locator("#news-modal.open #btn-news-modal-later").isVisible())await p.click("#btn-news-modal-later");
 await p.waitForFunction(()=>shoppingReady()&&Object.keys(state.requests).length===3&&Object.keys(state.stocks).length===3);
 return {p,c,u:user};
}
(async()=>{
 try{
  await seed();await serve();
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{});
  const [a,b]=await Promise.all([open(A),open(B)]);
  pass("two independent real Auth + RTDB sessions");
  const row=async id=>db(f+"/requests/"+id);
  const full=async()=>db(f);
  const total=(fam,field)=>Object.values(fam.stats||{}).reduce((n,v)=>n+(v[field]||0),0);
  const denied=async fn=>{let e;try{await fn();}catch(x){e=x;}assert(e && /permission/i.test(String(e.message||e)),String(e));};
  // Explicit simultaneous commands against the same real RTDB row and ETag.
  const start=await row("egg");
  await assert.rejects(execute(A.uid,command(start,"egg","claim")),e=>e.message==="RELEASE_DISABLED");
  await db("shoppingRelease/atomicV1Enabled","PUT",true);
  pass("production handler default OFF gate rejects before enabling demo-only flag");
  const x=command(start,"egg","claim"), y=command(start,"egg","claim");
  const race=await Promise.allSettled([execute(A.uid,x),execute(B.uid,y)]);
  assert.equal(race.filter(z=>z.status==="fulfilled").length,1);
  assert.equal(total(await full(),"claimedCount"),1);
  const held=await row("egg"), win=held.claimedBy===A.uid?a:b, lose=win===a?b:a;
  for(const u of [a,b])await u.p.waitForFunction(v=>state.requests.egg?.shoppingRevision===v,held.shoppingRevision);
  await win.p.click("#shopping-own");await lose.p.click("#shopping-own");
  await win.p.waitForFunction(()=>document.querySelector("#shopping-summary").innerText.includes("自分が買う 1品"));
  await lose.p.waitForFunction(()=>document.querySelector("#shopping-summary").innerText.includes("自分が買う 0品"));
  pass("same-revision concurrent claim one winner, one stat, own display both clients");
  const stale=command(held,"egg","unclaim");
  await win.p.click('[data-check="egg"]');await until(async()=>(await row("egg")).status==="open","UI unclaim");
  await lose.p.click("#shopping-all");await lose.p.waitForFunction(()=>state.requests.egg.status==="open");
  await lose.p.click('[data-check="egg"]');await until(async()=>(await row("egg")).claimedBy===lose.u.uid,"UI other claim");
  await assert.rejects(execute(win.u.uid,stale),e=>e.message==="STALE_STATE");
  assert.equal((await row("egg")).claimedBy,lose.u.uid);
  pass("stale cancellation cannot overwrite newer claimant");
  // Real rules must deny old direct writes even when caller is family admin.
  for (const client of [a,b]){
    await denied(()=>client.p.evaluate(()=>db.ref("families/qa-family/requests/egg").update({status:"open",claimedBy:null,claimedAt:null})));
    await denied(()=>client.p.evaluate(()=>db.ref("families/qa-family/requests/egg").remove()));
    await denied(()=>client.p.evaluate(()=>db.ref("families/qa-family/stats/"+state.uid+"/completedCount").set(99)));
    await denied(()=>client.p.evaluate(()=>db.ref("families/qa-family").update({"requests/egg/status":"done","stocks/egg/level":"ok"})));
    await denied(()=>client.p.evaluate(()=>db.ref("families/qa-family/shoppingOps/forged").set({uid:state.uid})));
    await denied(()=>client.p.evaluate(()=>db.ref("shoppingRelease/atomicV1Enabled").set(true)));
  }
  pass("old admin/member status/delete/stat/receipt/multipath/release-gate writes rejected by real RTDB rules");
  // Non-transition existing functionality remains writable.
  await a.p.evaluate(()=>db.ref("families/qa-family/requests/milk").update({name:"牛乳",memo:"低脂肪",category:"food"}));
  await b.p.evaluate(()=>db.ref("families/qa-family/requests/milk/memo").set("共有メモ"));
  await b.p.evaluate(()=>db.ref("families/qa-family/stocks/milk").update({level:"out",updatedAt:Date.now(),updatedBy:state.uid}));
  await b.p.evaluate(()=>db.ref("families/qa-family/requests/new-open").set({name:"追加テスト",status:"open",requestedBy:state.uid,requestedAt:Date.now()}));
  assert.equal((await row("milk")).memo,"共有メモ");
  assert.equal((await row("new-open")).status,"open");
  pass("ordinary edit/shared memo/stock/open creation remain permitted");
  // Synthetic failure BEFORE the atomic compare-and-swap: no item/stat/stock/points writes.
  await lose.p.waitForFunction(uid=>state.requests.egg.claimedBy===uid,lose.u.uid);
  const before=await full(), completion=command(before.requests.egg,"egg","complete");
  setFault("before");await assert.rejects(execute(lose.u.uid,completion),/QA_BEFORE_COMMIT/);
  assert.deepEqual(await full(),before);
  pass("before commit failure leaves entire family snapshot unchanged");
  // Real browser command: commit succeeds but response lost, explicit recheck same op after reload.
  setFault("after"); await lose.p.click('[data-complete="egg"]');
  await until(async()=>(await row("egg")).status==="done","purchase commit");
  await lose.p.waitForFunction(()=>shoppingPending().length===1&&!shoppingInFlight.size);
  const durable=await full(), pending=await lose.p.evaluate(()=>shoppingPending()[0].command);
  assert.equal(durable.stocks.egg.level,"ok");assert.equal(total(durable,"completedCount"),1);
  assert.equal(durable.points[lose.u.uid],1);assert.equal(durable.weekly[Object.keys(durable.weekly)[0]][lose.u.uid].completed,1);
  pass("response lost after real commit: request/stat/stock/points/weekly and receipt all present");
  await lose.p.reload();await lose.p.waitForFunction(()=>shoppingReady()&&shoppingPending().length===1);
  await lose.p.getByRole("button",{name:/操作結果を確認/}).click();
  await lose.p.waitForFunction(()=>shoppingPending().length===0);
  assert.deepEqual(await full(),durable);
  assert.equal((await execute(lose.u.uid,pending)).replayed,true);
  pass("pending operation survives reload; explicit same-ID retry makes no duplicate effects");
  const done=await row("egg"), undo=command(done,"egg","reopen");
  const r=await execute(lose.u.uid,undo);assert.equal(r.status,"open");
  const undid=await full();
  assert.equal(total(undid,"completedCount"),0);assert.equal(undid.points[lose.u.uid],0);assert.equal(undid.stocks.egg.level,"ok");
  assert.equal((await execute(lose.u.uid,undo)).replayed,true);assert.deepEqual(await full(),undid);
  pass("reopen atomically reverses completion/stat/points/weekly once and preserves physical stock");
  // Corrupt statistics: planner fails closed before any write.
  await execute(A.uid,command(await row("milk"),"milk","claim"));
  await db(f+"/stats/"+A.uid+"/completedCount","PUT","bad");
  const bad=await full();
  await assert.rejects(execute(A.uid,command(bad.requests.milk,"milk","complete")),e=>e.message==="INVALID_COUNTER");
  assert.deepEqual(await full(),bad);
  pass("invalid counter fails without partial request/stock updates");
  await db(f+"/stats/"+A.uid+"/completedCount","PUT",0);
  await db(f+"/requests/legacy","PUT",{name:"旧購入",status:"done",requestedBy:A.uid,requestedAt:1,completedBy:A.uid,completedAt:2});
  const legacy=await full();
  await assert.rejects(execute(A.uid,command(legacy.requests.legacy,"legacy","reopen")),e=>e.message==="LEGACY_RECONCILE");
  assert.deepEqual(await full(),legacy);
  pass("legacy done without trace safely refuses automatic reversal");
  await assert.rejects(execute(C.uid,command(await row("tea"),"tea","claim")),e=>e.message==="FAMILY_FORBIDDEN");
  assert.equal(errs.length,0,errs.join("\n"));pass("outsider command rejected; zero uncaught page errors");
  console.log("ALL PASS (real Auth/RTDB/Functions Emulator, production handler + Admin SDK transaction, isolated notifications/fault wrapper)");
 }catch(e){console.error("QA INCOMPLETE",e);process.exitCode=1;}
 finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));}
})();
