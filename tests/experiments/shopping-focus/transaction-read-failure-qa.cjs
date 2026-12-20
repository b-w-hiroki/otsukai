const assert = require("node:assert/strict");
const { transact, archiveFamily, projection } = require("../../../functions/shopping-command");
const { randomUUID } = require("node:crypto");

(async () => {
  const offline = new Error("simulated read cancellation");
  for (const invoke of [
    ref => transact(ref,"demo-user",{familyId:"demo-family",id:"item",kind:"claim",allowOther:false,expected:projection({status:"open"}),opId:randomUUID()}),
    ref => archiveFamily(ref,1)
  ]) {
    let active=null, writes=0;
    const ref={
      on(event,callback,cancel){assert.equal(event,"value"); active=callback; queueMicrotask(()=>cancel(offline)); return callback;},
      off(event,callback){assert.equal(event,"value"); assert.equal(callback,active); active=null;},
      transaction(){writes++; throw Error("unreachable");}
    };
    await assert.rejects(invoke(ref),e=>e===offline);
    assert.equal(writes,0);
    assert.equal(active,null);
  }
  console.log("PASS cancelled SDK read stops claim and archive before transaction and removes listener");
})().catch(e=>{console.error(e);process.exitCode=1;});
