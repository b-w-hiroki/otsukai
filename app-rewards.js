// おうちのおつかい — ごほうびポイント・ウィークリーミッション進捗・ごほうび（ミッションタブ）
// 元 app.js の 1134〜1366行目。index.html の <script> 順で他の app-*.js と読み込み順が保証される
// （クラシックスクリプトなのでグローバルスコープを共有。type="module" にはしていない）。

// ===== 買い物状態の確定 =====
// 状態・統計・在庫・ポイントは信頼済み Callable の家族トランザクションで確定。
// 曖昧な通信結果は別IDで再実行せず、端末に保存した操作IDで再確認する。
const shoppingInFlight = new Set();
function shoppingProjection(row) {
  return [row.shoppingRevision ?? null, row.status ?? null, row.claimedBy ?? null,
    row.claimedAt ?? null, row.completedBy ?? null, row.completedAt ?? null,
    row.requestedBy ?? null, row.requestedAt ?? null, row.name ?? null,
    row.diff ?? null, row.urgent ?? null, row.assignedTo ?? null];
}
function shoppingPendingPrefix(uid=state.uid,familyId=state.familyId) {
  return "otsukai.pending-command.v1:" + encodeURIComponent(uid) + ":" + encodeURIComponent(familyId) + ":";
}
function shoppingPending() {
  if (!state.uid || !state.familyId) return [];
  const prefix = shoppingPendingPrefix(), result = [];
  try {
    for (let i=0; i<localStorage.length; i++) {
      const key=localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const command=JSON.parse(localStorage.getItem(key));
      if (command && command.familyId===state.familyId && key===prefix+command.opId) result.push({key,command});
    }
  } catch (e) { console.warn("shopping pending unavailable"); }
  return result;
}
function shoppingUuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16)); b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join("-");
}
function refreshShoppingPending() {
  if ($("shopping-summary") && state.familyId) renderShoppingSummary(Object.values(state.requests));
}
async function submitShoppingCommand(entry) {
  const {key,command}=entry, uid=state.uid, familyId=state.familyId, scope=shoppingScope;
  if (!shoppingReady() || command.familyId!==familyId ||
      !key.startsWith(shoppingPendingPrefix(uid,familyId)) || shoppingInFlight.has(key)) return false;
  shoppingInFlight.add(key);
  refreshShoppingPending();
  try {
    await loadFunctionsSdk();
    if (!shoppingScopeCurrent(scope) || auth.currentUser?.uid!==uid) return false;
    const call=firebase.app().functions("asia-southeast1").httpsCallable("shoppingCommand");
    const res=await call(command);
    if (res?.data?.opId!==command.opId || res?.data?.revision!==command.opId) throw new Error("RESULT_UNKNOWN");
    localStorage.removeItem(key);
    if (shoppingScopeCurrent(scope)) {
      const msgs={claim:"買うよを登録しました",unclaim:"買うよを取り消しました",complete:"購入を確認しました",reopen:"買い物リストに戻しました",delete:"削除しました"};
      showToast(res.data.replayed?"操作結果を確認しました":msgs[command.kind],{sound:false});
      if (command.kind==="complete" && !res.data.replayed) celebrate();
    }
    return true;
  } catch (e) {
    const code=String(e?.code||"").replace(/^functions\//,"");
    // Definite rejection: no automatic retry. An unknown result retains the same key.
    const releasePaused=String(e?.message||"").includes("RELEASE_DISABLED");
    const definite=!releasePaused && ["invalid-argument","permission-denied","unauthenticated","already-exists","failed-precondition"].includes(code);
    if (definite) { try { localStorage.removeItem(key); } catch {} }
    if (shoppingScopeCurrent(scope)) {
      const msg=String(e?.message||"");
      showToast(msg.includes("LEGACY_RECONCILE")?"購入の証跡が確認できないため、取り消しできません。履歴は保持されます":
        msg.includes("RELEASE_DISABLED")?"買い物状態の更新は準備中です":
        definite?"操作できませんでした。一覧を確認してください":"結果が未確認です。操作を再確認してください",{sound:false});
    }
    return false;
  } finally {
    shoppingInFlight.delete(key);
    if (shoppingScopeCurrent(scope)) refreshShoppingPending();
  }
}
async function runShoppingCommand(kind,id,row,allowOther=false) {
  if (!shoppingReady()) { showToast("同期を確認してから操作してください",{sound:false});return false; }
  if (!row || !id) return false;
  const previous=shoppingPending().find(e=>e.command.id===id);
  if (previous) { showToast("未確認の操作があります。「操作結果を確認」から再確認してください",{sound:false});return false; }
  const command={kind,id,familyId:state.familyId,opId:shoppingUuid(),expected:shoppingProjection(row),allowOther};
  const key=shoppingPendingPrefix()+command.opId;
  // Never dispatch an operation we cannot persist before the first send.
  try { localStorage.setItem(key,JSON.stringify(command)); }
  catch { showToast("操作を記録できません。端末の空き容量を確認してください",{sound:false});return false; }
  return submitShoppingCommand({key,command});
}
async function recheckShoppingCommands() {
  if (!shoppingReady()) return;
  const scope=shoppingScope;
  for (const entry of shoppingPending()) {
    if (!shoppingScopeCurrent(scope) || !shoppingReady()) break;
    await submitShoppingCommand(entry);
  }
}
async function completeRequest(id,row=state.requests[id],allowOther=false) {
  return runShoppingCommand("complete",id,row,allowOther);
}
// Only recognize local candidates; the server must still validate the original receipt.
function canAttemptShoppingReopen(row) {
  const c = row?.shoppingCompletion;
  return row?.status === "done" && row.shoppingMutation === "atomic-v1" &&
    typeof c?.opId === "string" && c.opId.length > 0 &&
    c.opId === row.shoppingRevision && typeof c.uid === "string" &&
    c.uid.length > 0 && c.uid === row.completedBy &&
    Number.isSafeInteger(c.points) && c.points >= 1 && c.points <= 4 &&
    typeof c.week === "string" && /^\d{4}-W\d{2}$/.test(c.week);
}
async function reopenRequest(id,row=state.requests[id]) {
  if (!canAttemptShoppingReopen(row)) {
    showToast("取り消しに必要な購入記録がありません",{sound:false});
    return false;
  }
  return runShoppingCommand("reopen",id,row);
}
async function deleteRequest(id,row=state.requests[id]) {
  const label = row && row.name ? "「"+row.name+"」" : "この依頼";
  if (!confirm(label+"を削除しますか？\n\n一度削除すると元に戻せません。")) return false;
  return runShoppingCommand("delete",id,row);
}
async function bumpStat(field) {
  // 統計はおまけなので、失敗しても本処理を止めない（エラートーストも出さない）
  try {
    const ref = familyRef().child(`stats/${state.uid}/${field}`);
    await ref.transaction((v) => (v || 0) + 1);
    await familyRef().child(`stats/${state.uid}/lastActiveAt`).set(now());
  } catch (e) { console.error("bumpStat failed", e); }
}
// ===== ウィークリーミッション（定番ミッション） =====
// 家族からもらうミッションとは別の、毎週自動リセットの定番ミッション。
// 進捗カウント・達成判定・ポイント付与はすべてサーバー（functions の bumpWeekly）。
// ここでは表示のみを行う。定義はサーバー側と一致させること。
const WEEKLY_MISSIONS = [
  { id: "complete3", metric: "completed",       target: 3, pts: 3, title: "🛒 おつかいを3回完了する" },
  { id: "urgent1",   metric: "urgentCompleted", target: 1, pts: 2, title: "🔥 急ぎのおつかいを1回完了する" },
  { id: "thanks3",   metric: "reactionsSent",   target: 3, pts: 1, title: "❤️ ありがとうを3回送る" },
];
let _prevWeeklyAwards = null;

// Asia/Tokyo の ISO 週キー（サーバー側と同じアルゴリズム）
function weekKeyJST() {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) + 3);
  const firstThu = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  firstThu.setUTCDate(firstThu.getUTCDate() - ((firstThu.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((date - firstThu) / (7 * 864e5));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function renderWeeklyMissions() {
  const el = $("weekly-missions-section");
  if (!el) return;
  const my = (state.weekly[weekKeyJST()] || {})[state.uid] || {};
  const awards = my.awards || {};
  const rows = WEEKLY_MISSIONS.map((m) => {
    const count = Math.min(my[m.metric] || 0, m.target);
    const doneMission = !!awards[m.id];
    const pct = doneMission ? 100 : Math.round(count / m.target * 100);
    return `
      <div class="weekly-mission${doneMission ? " done" : ""}">
        <div class="row between" style="margin-bottom:4px;">
          <span class="weekly-mission-title">${m.title}</span>
          <span class="weekly-mission-pts">${doneMission ? "✅ 達成" : `+${m.pts}pt`}</span>
        </div>
        <div class="row" style="gap:8px;">
          <div class="mission-progress-bar" style="flex:1;">
            <div class="mission-progress-fill" style="width:${pct}%"></div>
          </div>
          <span class="tiny" style="flex-shrink:0;">${doneMission ? m.target : count} / ${m.target}</span>
        </div>
      </div>`;
  }).join("");
  el.innerHTML = `<div class="card">
    <h2>⚡ ウィークリーミッション</h2>
    <p class="muted" style="font-size:11px;margin:0 0 10px;">毎週月曜にリセット。ふだんの行動で自動的に進みます（達成すると自動でポイントゲット）</p>
    ${rows}
  </div>`;
}

// ===== ごほうび（ミッションタブ） =====
// 誤操作防止: 削除×と追加フォームは「編集」トグルを開いた時だけ表示する
// （子どもの「交換する」の隣に削除ボタンが常時並ばないように）。
let rewardsEditMode = false;
let _prevOwnPoints = null; // ポイント獲得トースト用（リスナーの残高差分）
function renderRewards() {
  const el = $("rewards-section");
  if (!el) return;
  // 再描画で入力中のごほうび名/ptが消えないよう退避（家族の操作で points 等が
  // 変わるたびにこの関数が走るため）
  const prevNameInput = el.querySelector("#reward-name-input");
  const prevCostInput = el.querySelector("#reward-cost-input");
  const savedName = prevNameInput ? prevNameInput.value : "";
  const savedCost = prevCostInput ? prevCostInput.value : "";
  const hadFocus = document.activeElement === prevNameInput ? "name"
    : document.activeElement === prevCostInput ? "cost" : null;
  const myPts = (state.points && state.points[state.uid]) || 0;
  const isParent = state.myRole === "parent";
  const editing = isParent && rewardsEditMode;
  const rewards = Object.entries(state.rewards || {})
    .sort(([, a], [, b]) => (a.cost || 0) - (b.cost || 0));
  const logs = Object.entries(state.rewardLogs || {})
    .map(([id, l]) => ({ id, ...l }))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 5);

  let html = `<div class="card">
    <h2>🎁 ごほうび</h2>
    <div class="reward-balance">🪙 じぶんのポイント：<b>${myPts}</b> pt</div>
    <p class="muted" style="font-size:11px;margin:4px 0 10px;">おつかい完了でポイントが貯まります（ふつう1pt・💪2pt・💪💪3pt、🔥急ぎは+1pt）</p>`;
  if (!rewards.length) {
    html += `<p class="muted" style="font-size:12px;">${isParent
      ? "「ごほうびを編集」から、ポイントと交換できるごほうびを登録しましょう。"
      : "まだごほうびがありません。保護者に登録してもらいましょう。"}</p>`;
  } else {
    html += rewards.map(([id, rw]) => `
      <div class="reward-row">
        <span class="reward-name">${escapeHtml(rw.name)}</span>
        <span class="reward-cost">🪙 ${Number(rw.cost) || 0}pt</span>
        <button class="success tiny-btn" data-redeem="${id}" ${myPts < rw.cost ? "disabled" : ""}>交換する</button>
        ${editing ? `<button class="danger tiny-btn" data-reward-del="${id}" aria-label="ごほうびを削除">×</button>` : ""}
      </div>`).join("");
  }
  if (isParent) {
    html += `<button id="btn-rewards-edit-toggle" class="section-toggle-btn${editing ? " open" : ""}" aria-expanded="${editing}" style="margin-top:10px;">✏️ ごほうびを編集${editing ? "（閉じる）" : ""} <span class="toggle-chevron">${editing ? "▴" : "▾"}</span></button>`;
    if (editing) {
      html += `<div class="row" style="gap:6px;">
        <input id="reward-name-input" placeholder="ごほうび名（例: アイス）" maxlength="30" style="flex:2;min-width:0;" />
        <input id="reward-cost-input" type="number" min="1" max="9999" placeholder="pt" style="flex:0.8;min-width:56px;" />
        <button id="btn-add-reward" class="ghost tiny-btn" style="white-space:nowrap;">＋ 追加</button>
      </div>`;
    }
  }
  if (logs.length) {
    html += `<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:8px;">` +
      logs.map((l) => `<div class="muted" style="font-size:12px;padding:2px 0;">${memberEmoji(l.uid)} ${escapeHtml(memberName(l.uid))}さんが「${escapeHtml(l.name)}」と交換（${Number(l.cost) || 0}pt）・<span data-timeago="${l.at}">${timeAgo(l.at)}</span></div>`).join("") +
      `</div>`;
  }
  html += `</div>`;
  el.innerHTML = html;

  el.querySelectorAll("[data-redeem]").forEach((b) => b.addEventListener("click", () => redeemReward(b.dataset.redeem)));
  el.querySelectorAll("[data-reward-del]").forEach((b) => b.addEventListener("click", () => deleteReward(b.dataset.rewardDel)));
  const addBtn = el.querySelector("#btn-add-reward");
  if (addBtn) addBtn.addEventListener("click", addReward);
  const editToggle = el.querySelector("#btn-rewards-edit-toggle");
  if (editToggle) editToggle.addEventListener("click", () => {
    rewardsEditMode = !rewardsEditMode;
    renderRewards();
  });
  // 退避した入力値とフォーカスを復元
  const nameInput = el.querySelector("#reward-name-input");
  const costInput = el.querySelector("#reward-cost-input");
  if (nameInput && savedName) nameInput.value = savedName;
  if (costInput && savedCost) costInput.value = savedCost;
  if (hadFocus === "name" && nameInput) nameInput.focus();
  else if (hadFocus === "cost" && costInput) costInput.focus();
}

async function addReward() {
  const name = $("reward-name-input").value.trim();
  const cost = parseInt($("reward-cost-input").value, 10);
  if (!name) return showToast("ごほうび名を入力してください");
  if (!(cost > 0)) return showToast("必要ポイントを入力してください");
  const ref = familyRef().child("rewards").push();
  if (!(await dbOp(ref.set({ name, cost, createdBy: state.uid, createdAt: now() }), "登録できませんでした"))) return;
  showToast(`🎁 「${name}」を登録しました`, { sound: false });
}

async function deleteReward(id) {
  const rw = state.rewards[id];
  if (!rw) return;
  if (!confirm(`ごほうび「${rw.name}」を削除しますか？`)) return;
  await dbOp(familyRef().child("rewards/" + id).remove(), "削除できませんでした");
}

async function redeemReward(id) {
  const rw = state.rewards[id];
  if (!rw) return;
  if (!confirm(`「${rw.name}」を ${rw.cost}pt で交換しますか？`)) return;
  try {
    // トランザクションで残高を確認しながら引く（不足していたら中断）
    const res = await familyRef().child(`points/${state.uid}`).transaction((v) => {
      const cur = v || 0;
      if (cur < rw.cost) return;
      return cur - rw.cost;
    });
    if (!res.committed) { showToast("🪙 ポイントが足りません"); return; }
    await familyRef().child("rewardLogs").push().set({
      rewardId: id, name: rw.name, cost: rw.cost, uid: state.uid, at: now()
    });
    showToast(`🎉 「${rw.name}」と交換しました！保護者に見せてね`);
  } catch (e) {
    console.error("redeemReward failed", e);
    showToast("⚠️ 交換できませんでした。通信環境を確認してください");
  }
}
