// おうちのおつかい — カテゴリ選択・追加/編集シート・依頼CRUD
// 元 app.js の 702〜1133行目。index.html の <script> 順で他の app-*.js と読み込み順が保証される
// （クラシックスクリプトなのでグローバルスコープを共有。type="module" にはしていない）。

// ===== Category =====
// 固定3種のカテゴリ。新規追加は食品を初期選択し、編集時は保存済みの値を表示する。
// （選ばずに保存して意図せず未分類になる、を防ぐため。当てはまるものが無ければ
// 「📦 その他」を選ぶ。「未分類」という選択肢は別途用意しない）。
const CATEGORY = {
  food:  { emoji: "🍎", label: "食品",   order: 0 },
  daily: { emoji: "🧻", label: "日用品", order: 1 },
  other: { emoji: "📦", label: "その他", order: 2 },
};
const CATEGORY_NONE_ORDER = 3; // 未分類（"none" またはカテゴリ未設定）はカテゴリ付きの後ろに並べる
const DEFAULT_CATEGORY = "food";
let selectedCategory = DEFAULT_CATEGORY;

function setSelectedCategory(cat) {
  selectedCategory = cat && CATEGORY[cat] ? cat : null;
  document.querySelectorAll("#new-category .cat-chip").forEach((b) => {
    b.classList.toggle("selected", b.dataset.cat === selectedCategory);
  });
}
function wireCategoryChips() {
  document.querySelectorAll("#new-category .cat-chip").forEach((b) => {
    b.addEventListener("click", () => {
      // 必須項目なので、選択済みのチップを押しても解除しない。
      setSelectedCategory(b.dataset.cat);
    });
  });
}
function categoryOrder(r) {
  return r.category && CATEGORY[r.category] ? CATEGORY[r.category].order : CATEGORY_NONE_ORDER;
}

// ===== 行き先（家族共通の登録制。カテゴリと違い固定3種ではなく、設定タブで自由に追加/削除する） =====
// 未設定でも困らない任意項目のため、カテゴリのような選択必須にはしない。
let selectedDestination = null;

// 登録順そのまま（destinations は push キーなので createdAt で並べる）を「行き先の並び順」とする。
// 買い物リストのグルーピング順も、設定タブの表示順もこれに合わせて一貫させる。
function sortedDestinations() {
  return Object.entries(state.destinations || {})
    .map(([id, d]) => ({ id, ...d }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
function destinationOrder(r) {
  if (!r.destination) return Infinity; // 行き先未設定は各カテゴリの最後にまとめる
  const idx = sortedDestinations().findIndex((d) => d.id === r.destination);
  return idx === -1 ? Infinity : idx; // 削除済みの行き先を指していた場合も末尾扱い
}
function destinationName(r) {
  const d = state.destinations && state.destinations[r.destination];
  return d ? d.name : null;
}

// カテゴリ（#new-category）とは違い、行き先は家族ごとに件数も内容も変わるため、
// シートを開くたびに現在の登録状況からチップを作り直し、その場で選択を配線する。
function renderNewDestinationPicker() {
  selectedDestination = null;
  const el = $("new-destination");
  const dests = sortedDestinations();
  // 行き先を1件も登録していない家族には、行ごと出さない（説明文だけの行を増やさない）
  $("new-destination-wrap").style.display = dests.length ? "" : "none";
  el.innerHTML = dests.map((d) => `<button type="button" class="cat-chip" data-dest="${d.id}">🏬 ${escapeHtml(d.name)}</button>`).join("");
  el.querySelectorAll(".cat-chip").forEach((b) => {
    b.addEventListener("click", () => {
      const willSelect = !b.classList.contains("selected");
      el.querySelectorAll(".cat-chip").forEach((c) => c.classList.remove("selected"));
      selectedDestination = willSelect ? b.dataset.dest : null;
      if (willSelect) b.classList.add("selected");
    });
  });
}
// 編集シートを開いたときなど、既存の選択値を反映したい場合に呼ぶ
function setSelectedDestination(id) {
  selectedDestination = id && state.destinations[id] ? id : null;
  $("new-destination").querySelectorAll(".cat-chip").forEach((b) => {
    b.classList.toggle("selected", b.dataset.dest === selectedDestination);
  });
}

// 設定タブ: 行き先リストの表示（追加・削除）
function renderDestinationSettings() {
  const el = $("destination-list");
  if (!el) return;
  const dests = sortedDestinations();
  el.innerHTML = dests.length
    ? dests.map((d) => `<span class="dest-chip">🏬 ${escapeHtml(d.name)}<button data-del-dest="${d.id}" aria-label="「${escapeHtml(d.name)}」を削除">×</button></span>`).join("")
    : `<p class="muted" style="font-size:12px;margin:0;">まだ行き先が登録されていません。</p>`;
  el.querySelectorAll("[data-del-dest]").forEach((b) => {
    b.addEventListener("click", () => deleteDestination(b.dataset.delDest));
  });
}
async function addDestination() {
  const input = $("new-destination-name");
  const name = input.value.trim();
  if (!name) return showToast("行き先の名前を入力してください");
  if (Object.values(state.destinations || {}).some((d) => d && d.name === name)) {
    showToast(`「${name}」はもう登録されています`, { sound: false });
    return;
  }
  const ref = familyRef().child("destinations").push();
  if (!(await dbOp(ref.set({ name, createdAt: now(), createdBy: state.uid }), "登録できませんでした"))) return;
  input.value = "";
  showToast(`🏬 「${name}」を登録しました`, { sound: false });
}
// 削除済みの行き先を使っていた依頼・ストック・よく買うものは「行き先未設定」扱いに
// 戻るだけでデータ自体は消えないが、破壊的操作（削除）のルール（docs/rules/ui.md）に
// 従い confirm を挟む。
async function deleteDestination(id) {
  const d = state.destinations[id];
  if (!d) return;
  if (!confirm(`「${d.name}」を削除しますか？\n\nこの行き先が設定されていた項目は「行き先未設定」に戻ります。`)) return;
  await dbOp(familyRef().child("destinations/" + id).remove(), "削除できませんでした");
  showToast(`「${d.name}」を削除しました`, { sound: false });
}

// ===== Bottom sheet =====
// 任意項目の折りたたみ。開くたびに閉じた状態から始める（ファーストビューに品名・カテゴリ・
// 追加ボタンを収めるため）。編集で任意項目に値が入っているときだけ自動で開く。
// 写真は基本の位置（カテゴリの下）に出すため、開閉判定・要約からは外している
function hasOptionalFieldValues() {
  return !!(
    $("new-budget").value.trim() || $("new-brand").value.trim() || $("new-memo").value.trim() ||
    $("new-assignee").value ||
    document.querySelector("#new-destination .cat-chip.selected") ||
    ($("new-cycle-wrap").style.display !== "none" && $("new-cycle-days").value.trim())
  );
}
// 閉じているときに「何が設定済みか」を1行で見せる（設定あり: 行き先・メモ）
function updateMoreFieldsSummary() {
  const set = [];
  if (document.querySelector("#new-destination .cat-chip.selected")) set.push("行き先");
  if ($("new-budget").value.trim()) set.push("予算");
  if ($("new-brand").value.trim()) set.push("ブランド");
  if ($("new-memo").value.trim()) set.push("メモ");
  if ($("new-assignee").value) set.push("担当");
  if ($("new-cycle-wrap").style.display !== "none" && $("new-cycle-days").value.trim()) set.push("買う間隔");
  const open = $("more-fields").classList.contains("open");
  $("more-fields-summary").textContent = !open && set.length ? "設定あり: " + set.join("・") : "";
}
function setMoreFieldsOpen(open) {
  $("more-fields").classList.toggle("open", !!open);
  const btn = $("btn-more-fields");
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.querySelector(".fold-toggle-mark").textContent = open ? "－" : "＋";
  $("more-fields-label").textContent = open ? "くわしい設定を閉じる" : "くわしく設定（行き先・メモ・予算など）";
  updateMoreFieldsSummary();
}
function toggleMoreFields() { setMoreFieldsOpen(!$("more-fields").classList.contains("open")); }

function resetSheetToAddMode() {
  editingRequestId = null;
  shortcutMode = false;
  editingShortcutId = null;
  document.querySelector("#sheet-add .sheet-title").textContent = "🛍️ おつかいを追加";
  $("btn-add-request").textContent = "追加する";
  $("new-name").value = "";
  $("new-memo").value = "";
  $("new-budget").value = "";
  $("new-brand").value = "";
  $("new-urgent").checked = false;
  $("new-diff").value = "normal";
  $("new-assignee").value = "";
  setSelectedCategory(DEFAULT_CATEGORY);
  renderNewDestinationPicker();
  setReqPhotoPreview("");
  pendingReqPhoto = null;
  existingReqPhotoUrl = "";
  $("new-cycle-wrap").style.display = "none";
  $("new-cycle-days").value = "";
  $("new-continue-wrap").style.display = "none"; // 「おつかいを追加」モードのときだけ openSheet() が表示する
  if ($("btn-bulk-float")) $("btn-bulk-float").hidden = true;
  $("new-continue-add").checked = false;
  setMoreFieldsOpen(false);   // 任意項目は閉じた状態から（値のリセットが済んでから要約を更新する）
}

// 追加/編集シートの写真プレビュー。url が空なら「タップして選ぶ」に戻す。
function setReqPhotoPreview(url) {
  const wrap = $("req-photo-preview-wrap");
  const clear = $("btn-req-photo-clear");
  if (!wrap) return;
  if (url) {
    wrap.innerHTML = `<img class="photo-preview" src="${escapeHtml(url)}" alt="プレビュー" />`;
    if (clear) clear.style.display = "";
  } else {
    wrap.innerHTML = `<span class="photo-placeholder">📷 タップして写真を選ぶ</span>`;
    if (clear) clear.style.display = "none";
  }
  const input = $("req-photo-input");
  if (input && !url) input.value = "";
}

// 一覧の行に出す写真サムネイル。
// バッジだけだと「写真がある」ことに気づけないので、中身を小さく見せる。
// タップ領域は44px（ui.md）。押すと拡大表示が開く。
function photoThumbHtml(r) {
  if (!r.photoUrl) return "";
  return `<button class="photo-thumb" data-photo="${escapeHtml(r.photoUrl)}" aria-label="${escapeHtml(r.name)}の写真を見る">
    <img src="${escapeHtml(r.photoUrl)}" alt="" loading="lazy" />
  </button>`;
}

// 写真を拡大して見る（買い物中に細部を確かめたいことがあるため）
function openPhotoViewer(url) {
  if (!url) return;
  $("photo-viewer-img").src = url;
  $("photo-viewer").classList.add("open");
}
function closePhotoViewer() {
  $("photo-viewer").classList.remove("open");
  $("photo-viewer-img").src = "";
}
// 指名セレクト（#new-assignee）にメンバー一覧を注入する（自分は除外）
function populateAssigneeSelect(suffix = "に頼む") {
  const sel = $("new-assignee");
  sel.innerHTML = '<option value="">👥 誰でもOK（指名なし）</option>';
  const members = state.family && state.family.members ? state.family.members : {};
  Object.entries(members).forEach(([uid, m]) => {
    if (uid === state.uid) return;
    const opt = document.createElement("option");
    opt.value = uid;
    opt.textContent = (m.emoji || "👤") + " " + (m.name || "メンバー") + suffix;
    sel.appendChild(opt);
  });
}
function openSheet() {
  // closeSheet 側のリセットに頼らず、開くときにも明示的にクリーンな追加モードにする
  resetSheetToAddMode();
  populateAssigneeSelect();
  $("new-continue-wrap").style.display = ""; // 編集・よく買うもの登録では出さない
  if ($("btn-bulk-float")) $("btn-bulk-float").hidden = $("btn-bulk-float").disabled;
  $("sheet-add").classList.add("open");
  $("sheet-backdrop").classList.add("open");
  $("btn-add-float").classList.add("open");
  setTimeout(() => { if ($("sheet-add")?.classList.contains("open")) $("new-name").focus(); }, 350);
}
function closeSheet() {
  $("sheet-add").classList.remove("open");
  $("sheet-backdrop").classList.remove("open");
  $("btn-add-float").classList.remove("open");
  resetSheetToAddMode();
}

// ===== Request CRUD =====
// Firebase 書き込みの共通エラーハンドラ。
// 失敗（権限・通信）をユーザーに知らせずに成功トーストを出さないため、
// 書き込みは必ずこれを通し、false が返ったら後続処理を中断する。
async function dbOp(promise, errMsg = "保存できませんでした") {
  try { await promise; return true; }
  catch (e) {
    console.error(errMsg, e);
    const denied = e && e.code === "PERMISSION_DENIED";
    showToast(`⚠️ ${errMsg}${denied ? "（権限がありません）" : "。通信環境を確認してください"}`);
    return false;
  }
}

// 写真のアップロード。失敗しても依頼の作成自体は続ける（写真は任意なので、
// Storage の権限やオフラインで転んだときに「追加できない」にしてしまわない）。
async function uploadRequestPhoto(file, requestId) {
  showToast("写真をアップロード中...", { sound: false });
  try {
    return await uploadPhoto(file, `families/${state.familyId}/requests/${requestId}`);
  } catch (e) {
    console.error("photo upload failed", e);
    showToast("⚠️ 写真だけアップロードできませんでした（内容は保存されます）");
    return null;
  }
}

let addingRequest = false; // 二度押し防止
async function addRequest() {
  const name = $("new-name").value.trim();
  if (!name) return showToast("品名を入力してください");
  if (!selectedCategory) return showToast("カテゴリを選んでください");
  if (addingRequest) return;
  addingRequest = true;
  try {
    const diff = $("new-diff").value;
    const urgent = $("new-urgent").checked;
    const memo = $("new-memo").value.trim();
    const budget = parseInt($("new-budget").value, 10);
    const brand = $("new-brand").value.trim();
    const id = familyRef().child("requests").push().key;
    const ts = now();
    const assignedTo = $("new-assignee").value;
    const req = { name, diff, urgent, status: "open", requestedBy: state.uid, requestedAt: ts };
    if (memo) req.memo = memo;
    if (budget > 0) req.budget = budget;
    if (brand) req.brand = brand;
    if (assignedTo) req.assignedTo = assignedTo;
    req.category = selectedCategory;
    if (selectedDestination) req.destination = selectedDestination;
    if (pendingReqPhoto) {
      // File なら実写真としてアップロード、文字列なら選んだイラストのパスをそのまま使う
      const url = pendingReqPhoto instanceof File ? await uploadRequestPhoto(pendingReqPhoto, id) : pendingReqPhoto;
      if (url) req.photoUrl = url;
    }
    if (!(await dbOp(familyRef().child("requests/" + id).set(req), "追加できませんでした"))) return;
    bumpStat("requestedCount");
    // 「🔁 続けて追加する」が ON なら、まとめ買い用にシートを開いたまま次の品名入力へ進む。
    // カテゴリ・行き先は同じ買い物で繰り返し使うことが多いので残し、それ以外の
    // 品ごとの入力（写真・手間・急ぎ・予算・ブランド・メモ・担当者）だけをクリアする
    if ($("new-continue-add").checked) {
      $("new-name").value = "";
      $("new-diff").value = "normal";
      $("new-urgent").checked = false;
      $("new-memo").value = "";
      $("new-budget").value = "";
      $("new-brand").value = "";
      $("new-assignee").value = "";
      setReqPhotoPreview("");
      pendingReqPhoto = null;
      existingReqPhotoUrl = "";
      updateMoreFieldsSummary();
      showToast(`🛒 「${name}」を追加しました（続けて入力できます）`, { sound: false });
      $("new-name").focus();
    } else {
      $("new-name").value = "";
      $("new-memo").value = "";
      $("new-budget").value = "";
      $("new-brand").value = "";
      $("new-urgent").checked = false;
      $("new-assignee").value = "";
      closeSheet();
      showToast("追加しました 🛒", { sound: false });
    }
  } finally {
    addingRequest = false;
  }
}
// ===== まとめて追加（貼り付け取り込み） =====
// 1行1品のテキスト（買い物メモ・レシピの材料リストなど）を貼ると、
// 品名と分量メモに分けてプレビューし、選んだ品だけを一括追加する。
// 品名には材料名だけを入れ、分量はメモへ回す（品名に分量を混ぜると
// ストック・よく買うもの・購入間隔の名前照合が一致しなくなるため）。
// 家庭ごとのレシピや材料データはここに持たない。汎用パーサだけ。
let bulkItems = [];          // プレビュー中の品目 {name, memo, selected, badges[]}
let bulkCategory = "food";   // まとめて追加する全品のカテゴリ
let addingBulk = false;      // 二度押し防止

const BULK_QTY_RE = /^(.*?)[\s　]+((?:約)?[0-9０-９]+(?:[.,][0-9０-９]+)?(?:\s*[〜~\-]\s*[0-9０-９]+(?:[.,][0-9０-９]+)?)?\s*(?:kg|g|ml|l|L|個|本|片|枚|袋|パック|缶|瓶|束|株|玉|切れ|尾|匹|膳|合|ロール|箱|セット)(?:[・／/].*)?|(?:大さじ|小さじ)\s*[0-9０-９¼½¾⅓]+(?:[・／/].*)?|適量|少々|お好みで)$/;

function normalizeBulkName(name) {
  return String(name || "").normalize("NFKC").replace(/[\s　]/g, "").toLowerCase();
}

// 1行を {name, memo} に分ける。分量らしき末尾と括弧書きはメモへ回す。
function splitBulkLine(line) {
  let text = line.trim();
  let memoParts = [];
  // 末尾の括弧書き（例: セロリ 1本（茎）／粉チーズ（任意））
  const paren = text.match(/^(.*?)[（(]([^）)]*)[）)]\s*$/);
  if (paren && paren[1].trim()) {
    text = paren[1].trim();
    if (paren[2].trim()) memoParts.push(paren[2].trim());
  }
  const m = text.match(BULK_QTY_RE);
  if (m && m[1].trim()) {
    return { name: m[1].trim(), memo: [m[2].trim(), ...memoParts].join("・") };
  }
  return { name: text, memo: memoParts.join("・") };
}

// 貼り付けテキスト全体を品目配列にする。
// - 箇条書き記号（- [ ] / □ / ・ / 番号）は剥がす
// - [x] 済みの行と「在庫確認」見出し以降の行は、初期状態で未選択にする
// - 「塩・こしょう（在庫確認）」のように・で並んだ行は品ごとに分ける
// - 同じ品名が複数行あれば1品にまとめ、分量メモを＋でつなぐ
function parseBulkImportText(text) {
  const items = [];
  const byKey = new Map();
  let confirmSection = false;
  const pushItem = (name, memo, badges, selected) => {
    const key = normalizeBulkName(name);
    if (!key) return;
    if (byKey.has(key)) {
      const existing = byKey.get(key);
      if (memo && !existing.memo.split("＋").includes(memo)) {
        existing.memo = existing.memo ? existing.memo + "＋" + memo : memo;
      }
      for (const b of badges) if (!existing.badges.includes(b)) existing.badges.push(b);
      existing.selected = existing.selected && selected;
      return;
    }
    const item = { name: name.slice(0, 60), memo: memo.slice(0, 200), badges: [...badges], selected };
    byKey.set(key, item);
    items.push(item);
  };
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    // 見出し行（在庫確認…: など）は品目ではなく区切りとして扱う
    if (/^在庫確認/.test(line) && /[:：]$/.test(line)) { confirmSection = true; continue; }
    if (/^#{1,6}\s/.test(line) || (/[:：]$/.test(line) && !/^[-*・□]/.test(line))) continue;
    let checked = false;
    const checkMatch = line.match(/^[-*・]?\s*\[([ xX])\]\s*/);
    if (checkMatch) {
      checked = checkMatch[1].toLowerCase() === "x";
      line = line.slice(checkMatch[0].length).trim();
    } else {
      line = line.replace(/^(?:[-*・□☐]|\d+[.)、])\s*/, "").trim();
    }
    if (!line) continue;
    const badges = [];
    if (checked) badges.push("購入済みの記載");
    if (confirmSection) badges.push("在庫確認");
    const selected = !checked && !confirmSection;
    // 「塩・こしょう（在庫確認）」形式: 分量が無く・で並ぶ行は品ごとに分ける
    const parenMemo = line.match(/^(.*?)[（(](在庫確認|任意)[）)]\s*$/);
    const body = parenMemo ? parenMemo[1].trim() : line;
    if (body.includes("・") && !/[0-9０-９¼½¾⅓]|大さじ|小さじ|適量|少々/.test(body)) {
      const parts = body.split("・").map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) {
        const itemBadges = parenMemo ? [...badges, parenMemo[2]] : badges;
        const itemSelected = selected && !(parenMemo && parenMemo[2] === "在庫確認");
        for (const part of parts) pushItem(part, "", itemBadges, itemSelected);
        continue;
      }
    }
    const { name, memo } = splitBulkLine(line);
    if (name) pushItem(name, memo, badges, selected);
  }
  // 既にリストにある品（未受託・買いに行く）は初期状態で未選択にする
  const existingNames = new Map();
  for (const r of Object.values(state.requests || {})) {
    if (r && (r.status === "open" || r.status === "claimed")) {
      existingNames.set(normalizeBulkName(r.name), r.status);
    }
  }
  for (const item of items) {
    const status = existingNames.get(normalizeBulkName(item.name));
    if (status) {
      item.badges.push(status === "claimed" ? "既にリストにある（買いに行く）" : "既にリストにある");
      item.selected = false;
    }
  }
  return items;
}

// ===== 家族限定レシピから生成 =====
// レシピ実データは families/{familyId}/recipes（家族メンバーだけ読み書き）に置き、
// 公開リポジトリには汎用の生成コードだけを持つ。材料は構造化データで、
// {key, name, qty(数値|[下限,上限]|null), unit, note, pantry, optional,
//  optionalGroup, variantGroup, variant, variantLabel, fixedQty, mergeName}。
// 将来 Muse のような家族メンバー用アカウントが同じデータを読み、
// チャット指示で requests へ一括追加できる形（source/batchId/batchNotify）を保つ。
let bulkMode = "paste";      // "paste" | "recipe"
let recipeSelections = {};   // recipeId -> {on, servings, variants:{}, groups:{}}

function captureBulkScope() {
  return { uid: state.uid, familyId: state.familyId, epoch: typeof familyListenerEpoch === "number" ? familyListenerEpoch : null };
}
function bulkScopeIsCurrent(scope) {
  return scope.epoch !== null && typeof familyListenerEpoch === "number" &&
    !!scope.uid && !!scope.familyId && scope.uid === state.uid &&
    scope.familyId === state.familyId && scope.epoch === familyListenerEpoch;
}
function resetBulkFamilyState() {
  bulkItems = [];
  recipeSelections = {};
  bulkMode = "paste";
  bulkCategory = "food";
  addingBulk = false;
  for (const id of ["bulk-text", "bulk-common-memo", "recipe-import-text"]) {
    const el = $(id);
    if (el) el.value = "";
  }
  if ($("bulk-sheet")?.classList.contains("open")) closeBulkSheet();
  if ($("recipe-list")) renderRecipeList();
  if ($("bulk-preview") && $("btn-bulk-add")) renderBulkPreview();
}

function recipeEntries() {
  return Object.entries(state.recipes || {})
    .filter(([, r]) => r && r.title && Array.isArray(r.ingredients))
    .sort((a, b) => String(a[1].title).localeCompare(String(b[1].title), "ja"));
}
function recipeVariantGroups(recipe) {
  const groups = new Map();
  for (const ing of recipe.ingredients || []) {
    if (!ing.variantGroup || !ing.variant) continue;
    if (!groups.has(ing.variantGroup)) groups.set(ing.variantGroup, new Map());
    const options = groups.get(ing.variantGroup);
    if (!options.has(ing.variant)) options.set(ing.variant, ing.variantLabel || ing.variant);
  }
  return groups;
}
function recipeOptionalGroups(recipe) {
  return [...new Set((recipe.ingredients || []).map((i) => i.optionalGroup).filter(Boolean))];
}
function ensureRecipeSelection(id, recipe) {
  if (!recipeSelections[id]) {
    const variants = {};
    for (const [group, options] of recipeVariantGroups(recipe)) {
      variants[group] = recipe.defaultVariant && options.has(recipe.defaultVariant)
        ? recipe.defaultVariant : [...options.keys()][0];
    }
    const groups = {};
    for (const g of recipeOptionalGroups(recipe)) groups[g] = true;
    recipeSelections[id] = {
      on: false,
      servings: Number(recipe.baseServings) > 0 ? Number(recipe.baseServings) : 2,
      variants, groups,
    };
  }
  return recipeSelections[id];
}

// 単位換算: 大さじ→小さじ×3。小麦粉の大さじは gramsPerTbsp（既定9g）でgへ寄せる。
function canonicalRecipeQty(ing, qty) {
  if (qty === null || qty === undefined) return { qty: null, unit: null };
  if (ing.unit === "tbsp" && (ing.key === "flour" || ing.gramsPerTbsp)) {
    return { qty: qty * (Number(ing.gramsPerTbsp) || 9), unit: "g" };
  }
  if (ing.unit === "tbsp") return { qty: qty * 3, unit: "tsp" };
  return { qty, unit: ing.unit || null };
}
function scaleRecipeQty(ing, factor) {
  if (ing.qty === null || ing.qty === undefined) return null;
  if (ing.fixedQty) return ing.qty; // 煮汁の水量など、人数で単純比例させない分量
  if (Array.isArray(ing.qty)) return ing.qty.map((v) => v * factor);
  return ing.qty * factor;
}
function roundRecipeQty(v, unit) {
  if (unit === "g" || unit === "ml") {
    if (v % 25 === 0) return v; // 375ml のような元の分量は丸めない
    return v >= 100 ? Math.round(v / 10) * 10 : Math.max(5, Math.round(v / 5) * 5);
  }
  if (unit === "tsp") return Math.round(v * 4) / 4;
  return Math.round(v * 2) / 2; // 個・本・片・枚などは0.5刻み
}
const RECIPE_FRACTIONS = { 0: "", 0.25: "¼", 0.5: "½", 0.75: "¾" };
function fmtRecipeNumber(v) {
  const whole = Math.floor(v);
  const frac = Math.round((v - whole) * 100) / 100;
  if (RECIPE_FRACTIONS[frac] !== undefined && frac !== 0) {
    return (whole ? whole : "") + RECIPE_FRACTIONS[frac];
  }
  return String(Math.round(v * 10) / 10);
}
function fmtRecipeQty(qty, unit) {
  if (qty === null || qty === undefined) return "";
  const vals = Array.isArray(qty) ? qty : [qty];
  const rounded = vals.map((v) => roundRecipeQty(v, unit));
  if (unit === "tsp") {
    if (rounded.length === 1 && rounded[0] >= 3) {
      return "大さじ" + fmtRecipeNumber(Math.round(rounded[0] / 3 * 2) / 2);
    }
    return "小さじ" + rounded.map(fmtRecipeNumber).join("〜");
  }
  const body = rounded.map(fmtRecipeNumber).join("〜");
  let hint = "";
  if (["個", "本", "片", "枚", "丁", "玉", "束", "株", "袋", "缶", "箱"].includes(unit)
      && rounded.some((v) => v % 1 !== 0)) {
    hint = "（買うなら" + Math.ceil(Math.max(...rounded)) + unit + "）";
  }
  return body + (unit || "") + hint;
}

// 選択中レシピから bulk プレビュー用アイテムを生成する。
// 常備品・ストックたっぷり・既にリストにある品は初期未選択。
function buildRecipeBulkItems() {
  const merged = new Map();
  for (const [id, recipe] of recipeEntries()) {
    const sel = ensureRecipeSelection(id, recipe);
    if (!sel.on) continue;
    const base = Number(recipe.baseServings) > 0 ? Number(recipe.baseServings) : sel.servings;
    const factor = sel.servings / base;
    const variantLabels = [];
    for (const [group, options] of recipeVariantGroups(recipe)) {
      const label = options.get(sel.variants[group]);
      if (label) variantLabels.push(label);
    }
    const srcText = recipe.title + " " + sel.servings + "人分"
      + (variantLabels.length ? "・" + variantLabels.join("・") : "");
    for (const ing of recipe.ingredients) {
      if (ing.variantGroup && sel.variants[ing.variantGroup] !== ing.variant) continue;
      if (ing.optionalGroup && sel.groups[ing.optionalGroup] === false) continue;
      const scaled = scaleRecipeQty(ing, factor);
      const canon = Array.isArray(scaled)
        ? { qty: scaled.map((v) => canonicalRecipeQty(ing, v).qty),
            unit: canonicalRecipeQty(ing, scaled[0]).unit }
        : canonicalRecipeQty(ing, scaled);
      const key = ing.key || normalizeBulkName(ing.name);
      const displayName = ing.mergeName || ing.name;
      // 「適量・少々」だけの材料は、同名の分量あり項目へ注記として寄せる
      let mapKey = key + "|" + (canon.unit || "none");
      if (canon.qty === null) {
        const existing = [...merged.keys()].find((k) => k.startsWith(key + "|"));
        if (existing) mapKey = existing;
      }
      if (!merged.has(mapKey)) {
        merged.set(mapKey, {
          key, name: displayName, qty: canon.qty, unit: canon.unit,
          notes: [], sources: [], pantryOnly: true, optional: !!ing.optional,
        });
      }
      const item = merged.get(mapKey);
      if (item.qty !== null && canon.qty !== null && item.sources.length > 0) {
        const a = Array.isArray(item.qty) ? item.qty : [item.qty, item.qty];
        const b = Array.isArray(canon.qty) ? canon.qty : [canon.qty, canon.qty];
        item.qty = (Array.isArray(item.qty) || Array.isArray(canon.qty))
          ? [a[0] + b[0], a[1] + b[1]] : item.qty + canon.qty;
      }
      if (ing.note && !item.notes.includes(ing.note)) item.notes.push(ing.note);
      if (!item.sources.includes(srcText)) item.sources.push(srcText);
      if (!ing.pantry) item.pantryOnly = false;
      if (!ing.optional) item.optional = false;
    }
  }
  const stockByName = new Map();
  for (const s of Object.values(state.stocks || {})) {
    if (s && s.name) stockByName.set(normalizeBulkName(s.name), s.level);
  }
  const existingNames = new Map();
  for (const r of Object.values(state.requests || {})) {
    if (r && (r.status === "open" || r.status === "claimed")) {
      existingNames.set(normalizeBulkName(r.name), r.status);
    }
  }
  return [...merged.values()].map((item) => {
    const qtyText = [fmtRecipeQty(item.qty, item.unit), ...item.notes]
      .filter(Boolean).join("・") || "適量";
    const badges = [];
    let selected = true;
    if (item.pantryOnly) { badges.push("在庫確認"); selected = false; }
    const stockLevel = stockByName.get(normalizeBulkName(item.name));
    if (stockLevel === "ok") { badges.push("ストックたっぷり"); selected = false; }
    else if (stockLevel === "low") badges.push("ストック残り少ない");
    else if (stockLevel === "out") badges.push("ストック切れてる");
    const existing = existingNames.get(normalizeBulkName(item.name));
    if (existing) {
      badges.push(existing === "claimed" ? "既にリストにある（買いに行く）" : "既にリストにある");
      selected = false;
    }
    if (item.optional) badges.push("任意");
    return {
      name: item.name.slice(0, 60),
      memo: [qtyText, item.sources.join("／")].filter(Boolean).join("｜").slice(0, 200),
      badges, selected, source: "recipe",
    };
  });
}

function renderRecipeList() {
  const wrap = $("recipe-list");
  if (!wrap) return;
  const entries = recipeEntries();
  if (!entries.length) {
    wrap.innerHTML = '<p class="muted" style="font-size:13px;">まだレシピがありません。下の「レシピを取り込む（JSON）」から登録できます。</p>';
    return;
  }
  wrap.innerHTML = entries.map(([id, recipe]) => {
    const sel = ensureRecipeSelection(id, recipe);
    const variantControls = [...recipeVariantGroups(recipe).entries()].map(([group, options]) => `
      <label class="recipe-control">${[...options.entries()].map(([value, label]) => `
        <span><input type="radio" name="recipe-variant-${escapeHtml(id)}-${escapeHtml(group)}"
          data-recipe-variant="${escapeHtml(id)}:${escapeHtml(group)}" value="${escapeHtml(value)}"
          ${sel.variants[group] === value ? "checked" : ""} /> ${escapeHtml(label)}</span>`).join("")}
      </label>`).join("");
    const groupControls = recipeOptionalGroups(recipe).map((g) => `
      <label class="recipe-control">
        <input type="checkbox" data-recipe-group="${escapeHtml(id)}:${encodeURIComponent(g)}"
          ${sel.groups[g] !== false ? "checked" : ""} /> ${escapeHtml(g)}も含める
      </label>`).join("");
    return `<section class="recipe-card">
      <div class="recipe-head">
        <label class="recipe-title">
          <input type="checkbox" data-recipe-on="${escapeHtml(id)}" ${sel.on ? "checked" : ""} />
          ${escapeHtml(recipe.title)}
        </label>
        <span class="recipe-base">${escapeHtml(recipe.baseLabel || (recipe.baseServings + "人分"))}</span>
        <button type="button" class="ghost tiny-btn" data-recipe-delete="${escapeHtml(id)}">削除</button>
      </div>
      ${sel.on ? `<div class="recipe-controls">
        <span class="recipe-stepper">
          <button type="button" class="ghost" data-recipe-step="${escapeHtml(id)}:-0.5" aria-label="人数を減らす">−</button>
          <output>${sel.servings}人分</output>
          <button type="button" class="ghost" data-recipe-step="${escapeHtml(id)}:0.5" aria-label="人数を増やす">＋</button>
        </span>
        ${variantControls}${groupControls}
      </div>` : ""}
    </section>`;
  }).join("");
}
function regenerateBulkFromRecipes() {
  bulkItems = buildRecipeBulkItems();
  renderBulkPreview();
}
function setBulkMode(mode) {
  bulkMode = mode === "recipe" ? "recipe" : "paste";
  document.querySelectorAll(".bulk-mode-btn").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.bulkMode === bulkMode));
  $("bulk-paste-section").style.display = bulkMode === "paste" ? "" : "none";
  $("bulk-recipe-section").style.display = bulkMode === "recipe" ? "" : "none";
  if (bulkMode === "recipe") {
    renderRecipeList();
    regenerateBulkFromRecipes();
  } else {
    bulkItems = parseBulkImportText($("bulk-text").value);
    renderBulkPreview();
  }
}

// 取り込みJSONの検証・サニタイズ。想定外のフィールドは落とし、
// 家庭データがそのまま保存されても表示・生成が壊れない形にそろえる。
function sanitizeRecipe(raw, index) {
  const where = (index + 1) + "件目";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(where + ": レシピはオブジェクトで指定してください");
  }
  const title = String(raw.title || "").trim().slice(0, 80);
  if (!title) throw new Error(where + ": title がありません");
  const baseServings = Number(raw.baseServings);
  if (!(baseServings >= 0.5 && baseServings <= 50)) {
    throw new Error(where + ": baseServings は0.5〜50で指定してください");
  }
  if (!Array.isArray(raw.ingredients) || !raw.ingredients.length || raw.ingredients.length > 100) {
    throw new Error(where + ": ingredients は1〜100件で指定してください");
  }
  const ingredients = raw.ingredients.map((ing, i) => {
    if (!ing || typeof ing !== "object") throw new Error(where + " 材料" + (i + 1) + ": 形式が違います");
    const name = String(ing.name || "").trim().slice(0, 60);
    if (!name) throw new Error(where + " 材料" + (i + 1) + ": name がありません");
    let qty = null;
    if (Array.isArray(ing.qty)) {
      if (ing.qty.length !== 2 || ing.qty.some((v) => !(Number(v) >= 0))) {
        throw new Error(where + " 材料" + (i + 1) + ": qty の範囲が違います");
      }
      qty = ing.qty.map(Number);
    } else if (ing.qty !== null && ing.qty !== undefined) {
      if (!(Number(ing.qty) >= 0)) throw new Error(where + " 材料" + (i + 1) + ": qty が違います");
      qty = Number(ing.qty);
    }
    const clean = {
      key: String(ing.key || normalizeBulkName(name)).trim().slice(0, 60),
      name, qty,
      unit: ing.unit ? String(ing.unit).trim().slice(0, 10) : null,
    };
    if (ing.note) clean.note = String(ing.note).trim().slice(0, 100);
    if (ing.pantry) clean.pantry = true;
    if (ing.optional) clean.optional = true;
    if (ing.optionalGroup) clean.optionalGroup = String(ing.optionalGroup).trim().slice(0, 40);
    if (ing.variantGroup && ing.variant) {
      clean.variantGroup = String(ing.variantGroup).trim().slice(0, 40);
      clean.variant = String(ing.variant).trim().slice(0, 40);
      if (ing.variantLabel) clean.variantLabel = String(ing.variantLabel).trim().slice(0, 40);
    }
    if (ing.fixedQty) clean.fixedQty = true;
    if (ing.mergeName) clean.mergeName = String(ing.mergeName).trim().slice(0, 60);
    if (Number(ing.gramsPerTbsp) > 0) clean.gramsPerTbsp = Number(ing.gramsPerTbsp);
    return clean;
  });
  const recipe = { title, baseServings, ingredients };
  if (raw.baseLabel) recipe.baseLabel = String(raw.baseLabel).trim().slice(0, 60);
  if (raw.sourceUrl) recipe.sourceUrl = String(raw.sourceUrl).trim().slice(0, 300);
  if (raw.defaultVariant) recipe.defaultVariant = String(raw.defaultVariant).trim().slice(0, 40);
  return recipe;
}
async function importRecipes() {
  const scope = captureBulkScope();
  if (!bulkScopeIsCurrent(scope)) return;
  const ref = familyRef();
  const text = $("recipe-import-text").value.trim();
  if (!text) return showToast("レシピJSONを貼り付けてください");
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { return showToast("JSONとして読めませんでした"); }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (!list.length || list.length > 20) return showToast("レシピは1〜20件で指定してください");
  let recipes;
  try { recipes = list.map((r, i) => sanitizeRecipe(r, i)); }
  catch (e) { return showToast("取り込めません: " + e.message); }
  const ts = now();
  const updates = {};
  for (const recipe of recipes) {
    const id = ref.child("recipes").push().key;
    updates["recipes/" + id] = { ...recipe, createdBy: scope.uid, createdAt: ts, updatedAt: ts };
  }
  if (!(await dbOp(ref.update(updates), "レシピを取り込めませんでした")) || !bulkScopeIsCurrent(scope)) return;
  $("recipe-import-text").value = "";
  showToast(`レシピを${recipes.length}件取り込みました 🍳`);
}
async function deleteRecipe(id) {
  const scope = captureBulkScope();
  if (!bulkScopeIsCurrent(scope)) return;
  const ref = familyRef();
  const recipe = (state.recipes || {})[id];
  if (!recipe) return;
  if (!confirm(`「${recipe.title}」を削除しますか？`)) return;
  if (!bulkScopeIsCurrent(scope)) return;
  if (!(await dbOp(ref.child("recipes/" + id).remove(), "レシピを削除できませんでした")) || !bulkScopeIsCurrent(scope)) return;
  delete recipeSelections[id];
  showToast("レシピを削除しました");
}

function renderBulkPreview() {
  const wrap = $("bulk-preview");
  if (!bulkItems.length) {
    wrap.innerHTML = '<p class="muted" style="font-size:13px;">'
      + (bulkMode === "recipe"
        ? "レシピを選ぶと、ここに材料が並びます。追加する品だけにチェックが入ります。"
        : "貼り付けると、ここに品目が並びます。追加する品だけにチェックが入ります。")
      + "</p>";
  } else {
    wrap.innerHTML = bulkItems.map((item, i) => `
      <div class="bulk-row">
        <label class="bulk-check">
          <input type="checkbox" data-bulk-check="${i}" ${item.selected ? "checked" : ""} />
        </label>
        <div class="bulk-fields">
          <input data-bulk-name="${i}" value="${escapeHtml(item.name)}" maxlength="60" aria-label="品名" />
          <input data-bulk-memo="${i}" value="${escapeHtml(item.memo)}" maxlength="200" placeholder="分量・メモ（任意）" aria-label="分量・メモ" />
          ${item.badges.length ? `<div class="bulk-badges">${item.badges.map((b) => `<span class="bulk-badge">${escapeHtml(b)}</span>`).join("")}</div>` : ""}
        </div>
      </div>`).join("");
  }
  updateBulkAddButton();
}
function updateBulkAddButton() {
  const count = bulkItems.filter((i) => i.selected && i.name.trim()).length;
  const btn = $("btn-bulk-add");
  if (!btn) return;
  btn.disabled = count === 0 || addingBulk;
  btn.textContent = count ? `${count}品をまとめて追加する` : "追加する品を選んでください";
}
function openBulkSheet() {
  if (!$("btn-bulk-float") || $("btn-bulk-float").disabled || $("bulk-sheet")?.hidden || $("bulk-sheet")?.inert) return;
  if (!bulkScopeIsCurrent(captureBulkScope()) || !$("bulk-sheet")) return;
  bulkCategory = "food";
  document.querySelectorAll("#bulk-category .cat-chip").forEach((chip) => {
    chip.classList.toggle("selected", chip.dataset.cat === bulkCategory);
  });
  setBulkMode(bulkMode);
  $("bulk-sheet").classList.add("open");
  $("sheet-backdrop").classList.add("open");
  const scope = captureBulkScope();
  if (bulkMode === "paste") setTimeout(() => {
    if (bulkScopeIsCurrent(scope) && $("bulk-sheet")?.classList.contains("open")) $("bulk-text")?.focus();
  }, 350);
}
function closeBulkSheet() {
  const sheet = $("bulk-sheet");
  if (sheet?.classList.contains("open")) {
    sheet.classList.remove("open");
    $("sheet-backdrop")?.classList.remove("open");
  }
}
async function addBulkRequests() {
  const scope = captureBulkScope();
  if (!bulkScopeIsCurrent(scope)) return;
  const ref = familyRef();
  const selected = bulkItems.filter((i) => i.selected && i.name.trim());
  if (!selected.length) return showToast("追加する品を選んでください");
  if (!bulkCategory) return showToast("カテゴリを選んでください");
  if (addingBulk) return;
  addingBulk = true;
  updateBulkAddButton();
  try {
    const commonMemo = $("bulk-common-memo").value.trim();
    const ts = now();
    // 同じ貼り付けの二重追加を防ぐためのバッチ識別子。
    // 通知は先頭の1品だけに batchNotify を付け、品数分連発させない。
    const batchId = (bulkMode === "recipe" ? "recipe-" : "bulk-")
      + ts + "-" + Math.random().toString(36).slice(2, 8);
    const updates = {};
    selected.forEach((item, index) => {
      const id = ref.child("requests").push().key;
      const memo = [item.memo.trim(), commonMemo].filter(Boolean).join("｜").slice(0, 200);
      const req = {
        name: item.name.trim().slice(0, 60), diff: "normal", urgent: false,
        status: "open", requestedBy: scope.uid, requestedAt: ts,
        category: bulkCategory, source: item.source || "bulk",
      };
      if (memo) req.memo = memo;
      if (selected.length > 1) {
        req.batchId = batchId;
        req.batchCount = selected.length;
        if (index === 0) req.batchNotify = true;
      }
      updates["requests/" + id] = req;
    });
    // Include the count in the same family-scoped atomic multi-path update.
    // A late acknowledgement must neither lose the count nor update a new family.
    updates["stats/" + scope.uid + "/requestedCount"] =
      firebase.database.ServerValue.increment(selected.length);
    if (!(await dbOp(ref.update(updates), "まとめて追加できませんでした")) || !bulkScopeIsCurrent(scope)) return;
    $("bulk-text").value = "";
    $("bulk-common-memo").value = "";
    bulkItems = [];
    for (const sel of Object.values(recipeSelections)) sel.on = false;
    closeBulkSheet();
    showToast(`${selected.length}品を追加しました 🛒`);
  } finally {
    if (bulkScopeIsCurrent(scope)) {
      addingBulk = false;
      updateBulkAddButton();
    }
  }
}

function openEditSheet(r) {
  editingRequestId = r.id;
  if ($("btn-bulk-float")) $("btn-bulk-float").hidden = true;
  populateAssigneeSelect();
  // フィールドに既存値を注入
  $("new-name").value = r.name || "";
  $("new-diff").value = r.diff || "normal";
  $("new-urgent").checked = !!r.urgent;
  $("new-memo").value = r.memo || "";
  $("new-budget").value = r.budget > 0 ? r.budget : "";
  $("new-brand").value = r.brand || "";
  $("new-assignee").value = r.assignedTo || "";
  setSelectedCategory(r.category || null);
  renderNewDestinationPicker();
  setSelectedDestination(r.destination || null);
  pendingReqPhoto = null;
  existingReqPhotoUrl = r.photoUrl || "";
  setReqPhotoPreview(existingReqPhotoUrl);
  setMoreFieldsOpen(hasOptionalFieldValues());
  // 編集モード UI
  document.querySelector("#sheet-add .sheet-title").textContent = "✏️ おつかいを編集";
  $("btn-add-request").textContent = "更新する";
  $("sheet-add").classList.add("open");
  $("sheet-backdrop").classList.add("open");
  $("btn-add-float").classList.add("open");
  setTimeout(() => $("new-name").focus(), 350);
}
async function updateRequest() {
  if (!editingRequestId) return;
  const name = $("new-name").value.trim();
  if (!name) return showToast("品名を入力してください");
  if (!selectedCategory) return showToast("カテゴリを選んでください");
  const diff = $("new-diff").value;
  const urgent = $("new-urgent").checked;
  const memo = $("new-memo").value.trim();
  const budget = parseInt($("new-budget").value, 10);
  const brand = $("new-brand").value.trim();
  const assignedTo = $("new-assignee").value;
  const updates = { name, diff, urgent };
  updates.memo = memo || null;
  updates.budget = budget > 0 ? budget : null;
  updates.brand = brand || null;
  updates.assignedTo = assignedTo || null;
  updates.category = selectedCategory;
  updates.destination = selectedDestination || null;
  if (pendingReqPhoto) {
    const url = pendingReqPhoto instanceof File ? await uploadRequestPhoto(pendingReqPhoto, editingRequestId) : pendingReqPhoto;
    if (url) updates.photoUrl = url;
  } else if (pendingReqPhoto === "" && existingReqPhotoUrl) {
    updates.photoUrl = null; // 「写真を外す」を押した
  }
  if (!(await dbOp(familyRef().child("requests/" + editingRequestId).update(updates), "更新できませんでした"))) return;
  closeSheet();
  showToast("更新しました ✏️");
}
// 同名のショートカットが既にあるか（⭐ボタンの表示と重複登録防止に使う）
function isShortcutRegistered(name) {
  if (!name) return false;
  return Object.values(state.shortcuts || {}).some((s) => s && s.name === name);
}

// よく買うものを登録したら、同名のストック項目を自動的に用意する。
// 二重管理（よく買うもの一覧とストック一覧を別々に手入力）を避け、既存の
// cycleDays ベースの「⏳ そろそろ切れるかも」予測（app-stock.js）がそのまま効くようにする。
// 品によって持つ期間が違うので、cycleDays を指定すればここで反映される。
// マッチングはストック本体と同じく品名の文字列一致（IDでの紐付けはしない）。
async function ensureStockForShortcut(name, cycleDays, category, destination) {
  const existing = Object.entries(state.stocks || {}).find(([, s]) => s && s.name === name);
  if (existing) {
    // 既にストックにある品なら、買う間隔だけ反映する（在庫レベルは変えない）
    if (cycleDays > 0) await updateStockCycle(existing[0], cycleDays);
    return;
  }
  const item = { name, level: "ok", updatedBy: state.uid, updatedAt: now() };
  if (category) item.category = category;
  if (destination) item.destination = destination;
  if (cycleDays > 0) { item.cycleDays = cycleDays; item.lastFilledAt = now(); }
  const id = familyRef().child("stocks").push().key;
  await dbOp(familyRef().child("stocks/" + id).set(item), "ストックへの登録に失敗しました");
}

// リスト上の項目を、その内容ごと「よく買うもの」に登録する
async function addShortcutFromRequest(id) {
  const r = state.requests[id];
  if (!r) return;
  if (isShortcutRegistered(r.name)) {
    showToast(`⭐ 「${r.name}」はもう登録されています`, { sound: false });
    return;
  }
  const entry = { name: r.name, diff: r.diff || "normal", urgent: !!r.urgent, createdAt: now(), createdBy: state.uid };
  if (r.memo) entry.memo = r.memo;
  if (r.budget > 0) entry.budget = r.budget;
  if (r.brand) entry.brand = r.brand;
  if (r.assignedTo) entry.assignedTo = r.assignedTo;
  if (r.category) entry.category = r.category;
  if (r.destination) entry.destination = r.destination;
  const ref = familyRef().child("shortcuts").push();
  if (!(await dbOp(ref.set(entry), "登録できませんでした"))) return;
  await ensureStockForShortcut(r.name, 0, r.category, r.destination); // 買う間隔はここでは指定しない（ストックタブから後で設定可）
  showToast(`⭐ 「${r.name}」をよく買うものに登録しました`, { sound: false });
  renderRequests();
  renderHistory();
}

async function addShortcut() {
  const name = $("new-name").value.trim();
  if (!name) return showToast("品名を入力してください");
  const diff = $("new-diff").value;
  const urgent = $("new-urgent").checked;
  const ref = familyRef().child("shortcuts").push();
  if (!(await dbOp(ref.set({ name, diff, urgent: urgent || false, createdAt: now(), createdBy: state.uid }), "登録できませんでした"))) return;
  closeSheet();
  showToast(`⭐ 「${name}」をショートカット登録しました`);
}
async function deleteShortcut(id) {
  await dbOp(familyRef().child("shortcuts/" + id).remove(), "削除できませんでした");
}
async function addFromShortcut(s) {
  const id = familyRef().child("requests").push().key;
  const req = { name: s.name, diff: s.diff || "normal", urgent: s.urgent || false, status: "open", requestedBy: state.uid, requestedAt: now() };
  if (s.memo) req.memo = s.memo;
  if (s.budget > 0) req.budget = s.budget;
  if (s.brand) req.brand = s.brand;
  if (s.assignedTo) req.assignedTo = s.assignedTo;
  if (s.category) req.category = s.category;
  if (s.destination) req.destination = s.destination;
  if (s.photoUrl) req.photoUrl = s.photoUrl;
  if (!(await dbOp(familyRef().child("requests/" + id).set(req), "追加できませんでした"))) return;
  bumpStat("requestedCount");
  showToast(`🛒 「${s.name}」を追加しました`);
}
function openShortcutRegisterSheet() {
  // resetSheetToAddMode() で写真プレビュー等も含めて確実にクリーンな状態にしてから、
  // ショートカット登録モードに上書きする（他のモードで選んだ写真が紛れ込むのを防ぐ）
  resetSheetToAddMode();
  shortcutMode = true;
  editingRequestId = null;
  populateAssigneeSelect("");
  $("new-cycle-wrap").style.display = "";
  // ショートカット登録モード UI
  document.querySelector("#sheet-add .sheet-title").textContent = "⭐ よく買うものを登録";
  $("btn-add-request").textContent = "登録する";
  $("sheet-add").classList.add("open");
  $("sheet-backdrop").classList.add("open");
  setTimeout(() => $("new-name").focus(), 350);
}
async function addShortcutFromSheet() {
  const name = $("new-name").value.trim();
  if (!name) return showToast("品名を入力してください");
  if (!selectedCategory) return showToast("カテゴリを選んでください");
  const diff = $("new-diff").value;
  const urgent = $("new-urgent").checked;
  const memo = $("new-memo").value.trim();
  const budget = parseInt($("new-budget").value, 10);
  const brand = $("new-brand").value.trim();
  const assignedTo = $("new-assignee").value;
  const cycleRaw = $("new-cycle-days").value.trim();
  if (cycleRaw && !(parseInt(cycleRaw, 10) >= 1 && parseInt(cycleRaw, 10) <= 365)) {
    showToast("買う間隔は1〜365日で入力してください");
    return;
  }
  const cycleDays = cycleRaw ? parseInt(cycleRaw, 10) : 0;
  const entry = { name, diff, urgent: urgent || false, createdAt: now(), createdBy: state.uid };
  if (memo) entry.memo = memo;
  if (budget > 0) entry.budget = budget;
  if (brand) entry.brand = brand;
  if (assignedTo) entry.assignedTo = assignedTo;
  entry.category = selectedCategory;
  if (selectedDestination) entry.destination = selectedDestination;
  const ref = familyRef().child("shortcuts").push();
  if (pendingReqPhoto) {
    const url = pendingReqPhoto instanceof File ? await uploadShortcutPhoto(pendingReqPhoto, ref.key) : pendingReqPhoto;
    if (url) entry.photoUrl = url;
  }
  if (!(await dbOp(ref.set(entry), "登録できませんでした"))) return;
  await ensureStockForShortcut(name, cycleDays, selectedCategory, selectedDestination);
  closeSheet();
  showToast(`⭐ 「${name}」をよく買うものに登録しました`);
}
// 既存のよく買うものを編集するシートを開く（編集モードでカード本体をタップしたとき）。
// 名前・カテゴリ・手間などを、カテゴリ必須化より前に登録された項目でも後から直せるようにする。
// 買う間隔は登録時に一度ストックへ渡すだけの値でショートカット自体には保存していないため、
// このシートでは出さない（ストックタブ側でいつでも設定できる）。
function openShortcutEditSheet(id) {
  const s = state.shortcuts[id];
  if (!s) return;
  // シートを閉じてから編集シートを開く（DOM順で sheet-add がこのシートより手前にあり、
  // 開いたままだと編集シートが背面に隠れて操作できないため。登録シートと同じ理由）
  closeShortcutSheet();
  resetSheetToAddMode();
  editingShortcutId = id;
  populateAssigneeSelect("");
  $("new-name").value = s.name || "";
  $("new-diff").value = s.diff || "normal";
  $("new-urgent").checked = !!s.urgent;
  $("new-memo").value = s.memo || "";
  $("new-budget").value = s.budget > 0 ? s.budget : "";
  $("new-brand").value = s.brand || "";
  $("new-assignee").value = s.assignedTo || "";
  setSelectedCategory(s.category || null);
  renderNewDestinationPicker();
  setSelectedDestination(s.destination || null);
  pendingReqPhoto = null;
  existingReqPhotoUrl = s.photoUrl || "";
  setReqPhotoPreview(existingReqPhotoUrl);
  setMoreFieldsOpen(hasOptionalFieldValues());
  document.querySelector("#sheet-add .sheet-title").textContent = "✏️ よく買うものを編集";
  $("btn-add-request").textContent = "更新する";
  $("sheet-add").classList.add("open");
  $("sheet-backdrop").classList.add("open");
  setTimeout(() => $("new-name").focus(), 350);
}
async function updateShortcut() {
  if (!editingShortcutId) return;
  const name = $("new-name").value.trim();
  if (!name) return showToast("品名を入力してください");
  if (!selectedCategory) return showToast("カテゴリを選んでください");
  const diff = $("new-diff").value;
  const urgent = $("new-urgent").checked;
  const memo = $("new-memo").value.trim();
  const budget = parseInt($("new-budget").value, 10);
  const brand = $("new-brand").value.trim();
  const assignedTo = $("new-assignee").value;
  const updates = { name, diff, urgent, category: selectedCategory };
  updates.memo = memo || null;
  updates.budget = budget > 0 ? budget : null;
  updates.brand = brand || null;
  updates.assignedTo = assignedTo || null;
  updates.destination = selectedDestination || null;
  if (pendingReqPhoto) {
    const url = pendingReqPhoto instanceof File ? await uploadShortcutPhoto(pendingReqPhoto, editingShortcutId) : pendingReqPhoto;
    if (url) updates.photoUrl = url;
  } else if (pendingReqPhoto === "" && existingReqPhotoUrl) {
    updates.photoUrl = null; // 「写真を外す」を押した
  }
  if (!(await dbOp(familyRef().child("shortcuts/" + editingShortcutId).update(updates), "更新できませんでした"))) return;
  closeSheet();
  showToast("更新しました ✏️");
}
async function uploadShortcutPhoto(file, shortcutId) {
  showToast("写真をアップロード中...", { sound: false });
  try {
    return await uploadPhoto(file, `families/${state.familyId}/shortcuts/${shortcutId}`);
  } catch (e) {
    console.error("photo upload failed", e);
    showToast("⚠️ 写真だけアップロードできませんでした（内容は保存されます）");
    return null;
  }
}
// 編集モード中、カードの写真をタップして選び直した画像をアップロードし、
// そのカードの photoUrl だけ差し替える（他の項目には影響しない）
async function replaceShortcutPhoto(shortcutId, file) {
  const s = state.shortcuts[shortcutId];
  if (!s) return;
  const url = await uploadShortcutPhoto(file, shortcutId);
  if (!url) return;
  if (!(await dbOp(familyRef().child("shortcuts/" + shortcutId + "/photoUrl").set(url), "写真を更新できませんでした"))) return;
  showToast(`📷 「${s.name}」の写真を変更しました`, { sound: false });
}
// 「イラストから選ぶ」で選んだパスをそのまま photoUrl に入れる（アップロード不要）
async function setShortcutIllustration(shortcutId, path) {
  const s = state.shortcuts[shortcutId];
  if (!s) return;
  if (!(await dbOp(familyRef().child("shortcuts/" + shortcutId + "/photoUrl").set(path), "写真を更新できませんでした"))) return;
  showToast(`🎨 「${s.name}」の写真を変更しました`, { sound: false });
}
// 誤操作防止: 削除×・写真の差し替えは「✏️ 編集」モードの中だけに表示する
let shortcutsEditMode = false;
// 編集モードで写真タップ→ファイル選択の間、どのカードを対象にしたかを覚えておく
// （カードごとに <input type=file> を用意せず、共有の1つを使い回すため）
let shortcutPhotoTargetId = null;

// ===== イラスト（shortcut-icons/）のライブラリ =====
// 🎨「イラストから選ぶ」ピッカーの一覧と、品名からの自動判定（キーワード）を1か所で持つ。
// 絵の実体は shortcut-icons/<file>.svg（薄い丸の中に絵文字1文字を置いたSVG）。
// 追加するときは: ①SVG を置く ②ここに1行足す ③sw.js の PRECACHE に足す。
// group は ICON_GROUPS のキー。ピッカーでは group ごとに見出しを付けて並べる。
// 絵文字は古い端末でも出やすいよう Unicode 13 以前を中心に選んでいる。
const ICON_GROUPS = {
  veg: "🥬 野菜",
  fruit: "🍎 果物",
  meat: "🍖 肉・魚・卵",
  dairy: "🥛 乳製品・パン・主食",
  ready: "🍱 調味料・加工食品",
  drink: "🧃 飲み物",
  sweet: "🍪 おやつ",
  daily: "🧻 日用品",
  care: "💊 健康・美容・ベビー",
  clean: "🧹 掃除・洗濯",
  home: "🏠 暮らし・衣類・文具",
  hobby: "🎈 行事・趣味・おでかけ",
};
const ICON_LIBRARY = [
  { file: "tomato", label: "トマト", group: "veg", keywords: ["トマト"] },
  { file: "carrot", label: "にんじん", group: "veg", keywords: ["にんじん", "人参", "ニンジン"] },
  { file: "onion", label: "たまねぎ", group: "veg", keywords: ["たまねぎ", "玉ねぎ", "玉葱", "タマネギ"] },
  { file: "cabbage", label: "キャベツ", group: "veg", keywords: ["キャベツ"] },
  { file: "lettuce", label: "レタス", group: "veg", keywords: ["レタス", "サニーレタス"] },
  { file: "potato", label: "じゃがいも", group: "veg", keywords: ["じゃがいも", "ジャガイモ", "じゃが芋", "馬鈴薯"] },
  { file: "sweetpotato", label: "さつまいも", group: "veg", keywords: ["さつまいも", "サツマイモ", "薩摩芋", "さつま芋"] },
  { file: "cucumber", label: "きゅうり", group: "veg", keywords: ["きゅうり", "キュウリ", "胡瓜"] },
  { file: "spinach", label: "ほうれん草", group: "veg", keywords: ["ほうれん草", "ホウレンソウ", "ほうれんそう", "小松菜", "こまつな", "ニラ", "にら", "水菜"] },
  { file: "broccoli", label: "ブロッコリー", group: "veg", keywords: ["ブロッコリー", "カリフラワー"] },
  { file: "avocado", label: "アボカド", group: "veg", keywords: ["アボカド"] },
  { file: "eggplant", label: "なす", group: "veg", keywords: ["なす", "ナス", "茄子"] },
  { file: "mushroom", label: "きのこ", group: "veg", keywords: ["きのこ", "キノコ", "しめじ", "シメジ", "えのき", "エノキ", "しいたけ", "椎茸", "まいたけ", "舞茸", "エリンギ", "マッシュルーム"] },
  { file: "corn", label: "とうもろこし", group: "veg", keywords: ["とうもろこし", "トウモロコシ", "コーン"] },
  { file: "garlic", label: "にんにく", group: "veg", keywords: ["にんにく", "ニンニク", "大蒜", "しょうが", "生姜", "ショウガ"] },
  { file: "pepper", label: "ピーマン", group: "veg", keywords: ["ピーマン", "パプリカ"] },
  { file: "chili", label: "とうがらし", group: "veg", keywords: ["唐辛子", "とうがらし", "鷹の爪", "一味", "七味"] },
  { file: "salad", label: "サラダ", group: "veg", keywords: ["サラダ", "カット野菜", "もやし", "モヤシ", "豆苗"] },
  { file: "daikon", label: "大根", group: "veg", keywords: ["大根", "だいこん", "ダイコン", "かぶ", "カブ", "ごぼう", "ゴボウ", "れんこん", "レンコン", "長ねぎ", "ねぎ", "ネギ"] },
  { file: "hakusai", label: "白菜", group: "veg", keywords: ["白菜", "はくさい", "ハクサイ", "チンゲン菜", "青梗菜"] },
  { file: "pumpkin", label: "かぼちゃ", group: "veg", keywords: ["かぼちゃ", "カボチャ", "南瓜"] },
  { file: "herb", label: "ハーブ・香味野菜", group: "veg", keywords: ["ハーブ", "バジル", "パクチー", "大葉", "しそ", "シソ", "ミント", "パセリ", "ローズマリー", "三つ葉", "みょうが"] },
  { file: "chestnut", label: "栗・ぎんなん", group: "veg", keywords: ["栗", "くり", "クリ", "マロン", "ぎんなん", "銀杏"] },
  { file: "olive", label: "オリーブ", group: "veg", keywords: ["オリーブ", "ピクルス"] },
  { file: "nuts", label: "ナッツ", group: "veg", keywords: ["ナッツ", "ピーナッツ", "アーモンド", "落花生", "くるみ", "カシューナッツ", "ミックスナッツ"] },
  { file: "seaweed", label: "海藻", group: "veg", keywords: ["わかめ", "ワカメ", "昆布", "こんぶ", "ひじき", "もずく", "めかぶ", "海藻", "とろろ昆布"] },
  { file: "apple", label: "りんご", group: "fruit", keywords: ["りんご", "リンゴ", "林檎"] },
  { file: "banana", label: "バナナ", group: "fruit", keywords: ["バナナ"] },
  { file: "strawberry", label: "いちご", group: "fruit", keywords: ["いちご", "イチゴ", "苺"] },
  { file: "grapes", label: "ぶどう", group: "fruit", keywords: ["ぶどう", "ブドウ", "葡萄", "シャインマスカット", "マスカット"] },
  { file: "orange", label: "みかん", group: "fruit", keywords: ["みかん", "ミカン", "蜜柑", "オレンジ", "デコポン", "グレープフルーツ"] },
  { file: "lemon", label: "レモン", group: "fruit", keywords: ["レモン", "ゆず", "柚子", "すだち", "かぼす", "ライム"] },
  { file: "peach", label: "もも", group: "fruit", keywords: ["もも", "モモ", "桃"] },
  { file: "pear", label: "なし", group: "fruit", keywords: ["梨", "ナシ", "洋なし", "洋梨", "ラ・フランス"] },
  { file: "cherry", label: "さくらんぼ", group: "fruit", keywords: ["さくらんぼ", "サクランボ", "チェリー"] },
  { file: "watermelon", label: "すいか", group: "fruit", keywords: ["すいか", "スイカ", "西瓜"] },
  { file: "melon", label: "メロン", group: "fruit", keywords: ["メロン"] },
  { file: "pineapple", label: "パイナップル", group: "fruit", keywords: ["パイナップル", "パイン"] },
  { file: "kiwi", label: "キウイ", group: "fruit", keywords: ["キウイ"] },
  { file: "mango", label: "マンゴー", group: "fruit", keywords: ["マンゴー"] },
  { file: "blueberry", label: "ブルーベリー", group: "fruit", keywords: ["ブルーベリー", "ラズベリー"] },
  { file: "persimmon", label: "柿", group: "fruit", keywords: ["柿", "かき", "カキ"] },
  { file: "coconut", label: "ココナッツ", group: "fruit", keywords: ["ココナッツ"] },
  { file: "driedfruit", label: "ドライフルーツ", group: "fruit", keywords: ["ドライフルーツ", "レーズン", "干し柿", "プルーン", "干しいも"] },
  { file: "fruitmix", label: "フルーツ", group: "fruit", keywords: ["フルーツ", "果物", "くだもの", "カットフルーツ", "フルーツ缶"] },
  { file: "chicken", label: "鶏肉", group: "meat", keywords: ["鶏肉", "とり肉", "鳥肉", "チキン", "鶏もも", "とりもも", "鶏むね", "とりむね", "ささみ", "手羽先", "手羽元", "手羽中", "鶏ひき肉", "唐揚げ", "からあげ"] },
  { file: "beef", label: "牛肉", group: "meat", keywords: ["牛肉", "ビーフ", "牛もも", "牛バラ", "牛ロース", "牛ひき肉", "牛タン", "牛すね", "牛こま", "ステーキ"] },
  { file: "pork", label: "豚肉", group: "meat", keywords: ["豚肉", "ぶた肉", "ポーク", "豚バラ", "豚ロース", "豚もも", "豚ひき肉", "豚こま", "とんかつ", "トンカツ"] },
  { file: "mince", label: "ひき肉", group: "meat", keywords: ["ひき肉", "挽肉", "合いびき", "合挽", "ミンチ", "お肉", "肉"] },
  { file: "bacon", label: "ベーコン・ハム", group: "meat", keywords: ["ベーコン", "ハム", "生ハム"] },
  { file: "sausage", label: "ウインナー", group: "meat", keywords: ["ウインナー", "ウィンナー", "ソーセージ", "フランクフルト"] },
  { file: "salmon", label: "サケ", group: "meat", keywords: ["サケ", "シャケ", "鮭", "サーモン"] },
  { file: "fish", label: "魚", group: "meat", keywords: ["魚", "さかな", "サバ", "鯖", "さんま", "秋刀魚", "アジ", "鯵", "ぶり", "ブリ", "たら", "タラ", "鱈", "イワシ", "鰯", "マグロ", "まぐろ", "鮪", "かつお", "カツオ", "鰹", "しらす", "ちりめん", "干物", "ししゃも"] },
  { file: "shrimp", label: "えび", group: "meat", keywords: ["えび", "エビ", "海老"] },
  { file: "squid", label: "いか・たこ", group: "meat", keywords: ["イカ", "烏賊", "たこ", "タコ", "蛸"] },
  { file: "crab", label: "かに", group: "meat", keywords: ["カニ", "蟹", "ホタテ", "ほたて", "帆立", "あさり", "アサリ", "しじみ", "シジミ"] },
  { file: "sushi", label: "刺身・寿司", group: "meat", keywords: ["刺身", "さしみ", "寿司", "すし", "お寿司"] },
  { file: "egg", label: "卵", group: "meat", keywords: ["卵", "たまご", "玉子"] },
  { file: "lamb", label: "ラム・骨付き肉", group: "meat", keywords: ["ラム", "羊", "ジンギスカン", "骨付き", "スペアリブ", "手羽"] },
  { file: "oyster", label: "牡蠣・貝", group: "meat", keywords: ["牡蠣", "かき", "カキ", "ホタテ", "ほたて", "帆立", "あさり", "アサリ", "しじみ", "シジミ", "はまぐり", "ムール貝", "貝"] },
  { file: "friedfood", label: "揚げ物", group: "meat", keywords: ["エビフライ", "フライ", "揚げ物", "天ぷら", "コロッケ", "メンチ", "とんかつ", "唐揚げ", "からあげ", "唐揚"] },
  { file: "nerimono", label: "練り物", group: "meat", keywords: ["ちくわ", "かまぼこ", "はんぺん", "練り物", "さつま揚げ", "おでん", "つみれ", "カニカマ", "魚肉ソーセージ"] },
  { file: "roe", label: "たらこ・いくら", group: "meat", keywords: ["たらこ", "明太子", "いくら", "数の子", "ししゃも", "うに"] },
  { file: "milk", label: "牛乳", group: "dairy", keywords: ["牛乳", "ミルク", "豆乳", "低脂肪乳"] },
  { file: "yogurt", label: "ヨーグルト", group: "dairy", keywords: ["ヨーグルト", "飲むヨーグルト", "R-1", "R1"] },
  { file: "cheese", label: "チーズ", group: "dairy", keywords: ["チーズ"] },
  { file: "butter", label: "バター", group: "dairy", keywords: ["バター", "マーガリン", "生クリーム"] },
  { file: "bread", label: "パン", group: "dairy", keywords: ["パン", "食パン", "ロールパン"] },
  { file: "croissant", label: "菓子パン", group: "dairy", keywords: ["クロワッサン", "菓子パン", "メロンパン", "あんパン", "デニッシュ"] },
  { file: "rice", label: "米", group: "dairy", keywords: ["米", "こめ", "コメ", "ごはん", "ご飯", "パックご飯", "もち", "餅"] },
  { file: "riceball", label: "おにぎり", group: "dairy", keywords: ["おにぎり", "おむすび", "海苔", "のり", "ノリ"] },
  { file: "noodle", label: "麺類", group: "dairy", keywords: ["ラーメン", "うどん", "そば", "蕎麦", "麺", "そうめん", "素麺", "焼きそば", "中華麺", "カップ麺", "カップヌードル", "インスタント"] },
  { file: "cereal", label: "シリアル", group: "dairy", keywords: ["シリアル", "グラノーラ", "コーンフレーク", "オートミール"] },
  { file: "flour", label: "粉類", group: "dairy", keywords: ["小麦粉", "薄力粉", "強力粉", "片栗粉", "パン粉", "天ぷら粉", "ホットケーキミックス", "ホットケーキ", "お好み焼き粉", "米粉"] },
  { file: "baguette", label: "バゲット", group: "dairy", keywords: ["バゲット", "フランスパン", "バタール"] },
  { file: "bagel", label: "ベーグル", group: "dairy", keywords: ["ベーグル", "プレッツェル"] },
  { file: "sandwich", label: "サンドイッチ", group: "dairy", keywords: ["サンドイッチ", "サンド", "ホットドッグ"] },
  { file: "burger", label: "ハンバーグ", group: "dairy", keywords: ["ハンバーグ", "ハンバーガー", "ミートボール"] },
  { file: "pasta", label: "パスタ", group: "dairy", keywords: ["パスタ", "スパゲッティ", "スパゲティ", "マカロニ", "ペンネ", "パスタソース"] },
  { file: "pancake", label: "ホットケーキ", group: "dairy", keywords: ["ホットケーキ", "パンケーキ", "ワッフル", "フレンチトースト"] },
  { file: "flatbread", label: "ナン・トルティーヤ", group: "dairy", keywords: ["ナン", "トルティーヤ", "ピタ", "タコス"] },
  { file: "cream", label: "生クリーム・練乳", group: "dairy", keywords: ["生クリーム", "ホイップ", "練乳", "コンデンスミルク", "スキムミルク"] },
  { file: "seasoning", label: "調味料", group: "ready", keywords: ["塩", "しお", "こしょう", "胡椒", "砂糖", "しょうゆ", "醤油", "味噌", "みそ", "みりん", "酢", "ソース", "ケチャップ", "マヨネーズ", "ドレッシング", "だし", "出汁", "つゆ", "めんつゆ", "ポン酢", "焼肉のたれ", "たれ", "タレ", "コンソメ", "鶏ガラ", "ごま油", "オリーブオイル", "サラダ油", "油", "調味料", "スパイス", "ふりかけ", "わさび", "からし", "しょうが"] },
  { file: "canned", label: "缶詰", group: "ready", keywords: ["缶詰", "ツナ缶", "トマト缶", "サバ缶", "缶"] },
  { file: "bento", label: "お弁当・惣菜", group: "ready", keywords: ["弁当", "惣菜", "お惣菜", "お総菜", "コロッケ", "唐揚"] },
  { file: "dumpling", label: "餃子・点心", group: "ready", keywords: ["餃子", "ぎょうざ", "ギョウザ", "シュウマイ", "焼売", "春巻き", "肉まん"] },
  { file: "curry", label: "カレー・ルウ", group: "ready", keywords: ["カレー", "ルウ", "ルー", "シチュー", "ハヤシ"] },
  { file: "pizza", label: "ピザ", group: "ready", keywords: ["ピザ"] },
  { file: "frozen", label: "冷凍食品", group: "ready", keywords: ["冷凍", "冷食", "氷"] },
  { file: "tofu", label: "豆腐・納豆", group: "ready", keywords: ["豆腐", "とうふ", "納豆", "なっとう", "油揚げ", "厚揚げ", "こんにゃく", "しらたき", "豆"] },
  { file: "retort", label: "レトルト・スープ", group: "ready", keywords: ["レトルト", "スープ", "味噌汁", "みそ汁", "お吸い物", "鍋の素", "鍋つゆ"] },
  { file: "soup", label: "スープの素", group: "ready", keywords: ["スープの素", "ブイヨン", "鍋", "鍋の素", "鍋つゆ", "ポトフ"] },
  { file: "pickles", label: "漬物", group: "ready", keywords: ["漬物", "つけもの", "キムチ", "梅干し", "たくあん", "ザーサイ", "らっきょう", "しば漬け"] },
  { file: "instant", label: "インスタント・レトルト", group: "ready", keywords: ["カップ麺", "カップヌードル", "インスタント", "レトルト", "パックご飯", "即席"] },
  { file: "spread", label: "ジャム・スプレッド", group: "ready", keywords: ["ジャム", "ピーナッツバター", "チョコスプレッド", "ヌテラ", "あんこ", "こしあん"] },
  { file: "mayo", label: "マヨ・ケチャップ", group: "ready", keywords: ["マヨネーズ", "マヨ", "ケチャップ", "マスタード", "タルタル", "ソース"] },
  { file: "oil", label: "油", group: "ready", keywords: ["サラダ油", "油", "オリーブオイル", "ごま油", "オイル", "ラード"] },
  { file: "water", label: "水", group: "drink", keywords: ["水", "ミネラルウォーター", "天然水", "炭酸水"] },
  { file: "juice", label: "ジュース", group: "drink", keywords: ["ジュース", "野菜ジュース", "カルピス"] },
  { file: "tea", label: "お茶", group: "drink", keywords: ["お茶", "麦茶", "緑茶", "茶", "紅茶", "烏龍茶", "ウーロン茶", "ほうじ茶", "ティーバッグ"] },
  { file: "coffee", label: "コーヒー", group: "drink", keywords: ["コーヒー", "珈琲", "ドリップ", "カフェオレ"] },
  { file: "soda", label: "炭酸・清涼飲料", group: "drink", keywords: ["コーラ", "サイダー", "炭酸", "ソフトドリンク", "スポーツドリンク", "ポカリ", "アクエリ"] },
  { file: "beer", label: "ビール", group: "drink", keywords: ["ビール", "発泡酒"] },
  { file: "wine", label: "ワイン", group: "drink", keywords: ["ワイン", "シャンパン", "スパークリング"] },
  { file: "sake", label: "お酒", group: "drink", keywords: ["日本酒", "酎ハイ", "チューハイ", "焼酎", "ハイボール", "ウイスキー", "お酒", "酒", "梅酒"] },
  { file: "bubbletea", label: "ミルクティー", group: "drink", keywords: ["タピオカ", "ミルクティー", "ミルクティ", "抹茶ラテ", "ラテ"] },
  { file: "energydrink", label: "エナジードリンク", group: "drink", keywords: ["エナジードリンク", "レッドブル", "モンスター", "リポビタン", "栄養ドリンク"] },
  { file: "sparkling", label: "シャンパン・スパークリング", group: "drink", keywords: ["シャンパン", "スパークリング", "シードル"] },
  { file: "cocktail", label: "カクテル・サワー", group: "drink", keywords: ["カクテル", "サワー", "レモンサワー", "梅酒", "カシス"] },
  { file: "babytea", label: "麦茶パック", group: "drink", keywords: ["麦茶パック", "ティーパック", "ティーバッグ", "水出し"] },
  { file: "honey", label: "はちみつ・ジャム", group: "sweet", keywords: ["はちみつ", "ハチミツ", "蜂蜜", "ジャム", "メープル", "シロップ"] },
  { file: "snack", label: "おやつ・お菓子", group: "sweet", keywords: ["おやつ", "お菓子", "おかし", "クッキー", "ビスケット", "菓子", "ラスク"] },
  { file: "chocolate", label: "チョコ", group: "sweet", keywords: ["チョコ"] },
  { file: "candy", label: "あめ・グミ", group: "sweet", keywords: ["あめ", "飴", "キャンディ", "グミ", "ガム", "ラムネ"] },
  { file: "chips", label: "スナック", group: "sweet", keywords: ["ポテチ", "ポテトチップス", "スナック", "じゃがりこ", "柿の種"] },
  { file: "icecream", label: "アイス", group: "sweet", keywords: ["アイス"] },
  { file: "cake", label: "ケーキ・デザート", group: "sweet", keywords: ["ケーキ", "シュークリーム", "ゼリー", "パフェ", "デザート"] },
  { file: "dango", label: "和菓子", group: "sweet", keywords: ["団子", "だんご", "大福", "和菓子", "まんじゅう", "饅頭", "どら焼き", "ようかん", "羊羹"] },
  { file: "senbei", label: "せんべい", group: "sweet", keywords: ["せんべい", "煎餅", "おかき", "あられ", "柿の種", "歌舞伎揚"] },
  { file: "pudding", label: "プリン", group: "sweet", keywords: ["プリン", "ババロア", "パンナコッタ", "杏仁"] },
  { file: "donut", label: "ドーナツ", group: "sweet", keywords: ["ドーナツ", "ミスド", "チュロス"] },
  { file: "popcorn", label: "ポップコーン", group: "sweet", keywords: ["ポップコーン"] },
  { file: "shavedice", label: "かき氷", group: "sweet", keywords: ["かき氷", "氷菓", "ガリガリ君", "シャーベット"] },
  { file: "pie", label: "パイ・タルト", group: "sweet", keywords: ["パイ", "タルト", "アップルパイ"] },
  { file: "muffin", label: "マフィン", group: "sweet", keywords: ["マフィン", "カップケーキ", "スコーン", "フィナンシェ", "マドレーヌ"] },
  { file: "gum", label: "ガム・ラムネ", group: "sweet", keywords: ["ガム", "ラムネ", "ミンティア", "フリスク", "タブレット"] },
  { file: "lollipop", label: "キャンディ", group: "sweet", keywords: ["キャンディ", "ペロペロ", "棒付き"] },
  { file: "toiletpaper", label: "トイレットペーパー", group: "daily", keywords: ["トイレットペーパー", "トイペ", "キッチンペーパー", "ペーパータオル"] },
  { file: "tissue", label: "ティッシュ", group: "daily", keywords: ["ティッシュ", "ティシュ", "ウェットティッシュ", "鼻セレブ"] },
  { file: "battery", label: "電池", group: "daily", keywords: ["電池", "バッテリー", "充電器", "充電"] },
  { file: "bulb", label: "電球", group: "daily", keywords: ["電球", "蛍光灯", "LED"] },
  { file: "wrap", label: "ラップ・ホイル", group: "daily", keywords: ["ラップ", "アルミホイル", "ホイル", "クッキングシート", "ジップロック", "保存袋", "ポリ袋", "フリーザーバッグ"] },
  { file: "pet", label: "ペット用品", group: "daily", keywords: ["ペット", "キャットフード", "ドッグフード", "猫砂", "ネコ砂", "ちゅーる", "えさ", "エサ", "餌", "ペットシーツ"] },
  { file: "bucket", label: "バケツ・洗面器", group: "daily", keywords: ["バケツ", "洗面器", "たらい", "洗い桶"] },
  { file: "candle", label: "ろうそく・線香", group: "daily", keywords: ["ろうそく", "キャンドル", "ローソク", "線香", "お線香", "マッチ"] },
  { file: "cable", label: "ケーブル・充電", group: "daily", keywords: ["延長コード", "ケーブル", "充電ケーブル", "コード", "電源タップ", "アダプター"] },
  { file: "phone", label: "スマホ用品", group: "daily", keywords: ["スマホ", "イヤホン", "USB", "SDカード", "フィルム", "スマホケース"] },
  { file: "tools", label: "工具・DIY", group: "daily", keywords: ["工具", "ドライバー", "ネジ", "釘", "接着剤", "ボンド", "ガムテープ", "養生テープ", "結束バンド", "ペンチ", "電動"] },
  { file: "flashlight", label: "懐中電灯・ライト", group: "daily", keywords: ["懐中電灯", "ライト", "ランタン", "非常用", "防災"] },
  { file: "scissors", label: "はさみ・爪切り", group: "daily", keywords: ["はさみ", "ハサミ", "カッター", "爪切り", "つめきり", "毛抜き", "耳かき"] },
  { file: "ink", label: "インク・用紙", group: "daily", keywords: ["インク", "プリンター", "コピー用紙", "用紙", "トナー", "写真用紙"] },
  { file: "sewing", label: "裁縫", group: "daily", keywords: ["裁縫", "糸", "針", "ボタン", "ミシン", "毛糸", "手芸"] },
  { file: "toilet", label: "トイレ用品", group: "daily", keywords: ["トイレ洗剤", "トイレクリーナー", "トイレマジックリン", "トイレ", "芳香剤", "消臭剤", "ブルーレット", "サンポール"] },
  { file: "bath", label: "入浴剤", group: "daily", keywords: ["入浴剤", "バスソルト", "バブ", "バスボム", "バスタオル", "風呂"] },
  { file: "newspaper", label: "新聞・チラシ", group: "daily", keywords: ["新聞", "チラシ", "フリーペーパー"] },
  { file: "soap", label: "せっけん", group: "care", keywords: ["石けん", "せっけん", "石鹸", "ハンドソープ", "ボディソープ", "ボディーソープ", "洗顔"] },
  { file: "shampoo", label: "シャンプー", group: "care", keywords: ["シャンプー", "リンス", "コンディショナー", "トリートメント", "ヘアオイル", "整髪"] },
  { file: "cosmetics", label: "化粧品", group: "care", keywords: ["化粧水", "乳液", "コスメ", "化粧", "ファンデ", "リップ", "日焼け止め", "クレンジング", "美容液", "ハンドクリーム"] },
  { file: "toothbrush", label: "歯ブラシ", group: "care", keywords: ["歯ブラシ", "歯みがき", "歯磨き", "はみがき", "マウスウォッシュ", "フロス", "歯間"] },
  { file: "razor", label: "カミソリ", group: "care", keywords: ["カミソリ", "かみそり", "髭剃り", "ヒゲ", "シェーバー", "替刃"] },
  { file: "mask", label: "マスク", group: "care", keywords: ["マスク"] },
  { file: "medicine", label: "くすり", group: "care", keywords: ["薬", "くすり", "風邪薬", "胃薬", "目薬", "サプリ", "ビタミン", "のど飴", "龍角散"] },
  { file: "contact", label: "コンタクト", group: "care", keywords: ["コンタクト", "洗浄液", "保存液"] },
  { file: "sanitary", label: "生理用品", group: "care", keywords: ["生理用品", "ナプキン", "タンポン", "おりもの"] },
  { file: "baby", label: "ベビー用品", group: "care", keywords: ["おむつ", "オムツ", "おしりふき", "離乳食", "ベビー"] },
  { file: "bandage", label: "絆創膏・ガーゼ", group: "care", keywords: ["絆創膏", "ばんそうこう", "バンドエイド", "ガーゼ", "包帯", "湿布", "テーピング", "キズパワーパッド"] },
  { file: "thermometer", label: "体温計・血圧計", group: "care", keywords: ["体温計", "血圧計", "パルスオキシメーター"] },
  { file: "glasses", label: "メガネ", group: "care", keywords: ["メガネ", "眼鏡", "めがね", "老眼鏡", "サングラス", "メガネクリーナー", "メガネ拭き"] },
  { file: "nail", label: "ネイル", group: "care", keywords: ["ネイル", "マニキュア", "除光液", "ネイルオイル"] },
  { file: "bottle", label: "粉ミルク・哺乳瓶", group: "care", keywords: ["粉ミルク", "哺乳瓶", "ミルク缶", "液体ミルク", "ほ乳瓶"] },
  { file: "sunscreen", label: "日焼け止め・虫よけ", group: "care", keywords: ["日焼け止め", "サンスクリーン", "UV", "虫よけスプレー"] },
  { file: "haircare", label: "ヘアケア", group: "care", keywords: ["ヘアケア", "ヘアスプレー", "ワックス", "ヘアカラー", "白髪染め", "染め", "ヘアブラシ", "くし", "コーム"] },
  { file: "supplement", label: "サプリ・プロテイン", group: "care", keywords: ["サプリ", "ビタミン", "プロテイン", "青汁", "DHA", "鉄分", "葉酸"] },
  { file: "laundry", label: "洗濯洗剤", group: "clean", keywords: ["洗濯洗剤", "柔軟剤", "漂白剤", "洗濯", "おしゃれ着", "ハンガー"] },
  { file: "dishsoap", label: "食器用洗剤", group: "clean", keywords: ["食器用洗剤", "食器洗剤", "キュキュット", "ジョイ", "食洗機"] },
  { file: "detergent", label: "洗剤", group: "clean", keywords: ["洗剤", "クリーナー", "カビキラー", "除菌", "アルコール", "消臭", "ファブリーズ"] },
  { file: "sponge", label: "スポンジ", group: "clean", keywords: ["スポンジ", "たわし", "タワシ", "ふきん", "布巾", "雑巾", "ぞうきん", "メラミン"] },
  { file: "broom", label: "掃除用具", group: "clean", keywords: ["ほうき", "掃除", "クイックル", "ワイパー", "モップ", "コロコロ", "粘着", "フロア"] },
  { file: "trash", label: "ゴミ袋", group: "clean", keywords: ["ゴミ袋", "ごみ袋", "ゴミ", "ごみ", "レジ袋"] },
  { file: "bugspray", label: "虫よけ・殺虫", group: "clean", keywords: ["虫よけ", "虫除け", "殺虫", "蚊取り", "キンチョール", "ゴキブリ", "ホウ酸"] },
  { file: "kitchen", label: "キッチン用品", group: "home", keywords: ["フライパン", "鍋", "包丁", "まな板", "ボウル", "菜箸", "おたま", "タッパー", "弁当箱", "水筒", "コップ", "皿"] },
  { file: "clothes", label: "衣類", group: "home", keywords: ["Tシャツ", "シャツ", "タオル"] },
  { file: "stationery", label: "文房具", group: "home", keywords: ["ノート", "鉛筆", "えんぴつ", "ペン", "消しゴム", "文房具", "のり", "テープ", "ハガキ", "はがき", "封筒", "年賀状", "クレヨン", "折り紙", "切手"] },
  { file: "flower", label: "花", group: "home", keywords: ["花", "お花", "仏花", "線香"] },
  { file: "gift", label: "プレゼント", group: "home", keywords: ["プレゼント", "ギフト", "手土産", "お土産", "おみやげ"] },
  { file: "umbrella", label: "傘・雨具", group: "home", keywords: ["傘", "かさ", "レインコート", "長靴"] },
  { file: "cigarette", label: "たばこ", group: "home", keywords: ["たばこ", "タバコ", "煙草", "ライター"] },
  { file: "socks", label: "靴下", group: "home", keywords: ["靴下", "くつ下", "ソックス", "ストッキング", "タイツ", "レギンス"] },
  { file: "shoes", label: "靴", group: "home", keywords: ["靴", "くつ", "スニーカー", "サンダル", "上履き", "うわばき", "中敷き", "インソール"] },
  { file: "underwear", label: "下着", group: "home", keywords: ["下着", "パンツ", "肌着", "ブラ", "インナー", "ヒートテック", "ステテコ"] },
  { file: "hat", label: "帽子", group: "home", keywords: ["帽子", "キャップ", "ニット帽", "ハット"] },
  { file: "gloves", label: "手袋・マフラー", group: "home", keywords: ["手袋", "グローブ", "ミトン", "マフラー", "ネックウォーマー", "カイロ"] },
  { file: "books", label: "本・雑誌", group: "home", keywords: ["本", "雑誌", "漫画", "マンガ", "参考書", "ドリル", "問題集", "単行本", "文庫"] },
  { file: "ribbon", label: "ラッピング", group: "home", keywords: ["ラッピング", "リボン", "包装", "のし", "熨斗", "ご祝儀袋", "祝儀袋", "ポチ袋"] },
  { file: "mail", label: "郵便・切手", group: "home", keywords: ["切手", "ハガキ", "はがき", "封筒", "年賀状", "レターパック", "宅急便", "段ボール", "ダンボール"] },
  { file: "battery2", label: "電池（ボタン）", group: "home", keywords: ["ボタン電池", "リチウム電池", "時計電池"] },
  { file: "toy", label: "おもちゃ・本", group: "hobby", keywords: ["おもちゃ", "絵本", "付録"] },
  { file: "game", label: "ゲーム", group: "hobby", keywords: ["ゲーム", "ソフト", "コントローラー", "Switch", "スイッチ", "プレステ"] },
  { file: "party", label: "パーティー", group: "hobby", keywords: ["風船", "パーティー", "飾り", "クラッカー", "紙皿", "紙コップ", "割り箸", "わりばし", "使い捨て"] },
  { file: "birthday", label: "誕生日", group: "hobby", keywords: ["誕生日", "バースデー", "ろうそく（ケーキ用）", "数字キャンドル"] },
  { file: "xmas", label: "クリスマス", group: "hobby", keywords: ["クリスマス", "ツリー", "オーナメント", "サンタ", "イルミネーション"] },
  { file: "newyear", label: "お正月", group: "hobby", keywords: ["正月", "お正月", "しめ縄", "門松", "鏡餅", "おせち", "お年玉"] },
  { file: "halloween", label: "ハロウィン・節分", group: "hobby", keywords: ["ハロウィン", "節分", "豆まき", "恵方巻", "ひな祭り", "こどもの日", "柏餅", "ちまき", "七夕"] },
  { file: "garden", label: "園芸", group: "hobby", keywords: ["園芸", "肥料", "土", "種", "苗", "プランター", "植木", "ガーデニング", "じょうろ", "培養土"] },
  { file: "car", label: "車用品", group: "hobby", keywords: ["ガソリン", "洗車", "車用", "カー用品", "タイヤ", "ウォッシャー液", "ETC"] },
  { file: "bike", label: "自転車", group: "hobby", keywords: ["自転車", "空気入れ", "パンク修理", "ヘルメット", "チャイルドシート"] },
  { file: "outdoor", label: "アウトドア・レジャー", group: "hobby", keywords: ["キャンプ", "アウトドア", "炭", "バーベキュー", "BBQ", "レジャーシート", "水着", "浮き輪", "テント", "クーラーボックス", "保冷剤"] },
  { file: "sports", label: "スポーツ用品", group: "hobby", keywords: ["ボール", "サッカー", "野球", "バット", "グローブ（野球）", "縄跳び", "水泳", "ゴーグル", "スポーツ"] },
  { file: "music", label: "楽器・音楽", group: "hobby", keywords: ["楽器", "ピアノ", "ギター", "弦", "リコーダー", "CD", "DVD", "ブルーレイ"] },
  { file: "school", label: "学用品", group: "hobby", keywords: ["ランドセル", "学用品", "給食", "体操服", "上靴", "名札", "雑巾（学校）", "絵の具", "習字", "習字道具", "リコーダー", "水筒（学校）"] },
  { file: "travel", label: "旅行", group: "hobby", keywords: ["旅行", "トラベル", "スーツケース", "お土産", "おみやげ", "パスポート", "トラベルセット"] },
];
// 写真が未設定のカードでも、品名からよくある品だとわかるものは
// あらかじめ用意したイラスト（shortcut-icons/）を代わりに表示する。
// 本物の写真ではないので、いつでも編集モードから本物の写真に差し替えられる。
// 一致は「いちばん長いキーワード」を優先する（「フライパン」が「パン」に、
// 「パンツ」がパンに、「食器用洗剤」が洗濯洗剤に化けないように）。
function matchShortcutIcon(name) {
  if (!name) return null;
  let best = null, bestLen = 0;
  for (const it of ICON_LIBRARY) {
    for (const k of it.keywords) {
      if (k.length > bestLen && name.includes(k)) { best = it; bestLen = k.length; }
    }
  }
  return best ? `./shortcut-icons/${best.file}.svg` : null;
}

// ===== イラストから選ぶピッカー（よく買うもの/ストック/おつかいの写真欄で共通利用） =====
// 品名からの自動判定（matchShortcutIcon）とは別に、利用者が能動的に選べるようにしたもの。
// 選ぶと photoUrl にイラストのパスをそのまま入れる（本物の写真と同じ扱い。アップロード不要）。
let iconPickerOnSelect = null; // (path) => void
let iconPickerOnCamera = null; // () => void（渡したときだけ「写真をセットする」ボタンをイラスト一覧とは別枠で出す）
let activeIconGroup = null; // ICON_GROUPS のキー。タブで選んでいる分類（検索中は無視する）
function openIconPicker({ onSelect, onCamera } = {}) {
  iconPickerOnSelect = onSelect || null;
  iconPickerOnCamera = onCamera || null;
  // 「イラストを選ぶ」と「写真をセットする」を別の選択肢として並べる。
  // onCamera が無い場面（登録シート）は、写真の欄が既に別にあるのでこのボタンは出さない。
  $("btn-icon-picker-camera").style.display = iconPickerOnCamera ? "" : "none";
  $("icon-picker-grid-label").style.display = iconPickerOnCamera ? "" : "none";
  $("icon-picker-search").value = "";
  activeIconGroup = Object.keys(ICON_GROUPS)[0]; // 開くたびに先頭のタブから始める
  renderIconPickerTabs();
  renderIconPickerGrid();
  applyIconPickerFilter();
  $("icon-picker-sheet").classList.add("open");
  $("sheet-backdrop").classList.add("open");
}
function closeIconPicker() {
  $("icon-picker-sheet").classList.remove("open");
  $("sheet-backdrop").classList.remove("open");
  iconPickerOnSelect = null;
  iconPickerOnCamera = null;
}
// 分類ごとのタブ。押すと activeIconGroup を切り替えて絞り込み直す（検索中は無視される）。
// タブの列は横スクロールする（12分類あると1画面に収まらないため）。選ばれているタブが
// 途中で切れて見えることがないよう、開いた直後・タップ直後の両方でスクロール位置を合わせる。
function renderIconPickerTabs() {
  const wrap = $("icon-picker-tabs");
  if (!wrap) return;
  wrap.innerHTML = Object.entries(ICON_GROUPS).map(([g, gLabel]) => `
    <button type="button" class="icon-picker-tab${g === activeIconGroup ? " selected" : ""}" data-group="${g}">${escapeHtml(gLabel)}</button>
  `).join("");
  wrap.querySelectorAll(".icon-picker-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeIconGroup = btn.dataset.group;
      wrap.querySelectorAll(".icon-picker-tab").forEach((b) => b.classList.toggle("selected", b === btn));
      applyIconPickerFilter();
      btn.scrollIntoView({ inline: "nearest", block: "nearest" });
      // 前の分類の途中位置のままにならないよう、グリッドの先頭までスクロールを戻す
      $("icon-picker-grid").scrollIntoView({ block: "start" });
    });
  });
  wrap.querySelector(".icon-picker-tab.selected")?.scrollIntoView({ inline: "nearest", block: "nearest" });
}
function renderIconPickerGrid() {
  const grid = $("icon-picker-grid");
  if (!grid) return;
  // 件数が多いので、分類（ICON_GROUPS）ごとに1グループとしてまとめる。
  // 普段はタブで選んだ1分類だけを表示し、検索中だけ全分類を対象に絞り込む
  // （.icon-picker-group は display:contents でグリッドの並びには影響しない）
  grid.innerHTML = Object.entries(ICON_GROUPS).map(([g, gLabel]) => {
    const items = ICON_LIBRARY.filter((it) => it.group === g);
    if (!items.length) return "";
    return `<div class="icon-picker-group" data-group="${g}">
      <div class="icon-picker-group-hdr">${escapeHtml(gLabel)}</div>
      ${items.map((it) => `
      <button type="button" class="icon-picker-tile" data-file="${it.file}" data-search="${escapeHtml([it.label, ...it.keywords].join(" ").toLowerCase())}">
        <img src="./shortcut-icons/${it.file}.svg" alt="" loading="lazy" />
        <span class="icon-picker-tile-label">${escapeHtml(it.label)}</span>
      </button>`).join("")}
    </div>`;
  }).join("");
  grid.querySelectorAll(".icon-picker-tile").forEach((btn) => {
    btn.addEventListener("click", () => {
      const path = `./shortcut-icons/${btn.dataset.file}.svg`;
      const cb = iconPickerOnSelect;
      closeIconPicker();
      if (cb) cb(path);
    });
  });
  // 検索欄（開くたびにタイルを作り直すので、代入で毎回同じハンドラを付け直す）
  $("icon-picker-search").oninput = applyIconPickerFilter;
  $("icon-picker-search").onsearch = applyIconPickerFilter;
}
// 200種を超えて目で探しにくいため、ラベルと自動判定キーワードの両方で絞り込む
// （「醤油」で「調味料」タイルが当たる）。検索中はタブの分類を無視して全分類から探し、
// 該当タイルが無い分類の見出しは隠す。検索していないときはタブで選んだ1分類だけを出す
// （見出しはタブと重複するので隠す）。
function applyIconPickerFilter() {
  const q = ($("icon-picker-search").value || "").trim().toLowerCase();
  const searching = !!q;
  const grid = $("icon-picker-grid");
  let any = false;
  grid.querySelectorAll(".icon-picker-group").forEach((sec) => {
    const groupActive = searching || sec.dataset.group === activeIconGroup;
    let anyInGroup = false;
    sec.querySelectorAll(".icon-picker-tile").forEach((b) => {
      const hit = groupActive && (!q || (b.dataset.search || "").includes(q));
      b.style.display = hit ? "" : "none";
      if (hit) { anyInGroup = true; any = true; }
    });
    sec.style.display = groupActive ? "" : "none";
    const hdr = sec.querySelector(".icon-picker-group-hdr");
    if (hdr) hdr.style.display = (searching && anyInGroup) ? "" : "none";
  });
  $("icon-picker-empty").style.display = any ? "none" : "";
}
// ===== カード形式 / リスト形式の切り替え =====
// カードは写真中心で見やすく、リストは1行が小さく詰まった分いちどに多く見渡せる
// （「よく買うものタブが分かりにくい」というフィードバックを受けて、旧リスト形式を復活）。
// 端末ごとに覚え、買い物ページから開く簡易シート（#shortcut-sheet）とも共通の設定。
let shortcutViewMode = localStorage.getItem("shortcutViewMode") === "card" ? "card" : "list";
function setShortcutViewMode(mode) {
  if (mode !== "card" && mode !== "list") return;
  shortcutViewMode = mode;
  localStorage.setItem("shortcutViewMode", mode);
  renderShortcuts();
}
function updateShortcutViewToggles() {
  document.querySelectorAll(".shortcut-viewmode-btn").forEach((btn) => {
    const on = btn.dataset.viewmode === shortcutViewMode;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", String(on));
  });
}
function wireShortcutViewToggles() {
  document.querySelectorAll(".shortcut-viewmode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setShortcutViewMode(btn.dataset.viewmode));
  });
}

function shortcutHintsHtml(s, cardStyle) {
  const hints = [];
  if (s.budget > 0) hints.push(`💰${Number(s.budget).toLocaleString()}円`);
  if (s.brand) hints.push(`🏷️${escapeHtml(s.brand)}`);
  if (destinationName(s)) hints.push(`🏬${escapeHtml(destinationName(s))}`);
  if (s.assignedTo) {
    const m = (state.family && state.family.members && state.family.members[s.assignedTo]);
    if (m) hints.push(`👤${escapeHtml(m.name || '')}`);
  }
  if (!hints.length) return "";
  return `<span class="${cardStyle ? "shortcut-card-hints" : "shortcut-row-hints"}">${hints.join(' ')}</span>`;
}
function shortcutCardHtml(id, s, editMode) {
  const iconUrl = s.photoUrl ? null : matchShortcutIcon(s.name);
  return `
  <button class="shortcut-card${editMode ? " editing" : ""}" data-sid="${id}" aria-label="${escapeHtml(s.name)}を買い物リストに追加">
    <span class="shortcut-card-photo"${editMode ? ` data-photo-edit="${id}" role="button" aria-label="${escapeHtml(s.name)}の写真を変更"` : ""}>
      ${s.photoUrl
        ? `<img src="${escapeHtml(s.photoUrl)}" alt="" loading="lazy" />`
        : iconUrl
          ? `<img src="${iconUrl}" class="shortcut-card-icon" alt="" loading="lazy" />`
          : `<span class="shortcut-card-placeholder" aria-hidden="true">🛒</span>`}
      ${s.urgent ? `<span class="shortcut-card-urgent" aria-hidden="true">🔥</span>` : ""}
      ${editMode ? `<span class="shortcut-card-photo-hint" aria-hidden="true">📷</span>` : ""}
    </span>
    <span class="shortcut-card-name">${escapeHtml(s.name)}</span>
    ${shortcutHintsHtml(s, true)}
    ${editMode ? `<span class="shortcut-card-del" data-del="${id}" role="button" aria-label="削除">×</span>` : ""}
  </button>`;
}
// 元々（下部タブに昇格する前）のシンプルな行形式。写真は出さず品名を主役にして、
// 一度にたくさんの項目を見渡せるようにする（カード形式との使い分け）。
function shortcutRowHtml(id, s, editMode) {
  return `
  <button class="shortcut-row${editMode ? " editing" : ""}" data-sid="${id}" aria-label="${escapeHtml(s.name)}を買い物リストに追加">
    <span class="shortcut-row-main">
      <span class="shortcut-row-name">${s.urgent ? '🔥 ' : ''}${escapeHtml(s.name)}</span>
      ${shortcutHintsHtml(s, false)}
    </span>
    ${editMode
      ? `<span class="shortcut-row-del" data-del="${id}" role="button" aria-label="削除">×</span>`
      : `<span class="shortcut-row-add" aria-hidden="true">＋</span>`}
  </button>`;
}
// カテゴリ順（食品→日用品→その他→未分類）→ 名前順で並べ、カテゴリ見出しを付けて見やすく。
// 全件が未分類なら見出しは出さない。カード形式は見出しごとにグリッドを区切る
// （グリッドをまたいだ列揃えは狙わない）。リスト形式は見出しの下に行が並ぶだけ。
function shortcutsListHtml(sorted, mode, editMode) {
  const anyCategorized = sorted.some(([, s]) => s.category && CATEGORY[s.category]);
  const wrapClass = mode === "card" ? "shortcut-card-grid" : null;
  let html = "";
  let curCat = null;
  let groupOpen = false;
  sorted.forEach(([id, s]) => {
    const catKey = s.category && CATEGORY[s.category] ? s.category : "none";
    if (anyCategorized && catKey !== curCat) {
      curCat = catKey;
      if (groupOpen && wrapClass) html += `</div>`;
      const hdr = catKey === "none" ? "📎 未分類" : `${CATEGORY[catKey].emoji} ${CATEGORY[catKey].label}`;
      html += `<div class="shortcut-cat-hdr">${hdr}</div>`;
      groupOpen = false;
    }
    if (wrapClass && !groupOpen) { html += `<div class="${wrapClass}">`; groupOpen = true; }
    html += mode === "card" ? shortcutCardHtml(id, s, editMode) : shortcutRowHtml(id, s, editMode);
  });
  if (groupOpen && wrapClass) html += `</div>`;
  return html;
}
function wireShortcutsContainer(container, editMode) {
  container.querySelectorAll(".shortcut-card, .shortcut-row").forEach(item => {
    item.addEventListener("click", (e) => {
      if (e.target.closest(".shortcut-card-del") || e.target.closest(".shortcut-row-del") || e.target.closest("[data-photo-edit]")) return;
      if (editMode) { openShortcutEditSheet(item.dataset.sid); return; }
      const s = state.shortcuts[item.dataset.sid];
      // 項目数が増えると、うっかり隣の項目に触れて追加してしまいやすくなるため、
      // 確認をひとつ挟む（誤タップ防止）
      if (s && confirm(`「${s.name}」を買い物リストに追加しますか？`)) addFromShortcut(s);
    });
  });
  container.querySelectorAll(".shortcut-card-del, .shortcut-row-del").forEach(del => {
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = state.shortcuts[del.dataset.del];
      if (s && !confirm(`「${s.name}」をよく買うものから削除しますか？`)) return;
      deleteShortcut(del.dataset.del);
    });
  });
  container.querySelectorAll("[data-photo-edit]").forEach(photo => {
    photo.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = photo.dataset.photoEdit;
      openIconPicker({
        onCamera: () => { shortcutPhotoTargetId = id; $("shortcut-photo-replace-input").click(); },
        onSelect: (path) => setShortcutIllustration(id, path),
      });
    });
  });
}
function renderShortcutsInto(container, entries, editMode) {
  if (!entries.length) {
    container.innerHTML = `<p class="shortcut-chips-empty">まだ登録がありません。＋ をタップして登録するか、リストの項目の ☆ から追加できます。</p>`;
  } else {
    const sorted = [...entries].sort(([, a], [, b]) =>
      categoryOrder(a) - categoryOrder(b) || (a.name || "").localeCompare(b.name || "", "ja"));
    container.innerHTML = shortcutsListHtml(sorted, shortcutViewMode, editMode);
  }
  wireShortcutsContainer(container, editMode);
}
function renderShortcuts() {
  // 下部タブを廃止し、買い物ページのフローティングボタンから開くシート（#shortcut-sheet）に
  // 一本化した。追加・編集（削除・写真差し替え）ともこのシートだけで行う
  const chips = $("shortcut-sheet-chips");
  if (!chips) return;
  const entries = Object.entries(state.shortcuts);
  updateFloatWraps();
  const count = entries.length;
  const editBtn = $("btn-shortcut-edit");
  if (editBtn) {
    editBtn.style.display = count ? "" : "none";
    editBtn.innerHTML = shortcutsEditMode
      ? '✏️ 編集（閉じる） <span class="toggle-chevron">▴</span>'
      : '✏️ 編集 <span class="toggle-chevron">▾</span>';
    editBtn.classList.toggle("open", shortcutsEditMode);
  }
  if (!count) shortcutsEditMode = false;
  renderShortcutsInto(chips, entries, shortcutsEditMode);
  updateShortcutViewToggles();
}
// よく買う機能のUIは廃止。過去版の定番データ・ストック・共用イラストは消さない。
function openShortcutSheet() {}
function closeShortcutSheet() {}
async function claimRequest(id) {
  // トランザクションで「open のときだけ」立候補する。
  // 2人が同時に押しても後から来た方は中断され、担当の上書きと統計の二重加算を防ぐ。
  try {
    const res = await familyRef().child("requests/" + id).transaction((cur) => {
      if (cur === null) return cur;       // まだローカルに無い/削除済み → そのまま
      if (cur.status !== "open") return;  // 先に誰かが立候補 → 中断
      return { ...cur, status: "claimed", claimedBy: state.uid, claimedAt: now() };
    });
    const after = res.snapshot ? res.snapshot.val() : null;
    if (!res.committed || !after || after.claimedBy !== state.uid) {
      if (after && after.claimedBy && after.claimedBy !== state.uid) {
        showToast(`🙋 ひと足先に${memberName(after.claimedBy)}さんが立候補していました`);
      }
      return;
    }
    bumpStat("claimedCount");
  } catch (e) {
    console.error(e);
    showToast("⚠️ 立候補できませんでした。通信環境を確認してください");
  }
}
async function unclaimRequest(id) {
  await dbOp(familyRef().child("requests/" + id).update({
    status: "open", claimedBy: null, claimedAt: null
  }), "変更できませんでした");
}
