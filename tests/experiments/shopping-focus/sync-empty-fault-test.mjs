// Offline fault control: restore old v171 unconditional empty onboarding only.
import { startHarness } from "../../harness.mjs";
const t=await startHarness({noAnimation:true,transform:(rel,s)=>{
  if(rel!=="app-render.js")return null;
  const target='html = shoppingReady() ? howtoHtml() : `<div class="empty" role="status">買い物リストの同期を確認中</div>`;';
  if(!s.includes(target))throw new Error("expected exact readiness guard missing");
  return s.replace(target,'html = howtoHtml();');
}});
const {page:p,check}=t;
await t.ready();
await p.evaluate(()=>{state.requests={};shoppingScope.snapshot=false;renderRequests();});
check("fault: unsynchronized empty is wrongly presented as onboarding",await p.locator("#list-open [role=status]").count()===0);
await p.evaluate(()=>{shoppingScope.snapshot=true;shoppingScope.online=true;shoppingScope.reloadRequired=false;renderRequests();});
check("control: confirmed empty remains onboarding",await p.locator("#list-open [role=status]").count()===0&&await p.locator("#list-open").innerText().then(s=>s.length>0));
await p.evaluate(()=>{shoppingScope.online=false;renderRequests();});
check("fault: disconnected empty is wrongly presented as onboarding",await p.locator("#list-open [role=status]").count()===0);
await t.finish();
