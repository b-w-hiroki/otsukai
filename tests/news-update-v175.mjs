import { startHarness } from "./harness.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const old=process.env.OTSUKAI_OLD;
if(!old) throw new Error("OTSUKAI_OLD must point at pinned v172 checkout");
const oldId="2026-09-06-batch2", newId="2026-12-27-shopping-ui";
let stage="old";
const t=await startHarness({noAnimation:true,newsModal:true,
 transform:(rel,body)=>stage==="old"&&["app.html","sw.js","news.js"].includes(rel)?readFileSync(join(old,rel),"utf8"):body});
const {page:p,check,ctx,url}=t;
const version=()=>p.evaluate(()=>new Promise(resolve=>{
 const c=navigator.serviceWorker.controller;
 if(!c)return resolve(null);
 const h=e=>{if(e.data?.type==="VERSION"){navigator.serviceWorker.removeEventListener("message",h);resolve(e.data.version);}};
 navigator.serviceWorker.addEventListener("message",h); c.postMessage({type:"GET_VERSION"});setTimeout(()=>resolve(null),2000);
}));
try {
 await p.addInitScript(id=>{if(!localStorage.getItem("newsSeenId"))localStorage.setItem("newsSeenId",id);},oldId);
 await p.goto(url+"app.html");
 await p.waitForSelector("#screen-main.active");
 await p.waitForFunction(()=>navigator.serviceWorker.controller!==null,{},{timeout:25000});
 check("installed v172",await version()==="otsukai-v172"&&await p.evaluate(id=>NEWS[0].id===id,oldId));
 await p.evaluate(()=>localStorage.setItem("newsQaMarker","retain"));
 stage="new";
 await p.evaluate(async()=>{await(await navigator.serviceWorker.ready).update();});
 await p.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting,{},{timeout:30000});
 check("waits for explicit update",await version()==="otsukai-v172");
 await p.waitForSelector("#update-modal.open",{timeout:25000});
 await p.click("#btn-apply-update");
 await p.waitForSelector("#screen-main.active");
 await p.waitForFunction(id=>NEWS[0].id===id,newId,{timeout:25000});
 check("v175 installed",await version()==="otsukai-v175");
 await p.waitForSelector("#news-modal.open",{timeout:15000});
 check("new article modal",await p.locator("#news-modal-title").innerText()===await p.evaluate(()=>NEWS[0].title));
 await p.click("#btn-news-modal-later");
 await ctx.setOffline(true);
 await p.reload({waitUntil:"domcontentloaded"});
 await p.waitForSelector("#screen-main.active");
 check("offline restart preserves new notice",await p.evaluate(id=>NEWS[0].id===id,newId));
 check("no second modal; local marker retained",!await p.locator("#news-modal.open").isVisible()&&await p.evaluate(()=>localStorage.getItem("newsQaMarker")==="retain"));
 await ctx.setOffline(false);
 for(const [w,h] of [[320,568],[390,844]]){
   await p.setViewportSize({width:w,height:h});
   await p.goto(url+"news.html");
   await p.locator("a.entry").first().waitFor();
   check(w+" list fits",await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await p.locator("a.entry").first().click();
   await p.waitForSelector("#items .item");
   check(w+" article includes five items",await p.locator("#items .item").count()===5);
   check(w+" article fits",await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   check(w+" both screenshots fit",await p.locator("#items img").evaluateAll(es=>es.length===2&&es.every(e=>e.getBoundingClientRect().width<=innerWidth)));
 }
} catch(e){check("scenario completed",false,String(e));await t.shot("news175-failure").catch(()=>{});}
await t.finish();