import { startHarness } from "../harness.mjs";
const t = await startHarness({noAnimation:true});
const {page:p,check}=t;
p.setDefaultTimeout(7000);
const problems=[];
p.on("console",m=>{if(m.type()==="error" && /\[init\]|listener error/.test(m.text())) problems.push(m.text());});
try {
  await t.ready();
  await p.evaluate(async()=>{
    await db.ref(".info/connected").set(true);
    const ref=db.ref("families/fam1/requests");
    let all=(await ref.once("value")).val();
    for(let i=0;i<35;i++) all["long"+i]={name:"検査品"+i, status:"open",requestedBy:"uid-parent",requestedAt:Date.now()+i,category:"food",diff:"normal"};
    const r={...all.r1,requestedAt:Date.now()};
    all.mine={...r,name:"担当品A",status:"claimed",claimedBy:"uid-parent",claimedAt:Date.now()};
    all.assigned={...r,name:"担当品B",assignedTo:"uid-parent"};
    await ref.set(all);
  });
  await p.waitForFunction(()=>document.querySelector("#shopping-summary").textContent.includes("自分が買う 1品"));
  await t.sleep(3000); // let original notification toasts clear before visual evidence
  const read=async()=>p.evaluate(()=>{
    const rect=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom};};
    const list=document.querySelector("#shopping-scroll");
    return {h:rect(".topbar"),a:rect("#ad-slot-requests"),b:rect("#btn-add-float"),l:rect("#shopping-scroll"),scroll:list.scrollTop,max:list.scrollHeight-list.clientHeight,root:window.scrollY,w:document.documentElement.scrollWidth,v:innerWidth};
  });
  for (const [w,h,aw,ah] of [[320,568,320,50],[390,844,320,50],[1280,800,728,90]]) {
    await p.setViewportSize({width:w,height:h});
    for(const mode of ["light","dark"]){
      await p.emulateMedia({colorScheme:mode});
      await p.evaluate(()=>{document.getElementById("shopping-scroll").scrollTop=0;const slot=document.querySelector("#ad-slot-requests");slot.querySelector(".ad-content > div")?.replaceChildren();slot.classList.remove("has-ad");});
      await t.sleep(100);
      let before=await read();
      await p.evaluate(()=>document.querySelector("#shopping-scroll").scrollTop=300);
      await t.sleep(80);
      let after=await read();
      const same=(a,b)=>Math.abs(a-b)<=1;
      const label=w+"/"+mode;
      check(label+" only content scrolls",after.scroll>0&&after.root===0&&after.max>300&&same(before.h.y,after.h.y)&&same(before.a.y,after.a.y)&&same(before.b.y,after.b.y),JSON.stringify(after));
      check(label+" list and controls within window",after.w<=w+1&&after.l.h>140&&after.b.h>=44&&after.a.b<=h+1&&after.h.h>=44);
      await p.evaluate(([aw,ah])=>{
        const slot=document.querySelector("#ad-slot-requests"), mount=slot.querySelector(".ad-content > div");
        const ad=document.createElement("div");ad.style.cssText="width:"+aw+"px;height:"+ah+"px;background:#ddd;color:#222";
        ad.textContent="TEST AD (mock)";mount.replaceChildren(ad);slot.classList.add("has-ad");
      },[aw,ah]);
      await t.sleep(80);
      let filled=await read();
      check(label+" delayed ad no movement",same(filled.l.h,after.l.h)&&same(filled.b.y,after.b.y)&&same(filled.a.y,after.a.y),JSON.stringify({before:after.a,filled:filled.a}));
      check(label+" creative fits viewport",await p.locator("#ad-slot-requests .ad-content > div > div").evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;}));
      if(mode==="light") {
        await p.evaluate(()=>document.querySelector("#shopping-scroll").scrollTop=0);
        await t.shot("focus-"+w);
      }
    }
  }
  await p.setViewportSize({width:390,height:844});
  await p.emulateMedia({colorScheme:"light"});
  await p.evaluate(()=>document.querySelector("#shopping-scroll").scrollTop=260);
  const pos=(await read()).scroll;
  await p.click('.shopping-head-nav [data-tab="stock"]');
  check("stock reachable and ad hidden",await p.locator("#tab-stock").isVisible()&&!await p.locator("#ad-slot-requests").isVisible());
  await p.click('.shopping-head-nav [data-tab="settings"]');
  check("settings reachable",await p.locator("#tab-settings").isVisible());
  await p.click('.shopping-head-nav [data-tab="requests"]');
  check("shopping scroll restored",Math.abs((await read()).scroll-pos)<=1);
  await p.click("#shopping-more summary");
  check("menu accessible",await p.locator("#btn-missions-nav").isVisible()&&await p.locator("#btn-news").isVisible());
  await p.keyboard.press("Escape");
  check("menu escape closes",await p.locator("#shopping-more").evaluate(el=>!el.open));
  await p.click("#shopping-more summary");
  await p.click("#btn-missions-nav");
  check("missions reachable from menu",await p.locator("#tab-missions").isVisible());
  await p.click('.shopping-head-nav [data-tab="requests"]');
  await p.evaluate(()=>document.querySelector("#shopping-scroll").scrollTop=0);
  await t.swipeUp(195,580,250);
  check("touch swipe scrolls list without changing tab",(await read()).scroll>0&&await p.locator("#tab-requests").isVisible());
  await p.locator("#shopping-refill summary").scrollIntoViewIfNeeded();
  await p.click("#shopping-refill summary");
  check("stock replenishment suggestion still reachable",await p.locator("#shopping-refill [data-suggest]").first().isVisible());
  check("footer nav and favorites entry removed",await p.locator(".bottom-nav,#btn-shortcut-toggle,#shortcut-sheet,[data-star]").count()===0);
  check("favorites records retained",await p.evaluate(async()=>Object.keys((await db.ref("families/fam1/shortcuts").once("value")).val()).length===4));
  await p.click("#shopping-own");
  check("own includes claimed and assigned only",await p.locator('#list-open [data-check="mine"]').count()===1&&await p.locator('#list-open [data-check="assigned"]').count()===1&&await p.locator('#list-open [data-check="r1"]').count()===0);
  await t.shot("focus-own");
  await p.click('[data-check="assigned"]');
  await p.waitForFunction(()=>state.requests.assigned.status==="claimed");
  check("existing claim accessible",await p.locator("#shopping-summary").innerText().then(s=>s.includes("自分が買う 2品")));
  await p.click('[data-check="assigned"]');
  await p.waitForFunction(()=>state.requests.assigned.status==="open");
  check("existing unclaim accessible",await p.locator("#shopping-summary").innerText().then(s=>s.includes("頼まれた 1品")));
  const completedBefore=await p.evaluate(async()=>(await db.ref("families/fam1/stats/uid-parent/completedCount").once("value")).val());
  await p.click('[data-complete="mine"]');
  await p.waitForFunction(()=>state.requests.mine.status==="done");
  check("existing complete removes item",await p.locator('[data-complete="mine"]').count()===0);
  await p.waitForFunction(async n=>(await db.ref("families/fam1/stats/uid-parent/completedCount").once("value")).val()===n+1,completedBefore);
  check("single sequential completion increments stub stat",true);
  await t.openHistory();
  const historyOld = p.locator("#history-list .req-row").filter({hasText:"取り消し対象外（旧購入など）"});
  check("legacy purchases remain visible with no revert action",await historyOld.count()>0 && await historyOld.locator('[data-act="reopen"]').count()===0);
  check("only receipt-marked new purchase offers revert",await p.locator('#history-list [data-act="reopen"][data-id="mine"]').isVisible());
  await p.click('[data-act="reopen"][data-id="mine"]');
  await p.waitForFunction(()=>state.requests.mine.status==="open");
  await p.waitForFunction(async n=>(await db.ref("families/fam1/stats/uid-parent/completedCount").once("value")).val()===n,completedBefore);
  check("history reopen restores list and stub stat",true);
  await p.evaluate(()=>closeHistorySheet());
  await p.evaluate(()=>db.ref(".info/connected").set(false));
  check("disconnect suppresses stale own list",await p.locator("#shopping-own").isDisabled()&&await p.locator("#list-open").innerText()==="");
  await p.evaluate(()=>db.ref(".info/connected").set(true));
  check("reconnect requires fresh reload instead of false count",await p.getByRole("button",{name:"一覧を読み直す"}).isVisible()&&await p.locator("#shopping-own").isDisabled());
  await p.click("#shopping-all");
  await p.click("#btn-add-float");
  await p.fill("#new-name","QA追加品");
  await p.click('#new-category [data-cat="food"]');
  await p.click("#btn-add-request");
  await p.waitForFunction(()=>Object.values(state.requests).some(x=>x.name==="QA追加品"));
  check("add entry persists in stub",true);
  // Simulated family reattachment; deliberately not a real multi-session/DB-rules test.
  await p.evaluate(async()=>{
    const initial=(await db.ref("families/fam1").once("value")).val();
    await db.ref("families/fam2").set({...initial,meta:{...initial.meta,name:"別の家族"},requests:{b:{name:"別家族品",status:"open",category:"food",requestedAt:Date.now(),requestedBy:"uid-parent"}}});
    state.familyId="fam2";attachFamilyListeners();
  });
  await p.waitForFunction(()=>state.requests.b?.name==="別家族品");
  check("family reattachment clears old rows/filter",await p.locator("#list-open").innerText().then(s=>s.includes("別家族品")&&!s.includes("QA追加品"))&&await p.locator("#shopping-all").getAttribute("aria-pressed")==="true");
  // UI-only fault controls: a missing snapshot and confirmed empty list are different.
  await p.evaluate(()=>{ state.requests={}; shoppingScope.snapshot=false; renderRequests(); });
  check("unsynchronized empty family is not onboarding",await p.locator("#list-open [role=status]").innerText()==="買い物リストの同期を確認中");
  await p.evaluate(()=>{ shoppingScope.snapshot=true; shoppingScope.online=true; shoppingScope.reloadRequired=false; renderRequests(); });
  check("confirmed empty family retains existing onboarding",await p.locator("#list-open [role=status]").count()===0&&await p.locator("#list-open").innerText().then(s=>s.length>0));
  await p.evaluate(()=>{ shoppingScope.online=false; renderRequests(); });
  check("disconnected empty family is not confirmed empty",await p.locator("#list-open [role=status]").isVisible());
} catch(e){check("scenario completed",false,String(e));await t.shot("focus-failure").catch(()=>{});}
check("no caught initialization or listener errors",problems.length===0,problems.join("\n"));
await t.finish();
