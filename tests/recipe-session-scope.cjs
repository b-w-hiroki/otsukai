const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(process.argv[2] || path.join(__dirname,".."));
const read = name => fs.readFileSync(path.join(root,name),"utf8");
const section = (s,a,b) => {
  const i=s.indexOf(a),j=s.indexOf(b,i);
  assert(i>=0 && j>i,[a,b].join(" / "));
  return s.slice(i,j);
};
const core=read("app-core.js"), requests=read("app-requests.js"), init=read("app-init.js");
function fixture(missing=[], mixed=false) {
  const nodes=new Map(), events=[], snapshots=[], writes=[], stats=[], toasts=[];
  let resolvePending;
  const fn=()=>{};
  const $=id=>{
    if(missing.includes(id))return null;
    if(!nodes.has(id)){
      const classes=new Set();
      nodes.set(id,{value:"",innerHTML:"",classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k)},addEventListener:(event)=>events.push([id,event]),focus:fn});
    }
    return nodes.get(id);
  };
  const ref=p=>({child:k=>ref(p+"/"+k),on:(evt,cb)=>snapshots.push({p,cb}),off:fn,push:()=>({key:"new"}),update:updates=>{writes.push({p,updates});return new Promise(r=>resolvePending=r);}});
  const ctx=vm.createContext({console,$,firebase:{database:{ServerValue:{increment:delta=>({".sv":{increment:delta}})}}},state:{uid:"A",familyId:"family-A",recipes:{},requests:{},stocks:{}},db:{ref},auth:{signOut:async()=>{}},unregisterPushToken:async()=>{},escapeHtml:x=>String(x),showToast:x=>toasts.push(x),adjustStat:(...args)=>stats.push(args),dbOp:async p=>{await p;return true},now:()=>1,document:{querySelectorAll:()=>[]},updateProfileFromSettings:fn,setTimeout:fn});
  const run=code=>vm.runInContext(code,ctx);
  run(section(core,"const listenerRefs = [];","// 家族から外された"));
  run(section(core,"async function signOut()","// ===== メンバー管理"));
  if(!mixed)run(section(requests,"let bulkItems = [];","function openEditSheet(r)"));
  return {ctx,run,nodes,events,snapshots,writes,stats,toasts,$,complete:()=>resolvePending()};
}
let failures=0;
async function test(name,cb){try{await cb();console.log("PASS",name)}catch(e){failures++;console.error("FAIL",name,e.message)}}
(async()=>{
await test("logout clears stored recipe and unsaved preview/notes",async()=>{
 const t=fixture();
 t.run('state.recipes={a:{title:"fictional A recipe",ingredients:[]}}; bulkItems=[{name:"fictional A",memo:"private",selected:true,badges:[]}]; recipeSelections={a:{on:true}};');
 for(const id of ["bulk-text","bulk-common-memo","recipe-import-text"])t.$(id).value="fictional draft";
 await t.run("signOut()");
 assert.equal(t.run("Object.keys(state.recipes).length"),0);
 assert.equal(t.run("bulkItems.length"),0);assert.equal(t.run("Object.keys(recipeSelections).length"),0);
 for(const id of ["bulk-text","bulk-common-memo","recipe-import-text"])assert.equal(t.$(id).value,"");
});
await test("late recipe snapshot from previous family ignored",()=>{
 const t=fixture();
 t.run(section(core,"  // 家族限定レシピ（材料の構造化データ。","  // 行き先（設定タブ"));
 const old=t.snapshots[0].cb;
 t.run('detachListeners(); state.uid="B"; state.familyId="family-B"');
 old({val:()=>({a:{title:"fictional A recipe",ingredients:[]}})});
 assert.equal(t.run("Object.keys(state.recipes).length"),0);
});
await test("old add completion cannot mutate new account UI/statistics",async()=>{
 const t=fixture(); t.run('bulkItems=[{name:"fictional A",memo:"private",selected:true,badges:[]}]');
 const add=t.run("addBulkRequests()");
 assert.equal(t.writes[0].p,"families/family-A");
 assert.equal(t.writes.length,1);
 assert.equal(t.writes[0].updates["stats/A/requestedCount"]?.[".sv"]?.increment,1);
 assert.equal(t.writes[0].updates["requests/new"].requestedBy,"A");
 assert.equal(Object.keys(t.writes[0].updates).length,2);
 t.run('detachListeners(); state.uid="B"; state.familyId="family-B"');
 t.$("bulk-text").value="new family draft";
 t.complete(); await add;
 assert.equal(t.stats.length,0);
 assert.equal(t.$("bulk-text").value,"new family draft");
});
await test("same-session completion increments in same write, never twice",async()=>{
 const t=fixture();t.run('bulkItems=[{name:"fictional A",memo:"",selected:true,badges:[]}]');
 const first=t.run("addBulkRequests()");
 await t.run("addBulkRequests()");
 assert.equal(t.writes.length,1);
 assert.equal(t.writes[0].updates["stats/A/requestedCount"]?.[".sv"]?.increment,1);
 t.complete();await first;
 assert.equal(t.stats.length,0);
 assert.equal(t.run("bulkItems.length"),0);
});
await test("old HTML does not abort existing logout/profile wiring",()=>{
 const t=fixture(["btn-bulk-float"]);
 t.run(section(init,"  // まとめて追加（貼り付け取り込み）: 貼るたび","  // btn-open-expense-sheet"));
 assert(t.events.some(([id])=>id==="btn-logout"));
});
await test("old feature JS with new HTML does not abort old wiring",()=>{
 const t=fixture([],true);
 t.run(section(init,"  // まとめて追加（貼り付け取り込み）: 貼るたび","  // btn-open-expense-sheet"));
 assert(t.events.some(([id])=>id==="btn-logout"));
});
process.exitCode=failures?1:0;
})();
