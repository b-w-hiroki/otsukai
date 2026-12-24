"use strict";
const shopping = require("./shopping-command");
// Shared production handler; dependencies injected only for isolated emulator verification.
function makeShoppingHandler({functions,admin,sendToFamily}) {
 return async (raw,context) => {
  if (!context.auth || !shopping.key(context.auth.uid)) {
    throw new functions.https.HttpsError("unauthenticated", "AUTH_REQUIRED");
  }
  let cmd, outcome;
  try {
    cmd = shopping.normalize(raw);
    // Default OFF. Operator must verify hardened rules and explicitly enable this gate.
    if ((await admin.database().ref("shoppingRelease/atomicV1Enabled").once("value")).val() !== true) {
      throw new shopping.CommandError("failed-precondition", "RELEASE_DISABLED");
    }
    outcome = await shopping.transact(admin.database().ref("families/" + cmd.familyId), context.auth.uid, cmd);
  } catch (e) {
    if (e instanceof shopping.CommandError) throw new functions.https.HttpsError(e.code, e.message);
    console.error("shoppingCommand transaction failed", e && e.code);
    throw new functions.https.HttpsError("unavailable", "RESULT_UNKNOWN");
  }
  // Notification is non-financial best effort AFTER commit; retries never award twice.
  for (const mission of outcome.awards) {
    try {
      await sendToFamily(cmd.familyId, {
        title: "🎯 ウィークリーミッション達成！",
        body: mission.title + " クリア！ +" + mission.bonus + "pt ゲット",
        tag: "weekly-" + mission.id,
        filterUid: { only: context.auth.uid }
      });
    } catch (e) { console.error("shoppingCommand notify failed", e && e.code); }
  }
  return { ...outcome.receipt, replayed: outcome.replay };
 };
}
module.exports={makeShoppingHandler};
