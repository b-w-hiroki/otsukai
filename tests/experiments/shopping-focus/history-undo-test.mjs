import { startHarness } from "../harness.mjs";

const t = await startHarness({noAnimation:true});
const {page:p,check}=t;
p.setDefaultTimeout(7000);
const snapshot = () => p.evaluate(async () =>
  JSON.stringify((await db.ref("families/fam1").once("value")).val()));
try {
  await t.ready();
  await p.evaluate(async () => {
    const requests=db.ref("families/fam1/requests");
    const now=Date.now();
    const item={name:"購入記録テスト",category:"food",requestedBy:"uid-parent",requestedAt:now,diff:"normal"};
    await requests.child("legacy").set({...item,name:"旧記録の梨",status:"done",completedBy:"uid-parent",completedAt:now});
    await requests.child("current").set({...item,name:"新記録の牛乳",status:"claimed",claimedBy:"uid-parent",claimedAt:now});
  });
  const shortcutData = await p.evaluate(async()=>JSON.stringify((await db.ref("families/fam1/shortcuts").once("value")).val()));
  check("retired shortcuts entry is absent",await p.locator("#btn-shortcut-toggle,#shortcut-sheet,[data-star]").count()===0);
  await p.click('[data-complete="current"]');
  await p.waitForFunction(()=>state.requests.current?.status==="done");
  await t.openHistory();
  const legacy = p.locator("#history-list .req-row",{hasText:"旧記録の梨"});
  const current = p.locator("#history-list .req-row",{hasText:"新記録の牛乳"});
  for (const w of [320,390]){
    await p.setViewportSize({width:w,height:744});
    check(w+" legacy reason shown and undo absent",await legacy.getByText("取り消しに必要な購入記録がありません").isVisible()&&await legacy.locator("[data-act=reopen]").count()===0);
    check(w+" current undo is visible",await current.getByRole("button",{name:"買い物リストに戻す"}).isVisible());
    check(w+" history has no page overflow",await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  const before = await snapshot();
  const direct = await p.evaluate(()=>reopenRequest("legacy"));
  check("legacy direct call is refused with no writes",direct===false&&await snapshot()===before);

  // Eligibility is only a UI hint. Missing original server receipt still rejects.
  const receipt = await p.evaluate(async()=>{
    const id=state.requests.current.shoppingCompletion.opId;
    const ref=db.ref("families/fam1/shoppingOps/"+id);
    const saved=(await ref.once("value")).val();
    await ref.remove(); return {id,saved};
  });
  check("fixture used a real planner receipt",receipt.saved?.kind==="complete");
  const broken = await snapshot();
  await current.getByRole("button",{name:"買い物リストに戻す"}).click();
  await p.waitForFunction(()=>document.body.textContent.includes("過去の購入記録は整合性確認が必要です"));
  check("missing original receipt leaves family record unchanged",await snapshot()===broken);
  await p.evaluate(async ({id,saved})=>{await db.ref("families/fam1/shoppingOps/"+id).set(saved);},receipt);
  await current.getByRole("button",{name:"買い物リストに戻す"}).click();
  await p.waitForFunction(()=>state.requests.current?.status==="open");
  check("valid current purchase returns to shopping list",await current.count()===0);
  check("legacy row remains in history",await legacy.isVisible());
  check("saved shortcuts remained unchanged",shortcutData!=="null"&&shortcutData===await p.evaluate(async()=>JSON.stringify((await db.ref("families/fam1/shortcuts").once("value")).val())));
  check("no uncaught page errors",t.errs.length===0,t.errs.join("; "));
} catch (e) { check("history undo smoke",false,String(e)); }
await t.finish();
