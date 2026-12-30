// おうちのおつかい — タブ切替 / 初期化（init）/ 引っ張って更新 / PWA: Service Worker 登録と更新検知
// 元 app.js の 3299〜3758行目。index.html の <script> 順で他の app-*.js と読み込み順が保証される
// （クラシックスクリプトなのでグローバルスコープを共有。type="module" にはしていない）。

// ===== Tabs =====
// タブ間のスクロール位置は同じアカウント・家族内だけ保持する。
let shoppingScrolls = {}, shoppingScrollScope = null;
function resetShoppingScroll() {
  shoppingScrolls = {};
  shoppingScrollScope = null;
  const scroll = $("shopping-scroll");
  if (scroll) scroll.scrollTop = 0;
}
// タブごとのフローティングボタン列（[data-tab] を持つ .shortcut-float-wrap）は、
// 対応するタブを表示中だけ出す。ミッションはさらに保護者かつ「🎯ミッション」
// サブタブ表示中に限る（子どもは作れない・他のサブタブでは文脈と合わないため）。
function updateFloatWraps() {
  document.querySelectorAll(".shortcut-float-wrap[data-tab]").forEach((wrap) => {
    const tab = wrap.dataset.tab;
    let show = state.activeTab === tab;
    if (tab === "missions") {
      const subtab = document.querySelector("#tab-missions .mission-subtab.active")?.dataset.msub;
      show = show && isParent() && subtab === "admin";
    }
    wrap.style.display = show ? "flex" : "none";
  });
}
// スクロールは内容ペインだけ。左右スワイプでの画面切替は廃止。
function switchTab(t) {
  if (!["requests", "stock", "settings", "missions"].includes(t)) return;
  const scroll = $("shopping-scroll");
  const scope = JSON.stringify([state.uid, state.familyId]);
  if (shoppingScrollScope !== scope) {
    shoppingScrolls = {};
    shoppingScrollScope = scope;
  } else if (scroll) shoppingScrolls[state.activeTab] = scroll.scrollTop;
  state.activeTab = t;
  $("screen-main").dataset.shoppingTab = t;
  $("shopping-more").open = false;
  document.querySelectorAll(".shopping-head-nav button[data-tab], #btn-missions-nav").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === t);
    if (b.dataset.tab === t) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".tab").forEach(x => x.classList.remove("active"));
  $("tab-" + t).classList.add("active");
  closeSheet();
  closeStockSheet();
  closeMissionSheet();
  closeExpenseSheet();
  updateFloatWraps();
  renderBadge();
  renderStockBadge();
  renderMissionBadge();
  if (scroll) scroll.scrollTop = shoppingScrolls[t] || 0;
}
function wireTabs() {
  document.querySelectorAll(".shopping-head-nav button[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  $("btn-missions-nav").addEventListener("click", () => switchTab("missions"));
  $("shopping-all").addEventListener("click", () => setShoppingMode(false));
  $("shopping-own").addEventListener("click", () => setShoppingMode(true));
  document.addEventListener("click", e => {
    if (!e.target.closest("#shopping-more")) $("shopping-more").open = false;
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && $("shopping-more").open) {
      $("shopping-more").open = false;
      $("shopping-more").querySelector("summary").focus();
    }
  });
  const closeMore = () => { $("shopping-more").open = false; };
  $("btn-news").addEventListener("click", closeMore);
  $("btn-howto").addEventListener("click", closeMore);
  const refill = $("shopping-refill"), suggest = $("suggest-section");
  const update = () => {
    const count = Number(suggest.querySelector(".lowstock-count")?.textContent || 0);
    refill.hidden = !(count > 0);
    $("shopping-refill-count").textContent = count > 0 ? count + "品" : "";
  };
  new MutationObserver(update).observe(suggest, { subtree: true, childList: true, characterData: true });
  update();
}
// 更新モーダルの既存ガード。タブスワイプを廃止しても維持する。
function tabSwipeBlocked() {
  return !!document.querySelector(".sheet.open") ||
    $("howto-modal").classList.contains("open") ||
    $("photo-viewer").classList.contains("open") ||
    $("shopping-more").open ||
    !$("screen-main").classList.contains("active");
}

// ===== 設定タブ: 各カードをアコーディオンに（長いスクロールを避ける） =====
// 開閉状態は端末ごとに記憶する（テーマ/サウンドと同じ localStorage の使い方）。
// renderSettings() は個々の要素を書き換えるだけでカードのDOM自体は作り直さないため、
// ここで付けた open/closed クラスは再描画をまたいでそのまま残る。
function settingsAccState() {
  try { return JSON.parse(localStorage.getItem("settingsAccOpen") || "{}"); } catch (e) { return {}; }
}
function setSettingsAccOpen(id, open) {
  const st = settingsAccState();
  st[id] = open;
  localStorage.setItem("settingsAccOpen", JSON.stringify(st));
}
function wireSettingsAccordion() {
  // 設定タブ以外（ストックタブの「そろそろ切れるかも」など）にも同じ
  // アコーディオンを使うため、#tab-settings に限定しない
  const saved = settingsAccState();
  document.querySelectorAll(".settings-acc").forEach((card) => {
    if (saved[card.dataset.acc]) card.classList.remove("closed");
  });
  document.querySelectorAll("[data-acc-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".settings-acc");
      const willOpen = card.classList.contains("closed");
      card.classList.toggle("closed", !willOpen);
      btn.setAttribute("aria-expanded", String(willOpen));
      setSettingsAccOpen(card.dataset.acc, willOpen);
    });
  });
}

// ===== 初回オンボーディング（使い方＋ホーム画面追加の案内） =====
// 初めてメイン画面に到達したとき（家族作成・参加の直後、または以後の再ログイン初回）だけ
// 出す。デバイス単位で管理するため localStorage に見た/見てないを持つ（テーマ等と同じ方式）。
//
// 「ようこそ」「ホーム画面に追加」は対象となる実要素が無いのでカード（画面中央）で説明する。
// 間の3ステップは、実際のボタン（＋追加・ストックタブ・ミッションボタン）を暗転の中で
// 光らせて説明する「スポットライト」演出（ソシャゲのチュートリアル風）。本物のボタンを
// そのままタップしても進む（本物の操作として機能する）し、吹き出しの「次へ」でも進める。
const ONBOARDING_STEPS = [
  { mode: "card" }, // 0: ようこそ
  {
    mode: "spot",
    target: () => $("btn-add-float"),
    title: "＋ 追加でおつかいを頼む",
    text: "欲しいものをここから追加すると、家族に届きます。◯タップで「買うよ」、✅で「買ったよ」の流れで進みます。",
  },
  {
    mode: "spot",
    target: () => document.querySelector('.shopping-head-nav button[data-tab="stock"]'),
    title: "ストックで切れ忘れ防止",
    text: "家にある在庫を記録しておくと、「そろそろ切れるかも」を自動でお知らせします。",
  },
  {
    mode: "spot",
    target: () => $("shopping-more").querySelector("summary"),
    title: "その他メニューからミッション",
    text: "お手伝いをミッション化。クリアするとポイント＆ごほうびと交換できます。",
  },
  { mode: "card" }, // 4: ホーム画面に追加
];
let onboardingStep = 0;
let onboardingTargetCleanup = null; // 直前のスポットライト対象に付けたイベントリスナーの解除
let onboardingSpotActive = false; // resize/scroll での再計算要否

function isStandalonePwa() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}
function isIOSDevice() {
  return /iPad|iPhone|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS はデスクトップUAを名乗る
}

function maybeShowOnboarding() {
  if (state.onboardingSeen) return;
  renderOnboardingInstallStep();
  showOnboardingStep(0);
}
function finishOnboarding() {
  state.onboardingSeen = true;
  hideOnboardingCard();
  hideOnboardingSpotlight();
  // 端末ではなくアカウントに紐づけて記録する（別の端末でログインしても再表示されないように）。
  // 低リスクな表示状態フラグなので、失敗してもトースト等では知らせない
  // （最悪また出るだけで実害が無いため）
  db.ref("users/" + state.uid + "/onboardingSeen").set(true).catch((e) => console.error("onboardingSeen 保存失敗:", e));
}
function hideOnboardingCard() {
  $("onboarding-backdrop").classList.remove("open");
  $("onboarding-modal").classList.remove("open");
}
function hideOnboardingSpotlight() {
  onboardingSpotActive = false;
  $("onboarding-spot-backdrop").classList.remove("open");
  $("onboarding-spot-ring").classList.remove("open");
  $("onboarding-spot-tip").classList.remove("open");
  if (onboardingTargetCleanup) { onboardingTargetCleanup(); onboardingTargetCleanup = null; }
}

function updateOnboardingDots(i) {
  document.querySelectorAll(".onboarding-dot").forEach((d) => d.classList.toggle("active", Number(d.dataset.step) === i));
}

function showOnboardingStep(i) {
  onboardingStep = i;
  updateOnboardingDots(i);
  const step = ONBOARDING_STEPS[i];
  const isLast = i === ONBOARDING_STEPS.length - 1;

  if (step.mode === "card") {
    hideOnboardingSpotlight();
    document.querySelectorAll(".onboarding-page").forEach((p) => p.classList.toggle("active", Number(p.dataset.step) === i));
    $("btn-onboarding-next").textContent = isLast ? "はじめる" : "次へ";
    $("onboarding-backdrop").classList.add("open");
    $("onboarding-modal").classList.add("open");
    return;
  }

  // スポットライトステップ: 対象要素が今のタブ状態で見当たらなければ、そのステップは
  // スキップして次へ進む（例: 何らかの理由でボタンがDOMに無い古いキャッシュJSとの
  // 食い違い等）。真っ白固まりと同じ理由で、無ければ静かに読み飛ばす
  const target = step.target();
  if (!target) { onboardingNext(); return; }
  hideOnboardingCard();
  showSpotlightStep(step, target, isLast);
}

function showSpotlightStep(step, target, isLast) {
  onboardingSpotActive = true;
  $("onboarding-spot-title").textContent = step.title;
  $("onboarding-spot-text").textContent = step.text;
  $("btn-onboarding-spot-next").textContent = isLast ? "はじめる" : "次へ";
  positionSpotlight(target);
  $("onboarding-spot-backdrop").classList.add("open");
  $("onboarding-spot-ring").classList.add("open");
  $("onboarding-spot-tip").classList.add("open");

  if (onboardingTargetCleanup) onboardingTargetCleanup();
  const onRealTap = () => advanceFromSpotlight();
  target.addEventListener("click", onRealTap, { once: true });
  onboardingTargetCleanup = () => target.removeEventListener("click", onRealTap);
}

// 対象要素の位置に合わせて、暗転の「穴」・ハイライト枠・吹き出しを配置する。
// clip-path で対象の矩形を除外することで、暗転を突き破って本物のボタンを直接タップできる
// （切り取られた領域はヒットテスト対象外になるため）。
function positionSpotlight(target) {
  const r = target.getBoundingClientRect();
  const pad = 8;
  const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
  const w = r.width + pad * 2, h = r.height + pad * 2;
  const vw = window.innerWidth, vh = window.innerHeight;

  const backdrop = $("onboarding-spot-backdrop");
  backdrop.style.clipPath =
    `path(evenodd, "M0,0H${vw}V${vh}H0Z M${x},${y}H${x + w}V${y + h}H${x}Z")`;

  const ring = $("onboarding-spot-ring");
  ring.style.left = x + "px"; ring.style.top = y + "px";
  ring.style.width = w + "px"; ring.style.height = h + "px";

  const tip = $("onboarding-spot-tip");
  const tipWidth = Math.min(340, vw - 40);
  tip.style.width = tipWidth + "px";
  const spaceBelow = vh - (y + h);
  const tipAbove = spaceBelow < 200 && y > 200;
  tip.classList.toggle("arrow-top", !tipAbove);
  tip.classList.toggle("arrow-bottom", tipAbove);
  const tipHeight = tip.getBoundingClientRect().height || 160;
  const tipTop = tipAbove ? Math.max(12, y - 14 - tipHeight) : Math.min(vh - tipHeight - 12, y + h + 14);
  const tipLeft = Math.min(Math.max(x, 20), vw - tipWidth - 20);
  tip.style.top = tipTop + "px";
  tip.style.left = tipLeft + "px";

  // 矢印は常に対象ボタンの中心を指すよう、吹き出し内の左からの位置を毎回計算する
  // （吹き出し自体は画面端で左右にクランプされるため、矢印を固定位置のままにすると
  // 対象が端に寄っているときに違う場所を指してしまう。実際に発生した不具合）。
  const targetCenterX = x + w / 2;
  const arrowLeft = Math.min(Math.max(targetCenterX - tipLeft, 20), tipWidth - 36);
  $("onboarding-spot-arrow").style.left = arrowLeft + "px";
}

// スポットライト対象を実際にタップした（または「次へ」を押した）後の進行。
// タブ切替やシートの開閉などリアルなUI遷移が起きている可能性があるため、
// 一旦スポットライトを隠し、開いているシートが閉じる（無ければ即）のを待ってから次を出す。
function advanceFromSpotlight() {
  hideOnboardingSpotlight();
  if (onboardingStep >= ONBOARDING_STEPS.length - 1) { finishOnboarding(); return; }
  $("shopping-more").open = false;
  const nextIndex = onboardingStep + 1;
  const waitForCalm = () => {
    if (document.querySelector(".sheet.open")) { setTimeout(waitForCalm, 300); return; }
    setTimeout(() => showOnboardingStep(nextIndex), 250);
  };
  waitForCalm();
}

function onboardingNext() {
  const step = ONBOARDING_STEPS[onboardingStep];
  if (step && step.mode === "spot") { advanceFromSpotlight(); return; }
  if (onboardingStep >= ONBOARDING_STEPS.length - 1) { finishOnboarding(); return; }
  showOnboardingStep(onboardingStep + 1);
}

// リサイズ・回転・スクロールでボタンの位置がずれるので追従させる
window.addEventListener("resize", () => {
  if (!onboardingSpotActive) return;
  const step = ONBOARDING_STEPS[onboardingStep];
  const target = step && step.target && step.target();
  if (target) positionSpotlight(target);
});
window.addEventListener("scroll", () => {
  if (!onboardingSpotActive) return;
  const step = ONBOARDING_STEPS[onboardingStep];
  const target = step && step.target && step.target();
  if (target) positionSpotlight(target);
}, { passive: true });

// 最後のステップ（ホーム画面に追加）は端末・ブラウザによって出せる導線が違うため出し分ける:
// ・すでにPWAとして起動中 → 案内不要
// ・beforeinstallprompt が取れている（Android/デスクトップ Chrome・Edge）→ ワンタップで出す
// ・iOS → ネイティブAPIが無いため共有ボタンからの手順を案内
// ・それ以外 → ブラウザメニューを探してもらう一般案内
function renderOnboardingInstallStep() {
  const el = $("onboarding-install-body");
  if (!el) return;
  if (isStandalonePwa()) {
    el.innerHTML = `<div class="onboarding-hero">
      <div class="onboarding-hero-char" aria-hidden="true">✅</div>
      <div class="onboarding-hero-bubble">もうホーム画面から使えています！<br>これで準備は完璧です。</div>
    </div>`;
    return;
  }
  if (deferredInstallPrompt) {
    el.innerHTML = `<div class="onboarding-hero">
        <div class="onboarding-hero-char" aria-hidden="true">📲</div>
        <div class="onboarding-hero-bubble">ホーム画面に追加すると、アプリのようにサッと開けます。</div>
      </div>
      <button id="btn-onboarding-install" class="btn-block">📲 ホーム画面に追加</button>`;
    $("btn-onboarding-install").addEventListener("click", async () => {
      const prompt = deferredInstallPrompt;
      if (!prompt) return;
      deferredInstallPrompt = null; // 一度きりのプロンプトなので、出した時点で使い切り扱い
      prompt.prompt();
      try { await prompt.userChoice; } catch (e) { /* ignore */ }
      renderOnboardingInstallStep();
    });
    return;
  }
  if (isIOSDevice()) {
    el.innerHTML = `<div class="onboarding-hero">
        <div class="onboarding-hero-char" aria-hidden="true">📲</div>
        <div class="onboarding-hero-bubble">ホーム画面に追加すると、アプリのようにサッと開けます。</div>
      </div>
      <div class="howto-steps">
        <div class="howto-step" style="--i:0">
          <div class="howto-num">1</div>
          <div class="howto-text"><strong>共有ボタン 📤 をタップ</strong><span>画面下（Safari）または上部のメニューから</span></div>
        </div>
        <div class="howto-step" style="--i:1">
          <div class="howto-num">2</div>
          <div class="howto-text"><strong>「ホーム画面に追加」を選ぶ</strong><span>一覧から探してタップ</span></div>
        </div>
      </div>`;
    return;
  }
  el.innerHTML = `<div class="onboarding-hero">
      <div class="onboarding-hero-char" aria-hidden="true">📲</div>
      <div class="onboarding-hero-bubble">ホーム画面に追加すると、アプリのようにサッと開けます。</div>
    </div>
    <p class="muted" style="font-size:12px;text-align:center;">ブラウザのメニュー（⋮ や 共有アイコン）から「ホーム画面に追加」または「インストール」を探してみてください。</p>`;
}

// ===== Init =====
function wireGlobalEvents() {
  $("btn-welcome-start").addEventListener("click", () => finishLaunchGuide("signup"));
  $("btn-welcome-login").addEventListener("click", () => finishLaunchGuide("signin"));
  $("btn-welcome-about").addEventListener("click", openAppAbout);
  $("btn-about-app").addEventListener("click", openAppAbout);
  $("btn-app-about-close").addEventListener("click", () => closeAppAbout());
  $("app-about-dialog").addEventListener("cancel", (e) => { e.preventDefault(); closeAppAbout(); });
  $("app-about-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeAppAbout(); });
  $("btn-google").addEventListener("click", signInGoogle);
  $("btn-auth-submit").addEventListener("click", submitAuthForm);
  $("auth-agree").addEventListener("change", updateAuthAgreeGate);
  document.querySelectorAll('#screen-auth .seg-btn[data-auth-mode]').forEach((btn) => {
    btn.addEventListener("click", () => switchAuthMode(btn.dataset.authMode));
  });
  $("btn-save-profile").addEventListener("click", saveProfile);
  $("btn-create-family").addEventListener("click", createFamily);
  $("btn-join-family").addEventListener("click", joinFamily);
  $("btn-player-profile").addEventListener("click", openPlayerSheet);
  $("btn-player-sheet-close").addEventListener("click", closePlayerSheet);

  $("btn-history-close").addEventListener("click", closeHistorySheet);
  $("btn-family-close").addEventListener("click", closeFamilySheet);
  $("btn-mission-history-close").addEventListener("click", closeMissionHistorySheet);
  $("btn-howto").addEventListener("click", openHowto);
  $("btn-howto-close").addEventListener("click", closeHowto);
  $("howto-modal-backdrop").addEventListener("click", closeHowto);
  $("btn-onboarding-next").addEventListener("click", onboardingNext);
  $("btn-onboarding-skip").addEventListener("click", finishOnboarding);
  $("btn-onboarding-spot-next").addEventListener("click", onboardingNext);
  $("btn-onboarding-spot-skip").addEventListener("click", finishOnboarding);
  $("btn-load-error-reload").addEventListener("click", () => location.reload());
  // Stock detail sheet
  $("btn-stock-detail-close").addEventListener("click", closeStockDetail);
  $("btn-stock-register").addEventListener("click", openStockSheet);
  $("btn-mission-register").addEventListener("click", openMissionSheet);
  $("btn-sheet-close").addEventListener("click", closeSheet);
  $("sheet-backdrop").addEventListener("click", () => { closeSheet(); if (typeof closeBulkSheet === 'function') closeBulkSheet(); closeStockSheet(); closeMissionSheet(); closePlayerSheet(); closeStockDetail(); closeHistorySheet(); closeFamilySheet(); closeMissionHistorySheet(); closeExpenseSheet(); });
  $("btn-add-request").addEventListener("click", () => { if (editingRequestId) updateRequest(); else addRequest(); });
  // 履歴は買い物ページのフロート列から外した（プレイヤー情報シートの
  // 「🛒買い物履歴」から引き続き開ける）。空いた枠は追加ボタンにした
  $("btn-add-float").addEventListener("click", openSheet);
  // まとめて追加（貼り付け取り込み）: 貼るたびにプレビューを作り直す。
  // プレビュー内のチェック・品名・メモ編集は再描画せず状態だけ更新する
  // （入力中にフォーカスが飛ばないようにするため）。
  // During PWA updates old HTML and new JS (or the reverse) can coexist.
  // Skip only the new feature if either its DOM or implementation is absent.
  if (typeof openBulkSheet === "function" && typeof familyListenerEpoch === "number" && [
    "btn-bulk-float", "btn-bulk-close", "bulk-text", "bulk-category",
    "bulk-preview", "btn-bulk-add", "recipe-list", "btn-recipe-import",
    "bulk-sheet", "bulk-paste-section", "bulk-recipe-section"
  ].every(id => $(id))) {
    $("btn-bulk-float").addEventListener("click", () => {
      if ($("btn-bulk-float").disabled || $("bulk-sheet").hidden || $("bulk-sheet").inert) return;
      if ($("sheet-add")?.classList.contains("open")) {
        if (editingRequestId || addingRequest) return;
        const draft = $("new-name").value.trim() || (selectedCategory !== DEFAULT_CATEGORY) || selectedDestination ||
          pendingReqPhoto || existingReqPhotoUrl || $("new-urgent").checked ||
          $("new-diff").value !== "normal" || $("new-continue-add").checked || hasOptionalFieldValues();
        if (draft && !confirm("入力途中の1品を破棄して、まとめて追加へ切り替えますか？")) return;
        closeSheet();
      }
      openBulkSheet();
    });
    $("btn-bulk-close").addEventListener("click", closeBulkSheet);
    $("bulk-text").addEventListener("input", () => {
      bulkItems = parseBulkImportText($("bulk-text").value);
      renderBulkPreview();
    });
    $("bulk-category").addEventListener("click", (e) => {
      const chip = e.target.closest(".cat-chip");
      if (!chip) return;
      bulkCategory = chip.dataset.cat;
      document.querySelectorAll("#bulk-category .cat-chip").forEach((c) =>
        c.classList.toggle("selected", c === chip));
    });
    $("bulk-preview").addEventListener("change", (e) => {
      const idx = e.target.dataset.bulkCheck;
      if (idx === undefined) return;
      bulkItems[Number(idx)].selected = e.target.checked;
      updateBulkAddButton();
    });
    $("bulk-preview").addEventListener("input", (e) => {
      if (e.target.dataset.bulkName !== undefined) {
        bulkItems[Number(e.target.dataset.bulkName)].name = e.target.value;
        updateBulkAddButton();
      } else if (e.target.dataset.bulkMemo !== undefined) {
        bulkItems[Number(e.target.dataset.bulkMemo)].memo = e.target.value;
      }
    });
    $("btn-bulk-add").addEventListener("click", addBulkRequests);
    // 家族限定レシピ: 貼り付け／レシピ切替、選択・人数・置換・任意グループ、
    // JSON取り込みと削除。選択が変わるたびに材料を生成し直してプレビューへ流す。
    document.querySelectorAll(".bulk-mode-btn").forEach((btn) =>
      btn.addEventListener("click", () => setBulkMode(btn.dataset.bulkMode)));
    $("recipe-list").addEventListener("change", (e) => {
      const t = e.target;
      if (t.dataset.recipeOn !== undefined) {
        const recipe = (state.recipes || {})[t.dataset.recipeOn];
        if (recipe) ensureRecipeSelection(t.dataset.recipeOn, recipe).on = t.checked;
      } else if (t.dataset.recipeVariant !== undefined) {
        const [id, group] = t.dataset.recipeVariant.split(":");
        const recipe = (state.recipes || {})[id];
        if (recipe) ensureRecipeSelection(id, recipe).variants[group] = t.value;
      } else if (t.dataset.recipeGroup !== undefined) {
        const sep = t.dataset.recipeGroup.indexOf(":");
        const id = t.dataset.recipeGroup.slice(0, sep);
        const group = decodeURIComponent(t.dataset.recipeGroup.slice(sep + 1));
        const recipe = (state.recipes || {})[id];
        if (recipe) ensureRecipeSelection(id, recipe).groups[group] = t.checked;
      } else return;
      renderRecipeList();
      regenerateBulkFromRecipes();
    });
    $("recipe-list").addEventListener("click", (e) => {
      const stepBtn = e.target.closest("[data-recipe-step]");
      if (stepBtn) {
        const [id, delta] = stepBtn.dataset.recipeStep.split(":");
        const recipe = (state.recipes || {})[id];
        if (!recipe) return;
        const sel = ensureRecipeSelection(id, recipe);
        sel.servings = Math.min(24, Math.max(0.5, sel.servings + Number(delta)));
        renderRecipeList();
        regenerateBulkFromRecipes();
        return;
      }
      const deleteBtn = e.target.closest("[data-recipe-delete]");
      if (deleteBtn) deleteRecipe(deleteBtn.dataset.recipeDelete);
    });
    $("btn-recipe-import").addEventListener("click", importRecipes);
  }
  $("btn-update-profile").addEventListener("click", updateProfileFromSettings);
  $("btn-logout").addEventListener("click", signOut);
  // btn-open-expense-sheet はプレイヤー情報シートの中身として毎回作り直されるため、
  // ここでは配線しない（openPlayerSheet() 側で都度配線する）
  wireCategoryChips();
  wireStockCategoryChips();
  $("btn-add-destination").addEventListener("click", addDestination);
  $("new-destination-name").addEventListener("keydown", (e) => { if (e.key === "Enter") addDestination(); });
  wireMissionSubtabs();
  wireSettingsAccordion();
  $("btn-member-admin-toggle").addEventListener("click", () => {
    memberAdminOpen = !memberAdminOpen;
    updateMemberAdminToggle();
  });
  $("btn-renew-invite").addEventListener("click", renewFamilyInvite);
  $("btn-copy-code").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("set-invite-code").value);
      showToast("コピーしました 📋", { sound: false });
    } catch (e) { showToast("コピー失敗"); }
  });
  $("opt-sound").checked = state.soundOn;
  $("opt-sound").addEventListener("change", (e) => {
    state.soundOn = e.target.checked;
    localStorage.setItem("soundOn", String(state.soundOn));
  });
  // そろそろ切れるかも: 何日前から知らせるか（家族共通）
  $("opt-low-lead").addEventListener("change", (e) => saveLowLeadDays(e.target.value));
  // テーマ
  $("opt-theme").value = localStorage.getItem("theme") || "auto";
  $("opt-theme").addEventListener("change", (e) => applyTheme(e.target.value));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((localStorage.getItem("theme") || "auto") === "auto") applyTheme("auto");
  });
  // 追加シートの任意項目（折りたたみ）。中の値が変わったら閉じたときの要約も更新する
  $("btn-more-fields").addEventListener("click", toggleMoreFields);
  $("more-fields").addEventListener("input", updateMoreFieldsSummary);
  $("more-fields").addEventListener("change", updateMoreFieldsSummary);
  $("more-fields").addEventListener("click", () => setTimeout(updateMoreFieldsSummary, 0)); // 行き先チップ
  // 写真: 選ぶ / 外す / 拡大して見る
  $("req-photo-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    pendingReqPhoto = file;
    const reader = new FileReader();
    reader.onload = (ev) => setReqPhotoPreview(ev.target.result);
    reader.readAsDataURL(file);
  });
  $("btn-req-photo-clear").addEventListener("click", (e) => {
    e.preventDefault();
    pendingReqPhoto = "";           // 「外す」の意思表示
    setReqPhotoPreview("");
  });
  $("btn-req-photo-icon").addEventListener("click", (e) => {
    e.preventDefault();
    openIconPicker({ onSelect: (path) => { pendingReqPhoto = path; setReqPhotoPreview(path); } });
  });
  $("btn-icon-picker-close").addEventListener("click", closeIconPicker);
  $("btn-icon-picker-camera").addEventListener("click", () => {
    const cb = iconPickerOnCamera;
    closeIconPicker();
    if (cb) cb();
  });
  $("btn-photo-viewer-close").addEventListener("click", closePhotoViewer);
  $("photo-viewer").addEventListener("click", (e) => {
    if (e.target === $("photo-viewer")) closePhotoViewer();
  });
  // 写真はいろんな画面に出るので、まとめて受ける
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-photo]");
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    openPhotoViewer(el.dataset.photo);
  });
  // メンテナンス（更新・復旧）
  $("btn-refresh-data").addEventListener("click", doPullRefresh);
  $("btn-force-update").addEventListener("click", forceRefreshApp);
  $("btn-force-signout").addEventListener("click", forceSignOut);
  $("btn-apply-update").addEventListener("click", applyUpdate);
  initPullToRefresh();
  // ページ内タブの横スワイプは使わない。
  showAppVersion();
  // ホーム画面ショートカット（?action=add）から起動されたら追加シートを開く
  if (new URLSearchParams(location.search).get("action") === "add") {
    setTimeout(() => { if ($("screen-main").classList.contains("active")) openSheet(); }, 900);
  }
  $("btn-enable-push").addEventListener("click", togglePush);
  $("btn-add-reminder-time").addEventListener("click", addReminderTime);
  $("reminder-time-input").addEventListener("keydown", (e) => { if (e.key === "Enter") addReminderTime(); });
  initPushOnLoad();
  // Enter キーも追加ボタンと同じ分岐。
  $("new-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { if (editingRequestId) updateRequest(); else addRequest(); } });
  $("auth-password").addEventListener("keydown", (e) => { if (e.key === "Enter") submitAuthForm(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    closeSheet();
    if (typeof closeBulkSheet === "function") closeBulkSheet();
    closeStockSheet();
    closeMissionSheet();
    closeStockDetail();
    closeHowto();
    closeHistorySheet();
    closeExpenseSheet();
  });
  $("btn-stock-sheet-close").addEventListener("click", closeStockSheet);
  $("btn-add-stock").addEventListener("click", addStock);
  // ストック登録シートの任意項目（折りたたみ）。中の値が変わったら閉じたときの要約も更新する
  $("btn-stock-more-fields").addEventListener("click", toggleStockMoreFields);
  $("stock-more-fields").addEventListener("input", updateStockMoreFieldsSummary);
  $("stock-more-fields").addEventListener("change", updateStockMoreFieldsSummary);
  $("stock-more-fields").addEventListener("click", () => setTimeout(updateStockMoreFieldsSummary, 0)); // 行き先チップ
  $("btn-stock-photo-icon").addEventListener("click", (e) => {
    e.preventDefault();
    openIconPicker({
      onSelect: (path) => {
        pendingStockPhoto = path;
        $("stock-photo-preview-wrap").innerHTML = `<img class="stock-photo-preview" src="${path}" alt="プレビュー" />`;
        $("stock-photo-input").value = "";
      },
    });
  });
  // ストック詳細シートで写真を撮る/選ぶを選んだときの共有ファイル入力
  $("stock-detail-photo-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file || !stockPhotoTargetId) return;
    replaceStockPhoto(stockPhotoTargetId, file);
    stockPhotoTargetId = null;
  });
  $("btn-expense-sheet-close").addEventListener("click", closeExpenseSheet);
  $("btn-add-expense").addEventListener("click", addExtraExpense);
  $("expense-amount").addEventListener("keydown", (e) => { if (e.key === "Enter") addExtraExpense(); });
  $("expense-receipt-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) runReceiptOcr(file);
  });
  $("stock-name").addEventListener("keydown", (e) => { if (e.key === "Enter") addStock(); });
  // Mission sheet
  $("btn-mission-sheet-close").addEventListener("click", closeMissionSheet);
  $("btn-add-mission").addEventListener("click", addMission);
  $("mission-title-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("mission-target").focus(); });
  document.querySelectorAll(".slp-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      stockAddLevel = btn.dataset.lvl;
      document.querySelectorAll(".slp-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });
  // 「X分前」ラベルを5分おきに静かに更新（アニメーションなし）
  setInterval(() => {
    document.querySelectorAll("[data-timeago]").forEach(el => {
      const ts = parseInt(el.dataset.timeago, 10);
      if (ts) el.textContent = timeAgo(ts);
    });
  }, 5 * 60000);
}

const APP_ABOUT_HISTORY_KEY = "otsukaiAbout";
function openAppAbout() {
  const dialog = $("app-about-dialog");
  if (!dialog || dialog.open) return;
  history.pushState({ ...(history.state || {}), [APP_ABOUT_HISTORY_KEY]: true }, "");
  dialog.showModal();
  $("btn-app-about-close")?.focus();
}
function closeAppAbout(fromHistory = false) {
  const dialog = $("app-about-dialog");
  if (dialog?.open) dialog.close();
  if (!fromHistory && history.state?.[APP_ABOUT_HISTORY_KEY]) history.back();
}
window.addEventListener("popstate", () => {
  if ($("app-about-dialog")?.open && !history.state?.[APP_ABOUT_HISTORY_KEY]) closeAppAbout(true);
});

// i-mobile のバナータグを端末別に注入する。
// SP/PC 用タグを別サイト/別プラットフォームで併用するのは規約違反のため、
// 端末判定して片方だけを差し込む。
function injectImobileBanner(slotId, config) {
  const slot = document.getElementById(slotId);
  if (!slot) return;
  const content = slot.querySelector(".ad-content");
  if (!content || content.children.length > 0) return;
  const isMobile = /iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent)
    || window.matchMedia("(max-width: 767px)").matches;
  const variant = isMobile ? config.sp : config.pc;
  const adDiv = document.createElement("div");
  adDiv.id = variant.elementid;
  content.appendChild(adDiv);
  // マウント先の div を差し込んだ時点ではまだ中身は空（広告SDKが後から非同期に描画する）。
  // ここで即 .has-ad を付けると、広告がブロックされた／在庫切れのときに
  // 「広告」ラベルだけの空枠が出てしまう（実際に発生した不具合）。
  // 実際に広告SDKが中身を描き込んだときだけ枠を表示する。
  const observer = new MutationObserver(() => {
    if (adDiv.children.length > 0) {
      slot.classList.add("has-ad");
      observer.disconnect();
    }
  });
  observer.observe(adDiv, { childList: true });
  // spot.js は全スポットで共通なので一度だけ読み込む
  if (!document.querySelector('script[data-imobile-loader]')) {
    const loader = document.createElement("script");
    loader.async = true;
    loader.src = "https://imp-adedge.i-mobile.co.jp/script/v1/spot.js?20220104";
    loader.setAttribute("data-imobile-loader", "1");
    document.head.appendChild(loader);
  }
  const pushScript = document.createElement("script");
  pushScript.text = '(window.adsbyimobile=window.adsbyimobile||[]).push({pid:'
    + config.pid + ',mid:' + variant.mid + ',asid:' + variant.asid
    + ',type:"banner",display:"inline",elementid:"' + variant.elementid + '"});';
  document.head.appendChild(pushScript);
}

// 📣 お知らせ（news.js）の「新しいお知らせ」バッジ。
// news.js 先頭の id を端末ごとに localStorage で既読管理し、未読なら設定タブの
// ボタンに赤丸を出す。押すと既読にして news.html を開く（リンクの既定動作）。
// あわせて、未読かつまだ見せていないお知らせがあれば、メイン画面に入った直後に1回だけ
// モーダル（#news-modal）で知らせる。「読む」= news.html を開いて既読、「あとで」= 閉じるだけ
// （赤丸は残す）。同じお知らせで2回は出さない（newsModalShownId）。
// 強制アップデートのモーダルが出ているときは重ねない（そちらが優先）。
const NEWS_SEEN_KEY = "newsSeenId";
const NEWS_MODAL_KEY = "newsModalShownId";
function initNewsBadge() {
  const btn = $("btn-news"), dot = $("news-dot");
  if (!btn || !dot || typeof NEWS === "undefined" || !NEWS.length) return;
  const latest = NEWS[0];
  const refresh = () => { dot.style.display = localStorage.getItem(NEWS_SEEN_KEY) === latest.id ? "none" : ""; };
  const markSeen = () => { localStorage.setItem(NEWS_SEEN_KEY, latest.id); refresh(); };
  refresh();
  btn.addEventListener("click", markSeen);

  const modal = $("news-modal");
  if (!modal) return;
  $("news-modal-title").textContent = latest.title || "";
  $("news-modal-text").textContent = latest.lead || "";
  $("news-modal-date").textContent = (latest.date || "").replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, d) => `${Number(y)}年${Number(m)}月${Number(d)}日`);
  const close = () => { modal.classList.remove("open"); localStorage.setItem(NEWS_MODAL_KEY, latest.id); };
  $("btn-news-modal-read").addEventListener("click", () => { markSeen(); close(); });
  $("btn-news-modal-later").addEventListener("click", close);
  const shouldShow = () =>
    localStorage.getItem(NEWS_SEEN_KEY) !== latest.id &&
    localStorage.getItem(NEWS_MODAL_KEY) !== latest.id &&
    !$("update-modal").classList.contains("open");
  // 初回オンボーディング（カード／スポットライト）が出ている間は重ねない。閉じたら出す
  const onboardingOpen = () => !!document.querySelector("#onboarding-backdrop.open, #onboarding-spot-backdrop.open");
  const tryShow = () => {
    if (!shouldShow()) return true; // 出す必要なし → 監視も終わり
    if (!$("screen-main").classList.contains("active") || onboardingOpen()) return false;
    modal.classList.add("open");
    return true;
  };
  if (!tryShow()) {
    // ログイン→プロフィール→家族→メイン、と画面が進み、オンボーディングも終わってから出す
    const mo = new MutationObserver(() => { if (tryShow()) mo.disconnect(); });
    ["screen-main", "onboarding-backdrop", "onboarding-spot-backdrop"].forEach((id) => {
      const el = $(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    });
  }
}

// 広告枠: スポットタグを注入する。実際に表示するかどうか（.has-ad）は
// injectImobileBanner 内の MutationObserver が、広告SDKが中身を描いた時点で判断する。
function initAdSlots() {
  // お買い物タブ末尾: i-mobile「アプリ内画面」
  injectImobileBanner("ad-slot-requests", {
    pid: 84969,
    sp: { mid: 593257, asid: 1943162, elementid: "im-7040bbe7847b4566a55b7d7c7a938df8" },
    pc: { mid: 593256, asid: 1943160, elementid: "im-f608a24b4fb04fe5935a22b765b2ce42" },
  });
  // ログイン画面: i-mobile「ログイン画面 バナー」
  injectImobileBanner("ad-slot-auth", {
    pid: 84969,
    sp: { mid: 593257, asid: 1932940, elementid: "im-ff2d5e1043d04affb90900196031d7cc" },
    pc: { mid: 593256, asid: 1932939, elementid: "im-2f7e44594cec42cf857e64398b7496a4" },
  });
}

function init() {
  // PWAはHTMLをネットワーク優先・JSをキャッシュ優先で配信するため、デプロイ直後は
  // 「新しいHTML＋更新前の古いJS」という食い違いが一時的に起こりうる（SWが新しい
  // バージョンに切り替わるまでの数十分〜1時間）。その間に古いJSが新HTMLに無い要素を
  // $(id) で参照すると例外になり、ここで丸ごと落ちると画面が真っ白のまま進まなくなる
  // （実際に発生した障害）。1つの配線が失敗しても残りが動くよう個別に守る。
  const safely = (fn, label) => { try { fn(); } catch (e) { console.error(`[init] ${label} failed:`, e); } };
  safely(wireGlobalEvents, "wireGlobalEvents");
  safely(wireTabs, "wireTabs");
  safely(initAdSlots, "initAdSlots");
  safely(initNewsBadge, "initNewsBadge");
  if (!isConfigured) {
    showScreen("config");
    return;
  }
  if (firebaseInitFailed) {
    showScreen("load-error");
    return;
  }
  safely(initAuthListener, "initAuthListener");
}
init();

// 現在のキャッシュ版（= アプリのバージョン）を Service Worker から取得して表示
function showAppVersion() {
  const el = $("app-version");
  if (!el) return;
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
    el.textContent = "（オンライン版）";
    return;
  }
  const onMsg = (e) => {
    if (e.data && e.data.type === "VERSION") {
      el.textContent = String(e.data.version).replace("otsukai-", "");
      navigator.serviceWorker.removeEventListener("message", onMsg);
    }
  };
  navigator.serviceWorker.addEventListener("message", onMsg);
  navigator.serviceWorker.controller.postMessage({ type: "GET_VERSION" });
  setTimeout(() => { if (el.textContent === "—") el.textContent = "（取得できません）"; }, 2000);
}

// ===== スライドで更新（引っ張って更新） =====
// リアルタイム同期しているので通常は不要だが、「表示がおかしい気がする」ときに
// 手元で確かめられる操作があると安心なので用意する。
// 実行内容: アプリの更新チェック（SW）。家族データのリスナーは既にリアルタイムで
// 張られたままなので、ここで張り直す（＝全サブツリーを再取得する）必要は無い。
let ptrStartY = null, ptrPulling = false, ptrRefreshing = false;

function atPageTop() {
  return ($("shopping-scroll")?.scrollTop || 0) <= 0;
}
// シートが開いている間は無効（そちらのスクロールを邪魔しないため）
function ptrBlocked() {
  return !!document.querySelector(".sheet.open") ||
    !document.getElementById("screen-main").classList.contains("active");
}

function ptrIndicator() {
  let el = document.getElementById("ptr-indicator");
  if (!el) {
    el = document.createElement("div");
    el.id = "ptr-indicator";
    el.className = "ptr-indicator";
    el.innerHTML = `<span class="ptr-spinner">🔄</span>`;
    document.body.appendChild(el);
  }
  return el;
}

async function doPullRefresh() {
  if (ptrRefreshing) return;
  ptrRefreshing = true;
  const el = ptrIndicator();
  el.classList.add("spinning");
  try {
    if (swRegistration) await swRegistration.update().catch(() => {});
    await new Promise((r) => setTimeout(r, 600)); // 体感用の最小表示時間
    showToast("🔄 最新の状態に更新しました", { sound: false });
  } finally {
    el.classList.remove("spinning", "visible");
    el.style.transform = "";
    ptrRefreshing = false;
  }
}

function initPullToRefresh() {
  const THRESHOLD = 70;
  document.addEventListener("touchstart", (e) => {
    if (ptrRefreshing || ptrBlocked() || !e.target.closest("#shopping-scroll") || !atPageTop() || e.touches.length !== 1) { ptrStartY = null; return; }
    ptrStartY = e.touches[0].clientY;
    ptrPulling = false;
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (ptrStartY === null || ptrRefreshing) return;
    const dy = e.touches[0].clientY - ptrStartY;
    if (dy <= 0) { ptrStartY = null; return; }
    if (!atPageTop()) { ptrStartY = null; return; }
    ptrPulling = true;
    const el = ptrIndicator();
    el.classList.add("visible");
    const pull = Math.min(dy * 0.5, 90);
    el.style.transform = `translate(-50%, ${pull}px) rotate(${pull * 4}deg)`;
    el.classList.toggle("ready", dy >= THRESHOLD);
  }, { passive: true });

  document.addEventListener("touchend", () => {
    if (ptrStartY === null) return;
    const el = ptrIndicator();
    const ready = el.classList.contains("ready");
    el.classList.remove("ready");
    ptrStartY = null;
    if (ptrPulling && ready) doPullRefresh();
    else { el.classList.remove("visible"); el.style.transform = ""; }
    ptrPulling = false;
  }, { passive: true });
}

// ===== PWA: Service Worker 登録と更新の検知 =====
// PWA は app-*.js / styles.css をキャッシュ優先で配信するため、放置すると
// 古いバージョンのまま固定されてしまう。そこで
//   1. 新バージョンを検知したら、安全なタイミング（入力や操作の邪魔にならないとき）で
//      全画面の更新モーダルを出す。ソシャゲの強制アップデートと同じく閉じるボタンは無く、
//      「アップデート」を押すまで先に進めない
//   2. 起動時・アプリに戻ったとき・1時間ごとに更新チェック
//   3. それでも直らないとき用に設定タブから「アプリを更新」（全キャッシュ破棄）
// の3段構えにする。
let swRegistration = null;
let reloadingForUpdate = false;
let updateRequested = false; // ユーザーが「アップデート」を押したか
let forcedUpdatePending = false;

function showUpdateModal() {
  $("update-modal").classList.add("open");
}

// 入力中や何かのシート/モーダルを開いている最中に出すと操作が飛んでしまうため、
// 「何も開いておらず、入力欄にフォーカスも無く、画面が見えている」ときだけ表示する。
// シート/モーダルが開いているかの判定は tabSwipeBlocked() と同じ考え方（スワイプ抑止と同条件）。
// skipWaiting() をSW側のinstallで即呼ばないのと同じ理由（CLAUDE.md 参照）。
function isSafeToAutoUpdate() {
  if (document.hidden || tabSwipeBlocked()) return false;
  const ae = document.activeElement;
  if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return false;
  return true;
}
// 安全なタイミングになるまで数秒おきに見に行き、条件がそろったら強制アップデートの
// モーダルを出す（出たあとは背面を操作できなくなるので、以降は確認し直さない）。
function scheduleForcedUpdate() {
  if (forcedUpdatePending) return;
  forcedUpdatePending = true;
  const tryNow = () => {
    if (!forcedUpdatePending || updateRequested) { forcedUpdatePending = false; return; }
    if (isSafeToAutoUpdate()) {
      forcedUpdatePending = false;
      showUpdateModal();
    } else {
      setTimeout(tryNow, 8000);
    }
  };
  tryNow();
}

// 「アップデート」を押したときの処理。待機中の新バージョンを有効化し、
// 切り替わったら1回だけ再読み込みする
function applyUpdate() {
  updateRequested = true;
  const waiting = swRegistration && swRegistration.waiting;
  if (!waiting) { location.reload(); return; }
  showToast("更新しています…", { sound: false });
  waiting.postMessage({ type: "SKIP_WAITING" });
  // controllerchange を待つが、来なかった場合の保険で 3 秒後に再読み込み
  setTimeout(() => { if (!reloadingForUpdate) { reloadingForUpdate = true; location.reload(); } }, 3000);
}

// 最後の手段: 全キャッシュを捨てて Service Worker を作り直し、再取得させる
async function forceRefreshApp() {
  if (!confirm("アプリを最新版に更新しますか？\n\nキャッシュを破棄して読み込み直します（ログイン状態や家族のデータはそのままです）。")) return;
  showToast("最新版を取得しています…", { sound: false });
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch (e) { console.error("forceRefreshApp failed", e); }
  // クエリを付けてキャッシュを確実にすり抜ける
  location.replace(location.pathname + "?fresh=" + Date.now());
}

// データがおかしいときの復旧用: ログアウトしてローカル状態も消す
async function forceSignOut() {
  if (!confirm("ログアウトして、この端末に保存された表示設定をリセットしますか？\n\n家族のデータ（買い物リストなど）は消えません。")) return;
  try {
    await signOut();
  } catch (e) { console.error(e); }
  try {
    // 端末ローカルの設定・既読情報などをクリア（テーマは残さない＝初期状態へ）
    localStorage.clear();
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) { console.error(e); }
  location.replace(location.pathname + "?fresh=" + Date.now());
}

if ("serviceWorker" in navigator) {
  // 起動時点で SW に制御されていたか（＝初回登録かどうかの判定に使う）
  const hadControllerAtStart = !!navigator.serviceWorker.controller;
  window.addEventListener("load", async () => {
    try {
      // updateViaCache:"none" … sw.js を HTTP キャッシュ経由で比較させない。
      // 既定（"imports"）だとブラウザのキャッシュが残っている間は更新を検知できず、
      // 新バージョンを配信しても古いままになることがある。
      const reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
      swRegistration = reg;

      // すでに新バージョンが待機している
      if (reg.waiting && navigator.serviceWorker.controller) scheduleForcedUpdate();

      // これから入ってくる新バージョンを監視
      reg.addEventListener("updatefound", () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener("statechange", () => {
          if (sw.state === "installed" && navigator.serviceWorker.controller) scheduleForcedUpdate();
        });
      });

      // 制御する Service Worker が変わったとき。
      // 初回登録でも（未制御 → 制御）発火するため、無条件に再読み込みすると
      // 入力途中の画面が巻き込まれる。ユーザーが「アップデート」を押したときだけ
      // 再読み込みし、それ以外（他のタブで更新された等）は強制モーダルの表示にとどめる。
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (updateRequested) {
          if (reloadingForUpdate) return;
          reloadingForUpdate = true;
          location.reload();
        } else if (hadControllerAtStart) {
          // 他のタブなどで新バージョンが有効化された → 強制アップデートのモーダルを出す
          scheduleForcedUpdate();
        }
        // 初回登録（起動時に制御なし → 制御された）は何もしない
      });

      // 更新チェック: 起動直後・アプリに戻ったとき・1時間ごと
      const checkUpdate = () => reg.update().catch(() => {});
      checkUpdate();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(); });
      setInterval(checkUpdate, 60 * 60 * 1000);
    } catch (e) { /* 登録失敗時は通常の Web ページとして動作する */ }
  });
}
