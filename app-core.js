// おうちのおつかい — Firebase設定・定数・状態 / 認証・家族・メンバー管理・プロフィール / リアルタイムリスナー・コメント・通知差分 / 使い方モーダル
// 元 app.js の 1〜701行目。index.html の <script> 順で他の app-*.js と読み込み順が保証される
// （クラシックスクリプトなのでグローバルスコープを共有。type="module" にはしていない）。

// おうちのおつかい — アプリ本体のロジック（index.html から分離）
// 読み込み順: Firebase SDK → firebase-config.js → app-core.js → ...（index.html の <script> 順で保証）
// テーマは描画前に当てて、初回表示のちらつきを防ぐ（定義は下部の applyTheme）
(() => {
  const m = localStorage.getItem("theme") || "auto";
  if (m !== "auto") document.documentElement.setAttribute("data-theme", m);
})();

// ===== Firebase config =====
// 実体は firebase-config.js（firebase-messaging-sw.js と共有）。
const firebaseConfig = self.FIREBASE_CONFIG;
const isConfigured = !firebaseConfig.apiKey.startsWith("YOUR_");
const VAPID_KEY = self.FIREBASE_VAPID_KEY;
const pushSupported = ("Notification" in window) &&
  ("serviceWorker" in navigator) &&
  (typeof firebase !== "undefined") && !!firebase.messaging;

// ===== Constants =====
// プロフィール（自分・家族メンバー）のアイコン。件数が増えたので、よく買うものの
// イラストピッカー（ICON_GROUPS/ICON_LIBRARY）と同じ考え方でグループ分けする。
// 古い端末でも出やすいよう、Unicode 12以前を中心に選んでいる。
const EMOJI_GROUPS = [
  { key: "face", label: "😀 表情", emojis: ["🙂","😊","😀","😄","😆","😁","😉","😍","🥰","🤩","😎","🥳","🤓","🧐","😴","🤗"] },
  { key: "animal", label: "🐾 どうぶつ", emojis: ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🐔","🐧","🦄","🐢","🐬"] },
  { key: "person", label: "🧑 ひと", emojis: ["👨","👩","👦","👧","👴","👵","🧑","🧒","👶","🧔","👱","🧓"] },
  { key: "other", label: "🎈 のりもの・すきなもの", emojis: ["🚗","🚕","🚌","🚓","🚑","🚒","🚲","✈️","🚀","⚽","🎨","🎮"] },
];
// 個別の絵文字だけ見たい場合はこちらを使う（現状は選択済み判定くらいにしか使わない）
const EMOJI_CHOICES = EMOJI_GROUPS.flatMap((g) => g.emojis);
// 担当者アイコン（顔文字）と見分けづらいという指摘があったため、extreme は顔文字を避ける
const DIFF_LABEL = { normal: "ふつう", hard: "💪 ちょっと大変", extreme: "💪💪 めちゃ大変" };
const STATUS_LABEL = { open: "未受託", claimed: "買いに行く", done: "完了" };

// ===== State =====
const state = {
  uid: null,
  email: null,
  profile: null,
  familyId: null,
  family: null,
  requests: {},
  comments: {},
  stats: {},
  activeTab: "requests",
  shoppingOwnOnly: false,
  profileEmoji: "🙂",
  settingsEmoji: "🙂",
  soundOn: localStorage.getItem("soundOn") !== "false",
  prevRequests: {},
  prevComments: {},
  expandedItems: new Set(),
  unreadComments: new Set(),
  reminderTimes: {},
  familySettings: {},
  shortcuts: {},
  stocks: {},
  recipes: {},
  missions: {},
  missionLogs: {},
  points: {},
  rewards: {},
  rewardLogs: {},
  weekly: {},
  extraExpenses: {},
  myRole: null,
  onboardingSeen: false
};

const expandedGroups = new Set(["group-open", "group-claimed"]);
let editingRequestId = null;
let shortcutMode = false;
let editingShortcutId = null;
// 追加/編集シートで選んだ写真。null = 変更なし、"" = 外す
let pendingReqPhoto = null;
let existingReqPhotoUrl = "";

const $ = (id) => document.getElementById(id);
const now = () => Date.now();
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (m) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
// 実写真か、用意したイラスト（shortcut-icons/）かを区別する。
// イラストは正方形基準のSVGなので、横長の写真枠に object-fit:cover で引き伸ばすと歪む。
const isIllustrationPhoto = (url) => !!url && url.startsWith("./shortcut-icons/");

// ===== Firebase init =====
// gstatic.com から読み込む Firebase SDK が、広告ブロッカーやプライバシー系拡張機能・
// 社内ネットワークのフィルタなどで読み込めなかった場合（PCのブラウザで起きやすい）、
// firebase 自体が未定義になり initializeApp が例外を投げる。ここを守らないと
// 「読み込み中…」のまま無限に固まって画面が真っ白に見える不具合になる（init() 側で
// firebaseInitFailed を見て案内画面に切り替える）。
let auth, db;
let firebaseInitFailed = false;
if (isConfigured) {
  try {
    firebase.initializeApp(firebaseConfig);
    auth = firebase.auth();
    db = firebase.database();
  } catch (e) {
    console.error("[init] Firebase SDK の初期化に失敗:", e);
    firebaseInitFailed = true;
  }
  // 利用者数・利用状況の把握用（Google Analytics for Firebase）。広告ブロッカーで
  // firebase-analytics-compat.js だけ読み込めないことがあるため、auth/db とは別に
  // 独立して失敗させる（Analyticsが死んでもアプリ本体は普通に動く）
  if (!firebaseInitFailed) {
    try {
      if (firebase.analytics) {
        // ホーム画面から起動したか（GA4 のカスタム定義 display_mode）。全イベントに付ける
        const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
        window.dataLayer = window.dataLayer || [];
        window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
        window.gtag("set", { display_mode: standalone ? "standalone" : "browser" });
        firebase.analytics();
      }
    } catch (e) {
      console.error("[init] Firebase Analytics の初期化に失敗:", e);
    }
  }
}

// ===== PWA インストール導線 =====
// ブラウザがネイティブの「ホーム画面に追加」導線を出せるかどうかは beforeinstallprompt の
// 発火有無でしか分からない（Android/デスクトップ Chrome・Edgeのみ。iOS Safariには無い）。
// 初回オンボーディングのインストール案内（app-init.js）で使うため、できるだけ早く捕まえておく。
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

// ===== 簡易エラーロギング =====
// 実機で何が起きているか見えるよう、未捕捉エラーを DB の errors/ に記録する
// （読み取りは Firebase Console から）。1セッション最大10件・ログイン後のみ。
let errorLogCount = 0;
function logClientError(message, stack) {
  if (!db || !state.uid || errorLogCount >= 10) return;
  errorLogCount++;
  try {
    db.ref("errors").push({
      uid: state.uid,
      message: String(message || "").slice(0, 500),
      stack: String(stack || "").slice(0, 1500),
      ua: navigator.userAgent,
      at: Date.now()
    });
  } catch (e) { /* ロギング自体の失敗は握りつぶす */ }
}
window.addEventListener("error", (e) => {
  logClientError(e.message, e.error && e.error.stack);
});
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason || {};
  logClientError(r.message || String(e.reason), r.stack);
});

// ===== Screens =====
function showScreen(name) {
  document.body.classList.toggle("shopping-main", name === "main");
  if (name !== "main") {
    resetShoppingScroll();
    state.shoppingOwnOnly = false;
  }
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  $("screen-" + name).classList.add("active");

}

// ===== Toasts / Sound =====
function showToast(text, opts = {}) {
  const d = document.createElement("div");
  d.className = "toast" + (opts.urgent ? " urgent" : "");
  d.textContent = text;
  $("toasts").appendChild(d);
  setTimeout(() => { d.style.opacity = "0"; d.style.transition = "opacity .3s"; }, 2400);
  setTimeout(() => d.remove(), 2800);
  if (opts.sound !== false && state.soundOn) playBeep(opts.urgent);
}
let audioCtx;
function playBeep(urgent) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g);
    g.connect(audioCtx.destination);
    o.type = "sine";
    o.frequency.value = urgent ? 1200 : 880;
    const t = audioCtx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (urgent ? 0.45 : 0.28));
    o.start(t);
    o.stop(t + (urgent ? 0.5 : 0.3));
    if (urgent) {
      const o2 = audioCtx.createOscillator();
      const g2 = audioCtx.createGain();
      o2.connect(g2); g2.connect(audioCtx.destination);
      o2.frequency.value = 1600;
      g2.gain.setValueAtTime(0.0001, t + 0.2);
      g2.gain.exponentialRampToValueAtTime(0.15, t + 0.22);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o2.start(t + 0.2);
      o2.stop(t + 0.55);
    }
  } catch (e) { /* ignore */ }
}

// ===== Auth =====
const LAUNCH_GUIDE_SEEN_KEY = "otsukaiLaunchGuideSeenV1";
function hasSeenLaunchGuide() {
  try { return localStorage.getItem(LAUNCH_GUIDE_SEEN_KEY) === "1"; }
  catch (e) { return false; }
}
function finishLaunchGuide(mode) {
  try { localStorage.setItem(LAUNCH_GUIDE_SEEN_KEY, "1"); } catch (e) {}
  switchAuthMode(mode === "signup" ? "signup" : "signin");
  showScreen("auth");
  requestAnimationFrame(() => $("btn-google")?.focus());
}
function initAuthListener() {
  auth.onAuthStateChanged(async (user) => {
    if (!user) {
      detachListeners();
      state.uid = null;
      state.familyId = null;
      showScreen(hasSeenLaunchGuide() ? "auth" : "welcome");
      return;
    }
    if (state.uid && state.uid !== user.uid) {
      detachListeners();
      state.familyId = null;
    }
    state.uid = user.uid;
    state.email = user.email;
    await loadUserProfile();
  });
}
// ===== ログイン画面: ログイン/新規登録の切り替え =====
// 新規登録のときだけ利用規約・プライバシーポリシーへの同意チェックを必須にする。
// Googleは既存ユーザーのサインインにも同じボタンを使う（signInWithPopupは
// 未登録なら新規作成・登録済みならログインを自動判定する）ため、モードが
// 「新規登録」のときだけ同意チェックでゲートする（ログインモードでは常に有効）。
let authMode = "signin";
function updateAuthAgreeGate() {
  const isSignup = authMode === "signup";
  const agreed = !isSignup || $("auth-agree").checked;
  $("btn-auth-submit").disabled = !agreed;
  $("btn-google").disabled = !agreed;
}
function switchAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === "signup";
  document.querySelectorAll('#screen-auth .seg-btn[data-auth-mode]').forEach((b) => {
    const active = b.dataset.authMode === mode;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  $("auth-agree-row").style.display = isSignup ? "flex" : "none";
  $("btn-auth-submit").textContent = isSignup ? "新規登録" : "ログイン";
  $("btn-google-label").textContent = isSignup ? "Googleで新規登録" : "Googleでログイン";
  $("auth-password").autocomplete = isSignup ? "new-password" : "current-password";
  if (!isSignup) $("auth-agree").checked = false; // ログインに戻したら同意チェックはリセットしておく
  hideAuthError();
  updateAuthAgreeGate();
}
function submitAuthForm() {
  if (authMode === "signup") signUpEmail(); else signInEmail();
}
async function signInEmail() {
  const email = $("auth-email").value.trim();
  const pw = $("auth-password").value;
  hideAuthError();
  try { await auth.signInWithEmailAndPassword(email, pw); }
  catch (e) { showAuthError(authErrorJa(e)); }
}
async function signUpEmail() {
  const email = $("auth-email").value.trim();
  const pw = $("auth-password").value;
  hideAuthError();
  // ボタンはチェックが無いと押せないが、Enterキー経由でも通す入口なので二重に確認する
  if (!$("auth-agree").checked) return showAuthError("利用規約とプライバシーポリシーへの同意が必要です");
  if (pw.length < 6) return showAuthError("パスワードは6文字以上で入力してください");
  try { await auth.createUserWithEmailAndPassword(email, pw); }
  catch (e) { showAuthError(authErrorJa(e)); }
}
async function signInGoogle() {
  hideAuthError();
  if (authMode === "signup" && !$("auth-agree").checked) {
    return showAuthError("利用規約とプライバシーポリシーへの同意が必要です");
  }
  // prompt: "select_account" を指定しないと、ブラウザに既にGoogleセッションが
  // あるとき（家族の他の人が使った端末等）アカウント選択画面が出ず、直前に
  // ログインしていたアカウントへ無言でサインインしてしまう
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  // 一時的に signInWithRedirect を試したが、Chrome でも Google 画面から戻ると
  // ログイン画面に戻ってしまう不具合が出たため signInWithPopup に戻した
  // （承認済みドメイン未設定が本来の原因だった可能性が高く、そちらは解消済み）
  try { await auth.signInWithPopup(provider); }
  catch (e) { showAuthError(authErrorJa(e)); }
}
function authErrorJa(e) {
  const code = e && e.code;
  const map = {
    "auth/invalid-email": "メールアドレスの形式が正しくありません",
    "auth/user-not-found": "ユーザーが見つかりません。新規登録してください",
    "auth/wrong-password": "パスワードが違います",
    "auth/email-already-in-use": "このメールはすでに登録されています",
    "auth/weak-password": "パスワードが弱すぎます（6文字以上）",
    "auth/popup-closed-by-user": "ログインがキャンセルされました",
    "auth/network-request-failed": "ネットワークエラーが発生しました"
  };
  return map[code] || (e && e.message) || "ログインに失敗しました";
}
function showAuthError(msg) { const el = $("auth-error"); el.textContent = msg; el.style.display = "block"; }
function hideAuthError() { $("auth-error").style.display = "none"; }
async function signOut() {
  await unregisterPushToken(state.familyId); // この端末への通知を止める
  detachListeners();
  state.uid = null; state.profile = null; state.familyId = null; state.family = null;
  state.requests = {}; state.stats = {}; state.prevRequests = {}; state.shortcuts = {}; state.stocks = {}; state.destinations = {};
  state.missions = {}; state.missionLogs = {}; state.myRole = null;
  state.points = {}; state.rewards = {}; state.rewardLogs = {};
  await auth.signOut();
}

// ===== メンバー管理（保護者専用） =====
// 他のメンバーの管理（役割変更・家族から外す）は保護者専用。「家族から外す」は
// メンバー表から締め出すだけで、本人のログインアカウントは残る（removeMemberFromFamily）。
// ログインアカウントそのものの完全削除も、自分の行からここでのみ行える（保護者本人に限る。
// 副保護者・こどもはこのカード自体が表示されないため、自分のアカウントを完全削除する手段は無く、
// 退会したい場合は保護者に「家族から外して」もらう）。呼び出し口をここに一本化している
// （以前はプロフィールカードにも同じ削除メニューが重複して出ていた）。
// 実際の削除は Cloud Functions の deleteMemberAccount（Admin SDK）で行い、
// 呼び出し元と削除対象が本人同士であることをサーバー側でも検証する（下の adminDeleteAccount 参照）。
// 依頼・コメントは家族の記録として残る。

// 誤操作防止: 管理メニュー（アカウント削除等）はトグルで閉じておき、開いた時だけ操作できる
let memberAdminOpen = false;
function updateMemberAdminToggle() {
  const body = $("member-admin-body");
  const btn = $("btn-member-admin-toggle");
  if (!body || !btn) return;
  body.style.display = memberAdminOpen ? "" : "none";
  btn.classList.toggle("open", memberAdminOpen);
  btn.setAttribute("aria-expanded", String(memberAdminOpen));
  btn.innerHTML = memberAdminOpen
    ? '🔧 管理メニューを閉じる <span class="toggle-chevron">▴</span>'
    : '🔧 管理メニューを開く <span class="toggle-chevron">▾</span>';
}

// 設定タブのメンバー管理カードを描画（保護者にだけ表示）
function renderMemberAdmin() {
  const card = $("member-admin-card");
  if (!card) return;
  const isParent = state.myRole === "parent";
  card.style.display = isParent ? "" : "none";
  if (!isParent) return;
  const members = (state.family && state.family.members) || {};
  const sorted = Object.entries(members).sort(([, a], [, b]) => {
    const r = roleRank(a.memberRole) - roleRank(b.memberRole);
    if (r !== 0) return r;
    return (a.name || "").localeCompare(b.name || "", "ja");
  });
  $("member-admin-list").innerHTML = sorted.map(([uid, m]) => `
    <div class="row" style="justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);gap:8px;flex-wrap:wrap;">
      <span style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span class="avatar sm">${escapeHtml(m.emoji || "👤")}</span>
        <span style="font-weight:700;font-size:14px;">${escapeHtml(m.name || "メンバー")}${uid === state.uid ? "（自分）" : ""}</span>
        <span class="muted" style="font-size:11px;">${ROLE_LABEL[m.memberRole] || "未設定"}</span>
      </span>
      <span style="display:flex;gap:6px;flex-shrink:0;">
        ${uid !== state.uid ? `<button class="ghost tiny-btn" style="font-size:11px;" data-admin-remove="${uid}" data-name="${escapeHtml(m.name || "メンバー")}">家族から外す</button>` : `<button class="danger tiny-btn" style="font-size:11px;min-height:44px;" data-admin-delete="${uid}">アカウント削除</button>`}
      </span>
    </div>`).join("");
  $("member-admin-list").querySelectorAll("[data-admin-remove]").forEach((btn) => {
    btn.addEventListener("click", () => removeMemberFromFamily(btn.dataset.adminRemove, btn.dataset.name));
  });
  $("member-admin-list").querySelectorAll("[data-admin-delete]").forEach((btn) => {
    btn.addEventListener("click", () => adminDeleteAccount());
  });
  updateMemberAdminToggle();
}

// 家族から外す（アカウント自体は残る）
async function removeMemberFromFamily(targetUid, name) {
  if (!confirm(`${name} さんを家族から外しますか？\n\n外すと、この人はおうちの買い物リストやミッションを見られなくなります。（本人のアカウントは消えません）`)) return;
  const ok = await dbOp(Promise.all([
    familyRef().child(`members/${targetUid}`).remove(),
    familyRef().child(`stats/${targetUid}`).remove()
  ]), "外せませんでした");
  if (ok) showToast(`${name} さんを家族から外しました`, { sound: false });
}

// functions-compat SDK は本番の買い物確定など必要な操作まで、起動時には
// 読み込まず、必要になった時点で読み込む（初期表示を速くするため）。
let functionsSdkPromise = null;
function loadFunctionsSdk() {
  if (!functionsSdkPromise) {
    functionsSdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = FIREBASE_SDK_BASE + "firebase-functions-compat.js";
      s.onload = () => resolve();
      s.onerror = () => { functionsSdkPromise = null; reject(new Error("通信環境を確認してもう一度お試しください")); };
      document.head.appendChild(s);
    });
  }
  return functionsSdkPromise;
}

// 自分のアカウントを完全削除する（Cloud Functions 経由）。他人のアカウントは
// 消せない（他人を締め出したいだけなら removeMemberFromFamily を使う）。
// サーバー側（deleteMemberAccount）でも本人以外の指定は拒否される。
async function adminDeleteAccount() {
  if (!confirm("自分のアカウントを削除しますか？\n\nプロフィール・統計・ログインアカウントが削除されます。\n追加した依頼やコメントは家族の記録に残ります。")) return;
  // 誤操作防止の最終確認。確認ダイアログの連打だけでは押し間違いを防げないため、
  // 「delete」と入力させることで一拍置く（取り消せない操作なので）
  const typed = prompt('本当に削除する場合は、確認のため半角英字で "delete" と入力してください。');
  if (typed === null) return;
  if (typed.trim().toLowerCase() !== "delete") {
    showToast("入力が一致しなかったため、削除を中止しました");
    return;
  }
  try {
    await loadFunctionsSdk();
    const fn = firebase.app().functions("asia-southeast1").httpsCallable("deleteMemberAccount");
    await fn({ familyId: state.familyId, targetUid: state.uid });
    // 認証アカウントはサーバー側で削除済み。ローカルもサインアウト状態に揃える
    detachListeners();
    localStorage.removeItem("pushToken");
    state.uid = null; state.profile = null; state.familyId = null; state.family = null;
    state.requests = {}; state.stats = {}; state.prevRequests = {}; state.shortcuts = {}; state.stocks = {}; state.destinations = {};
    state.missions = {}; state.missionLogs = {}; state.myRole = null;
    state.points = {}; state.rewards = {}; state.rewardLogs = {};
    showScreen("auth");
    showToast("アカウントを削除しました");
    try { await auth.signOut(); } catch (e) {}
  } catch (e) {
    console.error("adminDeleteAccount failed", e);
    const msg = (e && e.message) || String(e);
    // functions 未デプロイ時は not-found / internal で返る
    showToast("⚠️ 削除できませんでした: " + msg);
  }
}

// ===== User profile =====
async function loadUserProfile() {
  const snap = await db.ref("users/" + state.uid).once("value");
  const data = snap.val();
  if (!data || !data.name) {
    state.profile = null;
    state.profileEmoji = "🙂";
    renderEmojiPicker("emoji-picker", "profileEmoji");
    $("profile-name").value = "";
    showScreen("profile");
    return;
  }
  state.profile = { name: data.name, emoji: data.emoji || "🙂" };
  state.familyId = data.familyId || null;
  state.onboardingSeen = !!data.onboardingSeen;
  if (!state.familyId) { showScreen("family"); return; }
  attachFamilyListeners();
}
async function saveProfile() {
  const name = $("profile-name").value.trim();
  if (!name) return showToast("名前を入力してください");
  const profile = { name, emoji: state.profileEmoji, email: state.email, updatedAt: now() };
  await db.ref("users/" + state.uid).update(profile);
  state.profile = { name, emoji: state.profileEmoji };
  if (!state.familyId) showScreen("family");
  else attachFamilyListeners();
}
async function updateProfileFromSettings() {
  const name = $("set-name").value.trim();
  if (!name) return showToast("名前を入力してください");
  // 保存する絵文字はここで確定する。families/.../members への書き込みは
  // 「members」の value リスナー（renderSettings() を呼ぶ）を同期的に再発火させ、
  // そこで state.settingsEmoji が古い state.profile.emoji で上書きされてしまうため、
  // 書き込みの前に読んだこの emoji 変数を使う（state.settingsEmoji を後から読み直さない）
  const emoji = state.settingsEmoji;
  await db.ref("users/" + state.uid).update({ name, emoji });
  if (state.familyId) {
    await db.ref(`families/${state.familyId}/members/${state.uid}`).update({ name, emoji });
  }
  state.profile = { name, emoji };
  renderTopbar();
  renderSettings(); // 書き込み中の再描画で古い絵文字に戻って見えていたピッカーを、保存した値に描き直す
  showToast("プロフィールを更新しました");
}

// ===== Family =====
async function createFamily() {
  const name = $("family-name").value.trim();
  if (!name) return showFamilyError("家族の名前を入力してください");
  try {
    const familyId = db.ref("families").push().key;
    const ts = now();
    await db.ref("families/" + familyId).set({
      meta: { name, createdAt: ts, createdBy: state.uid },
      members: { [state.uid]: { name: state.profile.name, emoji: state.profile.emoji, joinedAt: ts, role: "admin", memberRole: "parent" } }
    });
    await db.ref("users/" + state.uid + "/familyId").set(familyId);
    state.familyId = familyId;
    attachFamilyListeners();
    await loadFunctionsSdk();
    const createInvite = firebase.app().functions("asia-southeast1").httpsCallable("createFamilyInvite");
    await createInvite({ familyId });
  } catch (e) {
    showFamilyError("家族の作成または招待コードの発行に失敗しました: " + (e && e.message || e));
  }
}
async function renewFamilyInvite() {
  if (!state.familyId || state.myRole !== "parent") return;
  const button = $("btn-renew-invite");
  button.disabled = true;
  try {
    await loadFunctionsSdk();
    const createInvite = firebase.app().functions("asia-southeast1").httpsCallable("createFamilyInvite");
    await createInvite({ familyId: state.familyId });
    showToast("新しい招待コードを発行しました");
  } catch (e) {
    showToast("招待コードを発行できませんでした: " + (e && e.message || e));
  } finally {
    button.disabled = false;
  }
}
async function joinFamily() {
  const code = $("invite-code").value.trim().toUpperCase();
  if (!code) return showFamilyError("招待コードを入力してください");
  try {
    await loadFunctionsSdk();
    const redeem = firebase.app().functions("asia-southeast1").httpsCallable("redeemFamilyInvite");
    const result = await redeem({ code, profile: state.profile });
    const familyId = result.data.familyId;
    await db.ref("users/" + state.uid + "/familyId").set(familyId);
    state.familyId = familyId;
    attachFamilyListeners();
  } catch (e) {
    showFamilyError("参加できませんでした: " + (e && e.message || e));
  }
}
function showFamilyError(msg) { const el = $("family-error"); el.textContent = msg; el.style.display = "block"; }
function hideFamilyError() { $("family-error").style.display = "none"; }

// ===== Real-time listeners =====
const listenerRefs = [];
let familyListenerEpoch = 0;
function attach(ref, event, cb, errCb) {
  ref.on(event, cb, errCb);
  listenerRefs.push({ ref, event, cb });
}
// 追加した担当表示だけに使う同期境界。旧家族の遅延 callback を拒否する。
let shoppingScope = null;
function shoppingScopeCurrent(token) {
  return token && token === shoppingScope && token.uid === state.uid && token.familyId === state.familyId;
}
function shoppingReady() {
  return shoppingScopeCurrent(shoppingScope) && shoppingScope.online &&
    shoppingScope.snapshot && !shoppingScope.reloadRequired;
}
function detachListeners() {
  familyListenerEpoch++;
  shoppingScope = null;
  listenerRefs.forEach(({ ref, event, cb }) => ref.off(event, cb));
  listenerRefs.length = 0;
  // Family-only recipe data and unsaved input must never survive a session switch.
  state.recipes = {};
  if (typeof resetBulkFamilyState === "function") resetBulkFamilyState();
}
function familyRef() { return db.ref("families/" + state.familyId); }

// 家族から外された／アクセス権を失ったときの処理。
// メンバー一覧の読み取りが PERMISSION_DENIED になった = もう家族の一員ではない。
let familyAccessLost = false;
async function handleFamilyAccessLost(err) {
  if (familyAccessLost || !state.familyId) return;
  if (!err || err.code !== "PERMISSION_DENIED") return;
  familyAccessLost = true;
  detachListeners();
  try { await db.ref("users/" + state.uid + "/familyId").remove(); } catch (e) {}
  state.familyId = null; state.family = null; state.myRole = null;
  state.requests = {}; state.stats = {}; state.shortcuts = {}; state.stocks = {}; state.destinations = {}; state.missions = {}; state.missionLogs = {};
  state.familySettings = {};
  state.points = {}; state.rewards = {}; state.rewardLogs = {};
  showScreen("family");
  showToast("家族から外れました");
}

function attachFamilyListeners() {
  detachListeners();
  state.prevRequests = {};
  state.requests = {};
  state.shoppingOwnOnly = false;
  const scope = shoppingScope = { uid: state.uid, familyId: state.familyId, online: false, snapshot: false, reloadRequired: false };
  resetShoppingScroll();
  familyAccessLost = false;
  switchTab("requests");
  renderRequests();
  attach(db.ref(".info/connected"), "value", s => {
    if (!shoppingScopeCurrent(scope)) return;
    const connected = s.val() === true;
    if (scope.online && !connected) scope.reloadRequired = true;
    scope.online = connected;
    renderRequests();
  });
  // 各ストリームの「初回スナップショット」を判定するためのフラグ。
  // 初回（＝ページ読込時にもともと存在していたデータ）は通知しない。
  let requestsInit = false;
  let commentsInit = false;
  // Family meta + members
  attach(familyRef().child("meta"), "value", (s) => {
    state.family = state.family || {};
    state.family.meta = s.val() || {};
    renderTopbar();
    renderSettings();
  }, handleFamilyAccessLost);
  attach(familyRef().child("members"), "value", (s) => {
    state.family = state.family || {};
    state.family.members = s.val() || {};
    const myMember = (s.val() || {})[state.uid];
    state.myRole = myMember ? (myMember.memberRole || null) : null;
    renderTopbar();
    renderSettings();
    renderRequests();
    renderHistory();
    renderMissions();
    renderRewards();
  }, handleFamilyAccessLost);
  // Reminder times（家族共有の通知時刻）
  attach(familyRef().child("reminderTimes"), "value", (s) => {
    state.reminderTimes = s.val() || {};
    renderReminderTimes();
  });
  // 家族共通の設定（「そろそろ切れるかも」の予告日数など）
  attach(familyRef().child("settings"), "value", (s) => {
    state.familySettings = s.val() || {};
    renderLowLeadSetting();
    renderSuggestions();
    renderStocks();
  });
  // 通知許可済みならトークンをこの家族に登録し直す（ローテーション追従）
  registerPushToken();
  // Requests
  let _lastRequestsJson = "";
  let prevForDiff = {};
  attach(familyRef().child("requests"), "value", (s) => {
    if (!shoppingScopeCurrent(scope)) return;
    const firstSnapshot = !scope.snapshot;
    scope.snapshot = true;
    const next = s.val() || {};
    const nextJson = JSON.stringify(next);
    const changed = nextJson !== _lastRequestsJson;
    _lastRequestsJson = nextJson;
    if (changed) {
      // 初回スナップショットでは通知しない（既存の依頼を新着扱いしない）
      if (requestsInit) detectAndNotify(state.prevRequests, next);
      state.prevRequests = next;
      state.requests = next;
    }
    requestsInit = true;
    if (firstSnapshot && !changed) renderRequests();
    if (changed) {
      // リアクションだけの変更なら、重い再描画（買い物リスト・提案・集計）は省き、
      // リアクションが表示される履歴だけ更新する
      const reactionOnly = onlyReactionsChanged(prevForDiff, next);
      prevForDiff = next;
      renderHistory();
      if (!reactionOnly) {
        renderRequests();
        renderBadge();
        renderMonthlySummary();
        renderSuggestions();
        renderStreak();
      }
    }
  }, handleFamilyAccessLost);
  // Stats
  attach(familyRef().child("stats"), "value", (s) => {
    state.stats = s.val() || {};
    renderStreak();
  });
  // Comments
  attach(db.ref(`families/${state.familyId}/comments`), "value", (s) => {
    const next = s.val() || {};
    // 初回スナップショットでは通知しない（既存コメントを新着扱いしない）。
    // 以前は共有フラグ muteNotifications を使っていたが、requests リスナーが
    // 先にフラグを解除すると初回コメントが毎回通知される不具合があったため、
    // コメント専用の初期化フラグで判定する。
    if (commentsInit) {
      Object.entries(next).forEach(([reqId, comments]) => {
        const prev = state.prevComments[reqId] || {};
        Object.entries(comments || {}).forEach(([cid, c]) => {
          if (!prev[cid] && c.authorUid !== state.uid) {
            const req = state.requests[reqId];
            const reqName = req ? req.name : "アイテム";
            showToast(`💬 ${escapeHtml(c.authorName)}さんが「${escapeHtml(reqName)}」にコメント`);
          }
        });
      });
    }
    commentsInit = true;
    state.prevComments = JSON.parse(JSON.stringify(next));
    state.comments = next;
    updateUnreadComments();
    renderRequests();
    renderHistory();
  }, handleFamilyAccessLost);
  // その他の支出（お使いリスト以外で買ったものの金額ログ）
  attach(familyRef().child("extraExpenses"), "value", (s) => {
    state.extraExpenses = s.val() || {};
    renderMonthlySummary();
  });
  // Shortcuts
  attach(familyRef().child("shortcuts"), "value", (s) => {
    state.shortcuts = s.val() || {};
    renderShortcuts();
    // 旧版との互換用データのみ保持する。新しいUIからは利用しない。
  });
  // Stocks
  attach(familyRef().child("stocks"), "value", (s) => {
    state.stocks = s.val() || {};
    renderStocks();
    renderStockBadge();
    renderSuggestions(); // 「そろそろ切れるかも」にストックの残量が効くため
  });
  // 家族限定レシピ（材料の構造化データ。公開リポジトリには実データを置かず、
  // 家族メンバーだけが読める families/{familyId}/recipes に保存する）
  const recipeEpoch = familyListenerEpoch;
  const recipeFamily = state.familyId;
  const recipeUid = state.uid;
  attach(familyRef().child("recipes"), "value", (s) => {
    if (recipeEpoch !== familyListenerEpoch || recipeFamily !== state.familyId || recipeUid !== state.uid) return;
    state.recipes = s.val() || {};
    if (typeof renderRecipeList === "function") renderRecipeList();
  });
  // 行き先（設定タブで家族共通に登録するお店リスト。おつかいの「行き先」指定に使う）
  attach(familyRef().child("destinations"), "value", (s) => {
    state.destinations = s.val() || {};
    renderDestinationSettings();
    renderRequests(); // 買い物リストの行き先グルーピング・表示名に効く
  });
  // Missions
  attach(familyRef().child("missions"), "value", (s) => {
    state.missions = s.val() || {};
    renderMissions();
    renderMissionBadge();
  });
  // Mission logs
  attach(familyRef().child("missionLogs"), "value", (s) => {
    state.missionLogs = s.val() || {};
    renderMissions();
    renderMissionBadge();
  });
  // ごほうびポイント
  // 付与はサーバー側で行われるため、自分の残高が増えたらトーストで知らせる
  // （初回スナップショットでは出さない）
  _prevOwnPoints = null;
  attach(familyRef().child("points"), "value", (s) => {
    state.points = s.val() || {};
    const mine = state.points[state.uid] || 0;
    if (_prevOwnPoints !== null && mine > _prevOwnPoints) {
      showToast(`🪙 +${mine - _prevOwnPoints}pt ゲット！`);
    }
    _prevOwnPoints = mine;
    renderRewards();
  });
  attach(familyRef().child("rewards"), "value", (s) => {
    state.rewards = s.val() || {};
    renderRewards();
  });
  attach(familyRef().child("rewardLogs"), "value", (s) => {
    state.rewardLogs = s.val() || {};
    renderRewards();
  });
  // ウィークリーミッション（進捗はサーバーが記録・クライアントは読むだけ）
  _prevWeeklyAwards = null;
  attach(familyRef().child("weekly"), "value", (s) => {
    state.weekly = s.val() || {};
    // 自分の達成が増えたらお祝いトースト（初回スナップショットは除外）
    const mine = ((state.weekly[weekKeyJST()] || {})[state.uid] || {}).awards || {};
    if (_prevWeeklyAwards !== null) {
      Object.keys(mine).forEach((mid) => {
        if (!_prevWeeklyAwards[mid]) {
          const m = WEEKLY_MISSIONS.find((x) => x.id === mid);
          if (m) showToast(`🎯 ウィークリーミッション「${m.title}」達成！`);
        }
      });
    }
    _prevWeeklyAwards = mine;
    renderWeeklyMissions();
  });
  showScreen("main");
  maybeShowOnboarding();
}

// ===== Comments =====
function unreadKey(reqId) { return `${state.familyId}_${reqId}_lv`; }
function markCommentsSeen(reqId) {
  localStorage.setItem(unreadKey(reqId), String(now()));
  state.unreadComments.delete(reqId);
}
function updateUnreadComments() {
  Object.entries(state.comments).forEach(([reqId, comments]) => {
    const lastViewed = parseInt(localStorage.getItem(unreadKey(reqId)) || '0');
    const hasNew = Object.values(comments || {}).some(c => c.createdAt > lastViewed && c.authorUid !== state.uid);
    if (hasNew) state.unreadComments.add(reqId);
    else state.unreadComments.delete(reqId);
  });
}
function toggleComments(reqId) {
  if (state.expandedItems.has(reqId)) {
    state.expandedItems.delete(reqId);
  } else {
    state.expandedItems.add(reqId);
    markCommentsSeen(reqId);
  }
  renderRequests();
  renderHistory();
}
async function postComment(reqId, text, parentId) {
  if (!text.trim()) return;
  const ref = db.ref(`families/${state.familyId}/comments/${reqId}`);
  const cid = ref.push().key;
  // 注: 以前はここで requests/{id}/lastCommentAt も更新していたが、どこからも
  // 参照されておらず、requests リスナーの全再描画を無駄に誘発するだけなので廃止。
  await dbOp(ref.child(cid).set({
    text: text.trim(),
    authorUid: state.uid,
    authorEmoji: state.profile.emoji,
    authorName: state.profile.name,
    createdAt: now(),
    parentId: parentId || null
  }), "コメントを送信できませんでした");
}
// 2つの requests スナップショットの差が「reactions だけ」かを判定する。
// リアクション1タップでリスト全体を作り直すのを避けるために使う。
function onlyReactionsChanged(prev, next) {
  const keys = new Set([...Object.keys(prev || {}), ...Object.keys(next || {})]);
  let sawReactionChange = false;
  for (const k of keys) {
    const a = (prev || {})[k], b = (next || {})[k];
    if (!a || !b) return false; // 追加/削除は通常の再描画へ
    const { reactions: ra, ...restA } = a;
    const { reactions: rb, ...restB } = b;
    if (JSON.stringify(restA) !== JSON.stringify(restB)) return false;
    if (JSON.stringify(ra || {}) !== JSON.stringify(rb || {})) sawReactionChange = true;
  }
  return sawReactionChange;
}

// ===== Notification diff =====
// 呼び出し側で初回スナップショットを除外しているため、ここでは差分のみ通知する。
function detectAndNotify(prev, next) {
  Object.entries(next).forEach(([id, r]) => {
    const before = prev[id];
    const requesterName = memberName(r.requestedBy);
    if (!before) {
      if (r.requestedBy !== state.uid) {
        showToast(`📣 ${requesterName}さんが依頼: ${r.name}`, { urgent: !!r.urgent });
      }
      return;
    }
    if (before.status !== r.status) {
      if (r.status === "claimed" && r.claimedBy && r.claimedBy !== state.uid) {
        showToast(`🙋 ${memberName(r.claimedBy)}さんが「${r.name}」に立候補しました`);
      } else if (r.status === "done" && r.completedBy && r.completedBy !== state.uid) {
        showToast(`✅ ${memberName(r.completedBy)}さんが「${r.name}」を買ってきました！`);
      } else if (r.status === "open" && before.status === "claimed") {
        showToast(`↩️ 「${r.name}」の担当が外れました`);
      }
    }
    // 自分が完了した物に家族から「ありがとう」リアクションが付いたら知らせる
    if (r.completedBy === state.uid) {
      const prevReactions = before.reactions || {};
      Object.entries(r.reactions || {}).forEach(([uid, emoji]) => {
        if (uid !== state.uid && prevReactions[uid] !== emoji) {
          showToast(`${emoji} ${memberName(uid)}さんから「${r.name}」にありがとう！`);
        }
      });
    }
  });
}
function memberName(uid) {
  if (!uid) return "";
  const m = state.family && state.family.members && state.family.members[uid];
  return m ? m.name : "誰か";
}
// 絵文字も DB 由来の文字列なので innerHTML へ入れる前にエスケープする（XSS対策）
function memberEmoji(uid) {
  const m = state.family && state.family.members && state.family.members[uid];
  return m && m.emoji ? escapeHtml(m.emoji) : "👤";
}

// ===== How-to modal =====
function openHowto() {
  $("howto-modal").classList.add("open");
  $("howto-modal-backdrop").classList.add("open");
}
function closeHowto() {
  $("howto-modal").classList.remove("open");
  $("howto-modal-backdrop").classList.remove("open");
}
