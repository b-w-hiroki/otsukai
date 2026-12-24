// Run through the local-only harness adapter with OTSUKAI_OLD pointing at the pinned v169 checkout.
import { startHarness } from "../../harness.mjs";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const old=process.env.OTSUKAI_OLD;
if(!old||!existsSync(join(old,"sw.js"))) throw new Error("OTSUKAI_OLD must point at pinned v169 checkout");
let stage="old",faultHits=0;
const t=await startHarness({
  noAnimation:true, newsModal:true,
  transform:(rel,body)=>stage==="old"&&existsSync(join(old,rel))?readFileSync(join(old,rel),"utf8"):body,
  reject:(path,url)=>{if(stage==="fault"&&path==="/styles.css"&&url.includes("v=171")){faultHits++;return true;}return false;}
});
const {page:p,check,ctx,url}=t;
p.setDefaultTimeout(12000);
const OLD_NEWS="2026-09-06-batch2", NEW_NEWS="shopping-focus-v171";
await p.addInitScript(id=>{if(!localStorage.getItem("newsSeenId"))localStorage.setItem("newsSeenId",id);},OLD_NEWS);
const errs=[];
p.on("console",m=>{if(m.type()==="error"&&/\[init\]|listener error/.test(m.text()))errs.push(m.text());});
const version=async page=>page.evaluate(()=>new Promise(resolve=>{
  const controller=navigator.serviceWorker.controller;
  if(!controller)return resolve(null);
  const cb=e=>{if(e.data?.type==="VERSION"){navigator.serviceWorker.removeEventListener("message",cb);resolve(e.data.version);}};
  navigator.serviceWorker.addEventListener("message",cb);
  controller.postMessage({type:"GET_VERSION"});setTimeout(()=>resolve(null),2000);
}));
try{
  await p.goto(url+"app.html");
  await p.waitForSelector("#screen-main.active");
  await p.waitForFunction(()=>navigator.serviceWorker.controller!==null,{},{timeout:25000});
  check("old v169 controls real shell",await version(p)==="otsukai-v169"&&await p.locator(".bottom-nav").count()===1);
  check("old app retains old announcement",await p.evaluate(id=>NEWS[0].id===id,OLD_NEWS));
  await t.shot("sw-old");
  await p.evaluate(()=>localStorage.setItem("focusQaMarker","retain"));
  stage="fault";
  // Watch the actual install state to distinguish a failed install from an unattempted update.
  await p.evaluate(async()=>{
    const reg=await navigator.serviceWorker.ready;
    window.__failedInstallState=reg.installing?.state||null;
    reg.addEventListener("updatefound",()=>{const sw=reg.installing;if(sw)sw.addEventListener("statechange",()=>window.__failedInstallState=sw.state);});
    try{await reg.update();}catch{}
  });
  await p.waitForFunction(()=>window.__failedInstallState==="redundant",{},{timeout:25000});
  check("critical 503 actually injected",faultHits>0,String(faultHits));
  check("failed update keeps old controller and no waiting SW",await version(p)==="otsukai-v169"&&await p.evaluate(async()=>!(await navigator.serviceWorker.ready).waiting));
  stage="new";
  await p.evaluate(async()=>{try{await (await navigator.serviceWorker.ready).update();}catch{}});
  await p.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting,{},{timeout:30000});
  check("new shell waits for explicit approval",await version(p)==="otsukai-v169");
  // Old worker network-first navigates to new HTML before activation; version-specific JS/CSS must match.
  const p2=await ctx.newPage();
  await p2.goto(url+"app.html");
  await p2.waitForSelector("#screen-main.active");
  check("new HTML under old SW has matching UI/code",await version(p2)==="otsukai-v169"&&await p2.locator(".shopping-head-nav").count()===1&&await p2.evaluate(()=>typeof setShoppingMode==="function"));
  check("new UI under old SW hides disabled bulk",await p2.locator("#btn-bulk-float").isDisabled()&&!await p2.locator("#btn-bulk-float").isVisible()&&await p2.locator("#bulk-sheet").evaluate(e=>e.hidden&&e.inert));
  check("versioned CSS effective in mixed stage",await p2.locator("#screen-main").evaluate(el=>getComputedStyle(el).display==="flex"));
  await p2.close();
  await p.bringToFront();
  await p.waitForSelector("#update-modal.open",{timeout:22000});
  await p.click("#btn-apply-update");
  await p.waitForSelector(".shopping-head-nav",{timeout:25000});
  await p.waitForSelector("#screen-main.active");
  check("button activates v171",await version(p)==="otsukai-v171");
  await p.waitForSelector("#news-modal.open",{timeout:12000});
  check("new announcement offered after SW activation",await p.evaluate(id=>NEWS[0].id===id,NEW_NEWS)&&await p.locator("#news-modal-title").innerText()==="買い物リストがもっと見やすくなりました");
  await p.click("#btn-news-modal-later");
  check("old cache removed after activation",await p.evaluate(async()=>{const k=await caches.keys();return k.includes("otsukai-v171")&&!k.includes("otsukai-v169");}));
  check("critical shell includes exact versioned scripts",await p.evaluate(async()=>{const c=await caches.open("otsukai-v171");return (await Promise.all(["app.html","styles.css?v=171","app-core.js?v=171","app-requests.js?v=171","app-render.js?v=171","app-init.js?v=171","app-rewards.js?v=171"].map(x=>c.match(x)))).every(Boolean);}));
  await ctx.setOffline(true);
  await p.reload({waitUntil:"domcontentloaded"});
  await p.waitForSelector("#screen-main.active");
  check("offline shell restart displays new nav",await p.locator(".shopping-head-nav").isVisible()&&await version(p)==="otsukai-v171");
  check("offline updated UI still hides bulk",await p.locator("#btn-bulk-float").isDisabled()&&!await p.locator("#btn-bulk-float").isVisible()&&await p.locator("#bulk-sheet").evaluate(e=>e.hidden&&e.inert));
  check("new announcement available offline without duplicate modal",await p.evaluate(id=>NEWS[0].id===id&&localStorage.getItem("newsModalShownId")===id,NEW_NEWS)&&!(await p.locator("#news-modal").evaluate(e=>e.classList.contains("open"))));
  check("localStorage survives update and offline restart",await p.evaluate(()=>localStorage.getItem("focusQaMarker")==="retain"));
  await t.shot("sw-new-offline");
  await ctx.setOffline(false);
}catch(e){check("SW scenario completed",false,String(e));await t.shot("sw-failure").catch(()=>{});}
check("no caught initialization or listener errors",errs.length===0,errs.join("\n"));
await t.finish();
