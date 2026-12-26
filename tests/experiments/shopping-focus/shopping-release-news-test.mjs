// Candidate UI QA: uses existing local stub and actual news pages, no production network.
import assert from "node:assert/strict";
import { startHarness } from "../../harness.mjs";
const ID="shopping-focus-v171", TITLE="買い物リストがもっと見やすくなりました";
const FIRST='a.entry[href="./news-item.html?id='+ID+'"]';
const t=await startHarness({newsModal:true,noAnimation:true});
const {page:p,ctx,url,check}=t;
const wait=async (fn,args)=>p.waitForFunction(fn,args,{timeout:15000});
const more=async()=>{if(!await p.locator("#shopping-more").evaluate(e=>e.open)) await p.locator("#shopping-more summary").click();};
let list,errors=[];
try{
  await t.ready();
  await p.waitForSelector("#news-modal.open");
  check("new article title and lead in actual startup modal",await p.locator("#news-modal-title").innerText()===TITLE && (await p.locator("#news-modal-text").innerText()).includes("自分の担当"));
  check("new article comes first with unique stable ID",await p.evaluate(id=>NEWS[0].id===id && new Set(NEWS.map(x=>x.id)).size===NEWS.length,ID));
  for (const [w,h] of [[320,568],[390,844]]){
    await p.setViewportSize({width:w,height:h});await t.sleep(100);
    check("startup modal fits "+w,await p.locator(".news-modal-card").evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;}));
  }
  await p.click("#btn-news-modal-later");
  await more();
  check("Later closes modal and retains unread badge",await p.locator("#news-dot").isVisible() && !(await p.locator("#news-modal").evaluate(e=>e.classList.contains("open"))));
  check("Later does not mark article as read",await p.evaluate(id=>localStorage.getItem("newsModalShownId")===id&&localStorage.getItem("newsSeenId")!==id,ID));
  await p.reload();await p.waitForSelector("#screen-main.active");await t.sleep(500);
  check("modal not repeated on reload",!(await p.locator("#news-modal").evaluate(e=>e.classList.contains("open"))));
  await more();
  const opened=ctx.waitForEvent("page");
  await p.click("#btn-news");list=await opened;list.on("pageerror",e=>errors.push(String(e)));
  await list.waitForSelector(FIRST);
  check("menu opens real news page, latest article first and unread",await list.locator("a.entry").first().getAttribute("href")==="./news-item.html?id="+ID&&await list.locator(FIRST).evaluate(e=>e.classList.contains("is-unread")));
  check("menu news badge cleared",await p.evaluate(id=>localStorage.getItem("newsSeenId")===id,ID)&&!(await p.locator("#news-dot").isVisible()));
  const before=await list.locator("a.entry").count();
  check("older articles retained",before>1);
  await list.locator(FIRST).click();
  await list.waitForSelector("#items article");
  check("article renders all 6 items",await list.locator("#items article").count()===6&&await list.locator("#head").innerText().then(s=>s.includes(TITLE)));
  check("article uses real labels",await list.locator("#items").innerText().then(s=>["自分の担当だけ","＋ 追加","よく買う","アップデート"].every(t=>s.includes(t))));
  check("legacy purchase policy is explicit in actual article",await list.locator("#items").innerText().then(s=>["更新前の購入は取り消し対象外","新版で完了した購入","履歴はこれまでどおり"].every(t=>s.includes(t))));
  for(const [w,h] of [[320,568],[390,844]]){
    await list.setViewportSize({width:w,height:h});await t.sleep(100);
    check("detail page no horizontal overflow "+w,await list.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await list.goto(url+"news.html");await list.waitForSelector(FIRST);
  check("detail read state persists on actual list",!await list.locator(FIRST).evaluate(e=>e.classList.contains("is-unread")));
  // Simulate a fresh device within isolated test context; exercise the other modal action.
  await list.close();
  await p.evaluate(()=>{localStorage.removeItem("newsSeenId");localStorage.removeItem("newsModalShownId");localStorage.removeItem("newsReadIds");});
  await p.reload();await p.waitForSelector("#news-modal.open");
  const modalPage=ctx.waitForEvent("page");
  await p.click("#btn-news-modal-read");list=await modalPage;
  list.on("pageerror",e=>errors.push(String(e)));
  await list.waitForSelector(FIRST);
  check("modal Read opens news list and persists seen ID",await p.evaluate(id=>localStorage.getItem("newsSeenId")===id&&localStorage.getItem("newsModalShownId")===id,ID)&&await list.locator(FIRST).count()===1);
  check("modal Read closes startup overlay",!await p.locator("#news-modal").evaluate(e=>e.classList.contains("open")));
  check("news pages have zero uncaught errors",errors.length===0,errors.join(";"));
}catch(e){check("complete scenario",false,String(e));}
await t.finish();
