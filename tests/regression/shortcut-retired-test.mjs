import { startHarness } from "../harness.mjs";
const t=await startHarness({noAnimation:true});
const {page,check}=t;
try{
 await t.ready();
 const before=await page.evaluate(async()=> (await db.ref("families/fam1/shortcuts").once("value")).val());
 check("existing shortcuts retained",Object.keys(before||{}).length>0);
 check("retired entry points absent",await page.locator("#btn-shortcut-toggle,#btn-shortcut-register,.bottom-nav,[data-star]").count()===0);
 await page.click("#btn-add-float");
 await page.fill("#new-name","QA追加品");
 await page.click('#new-category .cat-chip[data-cat="food"]');
 await page.click("#btn-add-request");
 await page.waitForFunction(()=>Object.values(state.requests).some(r=>r.name==="QA追加品"));
 const row=page.locator(".check-row").filter({hasText:"QA追加品"}).first();
 await row.locator("[data-check]").click();
 await page.waitForFunction(()=>Object.values(state.requests).some(r=>r.name==="QA追加品"&&r.status==="claimed"));
 await row.locator(".check-done-btn").click();
 await page.waitForFunction(()=>Object.values(state.requests).some(r=>r.name==="QA追加品"&&r.status==="done"));
 const after=await page.evaluate(async()=> (await db.ref("families/fam1/shortcuts").once("value")).val());
 check("adding and purchasing do not change retired data",JSON.stringify(before)===JSON.stringify(after));
 await page.click('.shopping-head-nav [data-tab="stock"]');
 await page.waitForSelector("#tab-stock.active");
 await t.swipeLeft(400,320,40);
 check("horizontal swipe does not navigate",await page.locator("#tab-stock.active").count()===1);
 await page.click('.shopping-head-nav [data-tab="requests"]');
 check("header navigation returns",await page.locator("#tab-requests.active").count()===1);
} finally {await t.finish();}
