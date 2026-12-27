// Emulator ONLY. No actual notification dispatch or legacy scheduler/trigger listeners.
const functions=require("firebase-functions/v1");
const admin=require("firebase-admin");
const fs=require("node:fs"),path=require("node:path");
if(process.env.FUNCTIONS_EMULATOR!=="true"||process.env.GCLOUD_PROJECT!=="demo-otsukai-release-check"||
   process.env.FIREBASE_DATABASE_EMULATOR_HOST!=="127.0.0.1:9100")throw Error("emulator guard");
admin.initializeApp({projectId:"demo-otsukai-release-check",databaseURL:"http://127.0.0.1:9100/?ns=demo-otsukai-release-check-default-rtdb"});
const handler=require("./shopping-callable").makeShoppingHandler({functions,admin,sendToFamily:async()=>{}});
const file=path.join(__dirname,"fault.txt");
exports.shoppingCommand=functions.region("asia-southeast1").runWith({memory:"128MB",timeoutSeconds:60}).https.onCall(async(raw,ctx)=>{
  let fault;
  try{fault=fs.readFileSync(file,"utf8");fs.unlinkSync(file);}catch{}
  if(fault==="before")throw new functions.https.HttpsError("unavailable","QA_BEFORE_COMMIT");
  const out=await handler(raw,ctx);
  if(fault==="after")throw new functions.https.HttpsError("unavailable","QA_LOST_RESPONSE");
  return out;
});
