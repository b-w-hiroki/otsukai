// 🍳 家族限定レシピから生成の検証:
// bulkシートの「レシピ」切替でレシピ一覧が出て、複数選択・人数変更・
// 置換バリアント・任意材料グループを反映して材料がプレビューに並ぶ。
// 常備品とストックたっぷりの品は初期未選択、残り少ない品は選択のまま。
// JSON取り込みでレシピが増え、削除で消える。
import { startHarness } from "../harness.mjs";
// Only the loopback test response re-enables the dormant UI. Deployed HTML remains disabled.
const restoreBulkFixture = (rel, text) => rel === "app.html" ? text.replace(/(<button type="button" id="btn-bulk-float"[^>]*?) disabled(?=>)/, "$1").replace('<div id="bulk-sheet" class="sheet" hidden inert>', '<div id="bulk-sheet" class="sheet">') : null;
const t = await startHarness({ transform: restoreBulkFixture, noAnimation: true });
const { page, sleep, errs } = t;
const check = t.check;
await t.ready();

const previewNames = () => page.evaluate(() =>
  [...document.querySelectorAll("[data-bulk-name]")].map((el) => el.value));
const previewRow = (name) => page.evaluate((n) => {
  const inputs = [...document.querySelectorAll("[data-bulk-name]")];
  const i = inputs.findIndex((el) => el.value === n);
  if (i < 0) return null;
  return {
    memo: document.querySelector(`[data-bulk-memo="${i}"]`).value,
    checked: document.querySelector(`[data-bulk-check="${i}"]`).checked,
    badges: [...inputs[i].closest(".bulk-row").querySelectorAll(".bulk-badge")]
      .map((b) => b.textContent),
  };
}, name);

await page.click("#btn-add-float");
await page.click("#btn-bulk-float");
check("主追加シートは閉じ、まとめて追加へ遷移", !(await page.locator("#sheet-add.open").count()));
await sleep(500);
await page.click('[data-bulk-mode="recipe"]');
await sleep(400);
check("レシピ一覧に2件出る", (await page.locator(".recipe-card").count()) === 2);
check("未選択ではプレビューが空", (await page.locator(".bulk-row").count()) === 0);

// カレーを選ぶ: 常備品の塩とストックたっぷりのしょうゆは初期未選択
await page.click('[data-recipe-on="rc1"]');
await sleep(400);
check("カレーの材料が8品並ぶ", (await page.locator(".bulk-row").count()) === 8);
const soy = await previewRow("しょうゆ");
check("ストックたっぷりは未選択＋バッジ",
  soy && !soy.checked && soy.badges.includes("ストックたっぷり"));
const salt = await previewRow("塩");
check("常備品は在庫確認バッジで未選択",
  salt && !salt.checked && salt.badges.includes("在庫確認"));
const rice = await previewRow("米");
check("ストック残り少ないは選択のまま＋バッジ",
  rice && rice.checked && rice.badges.includes("ストック残り少ない"));

// 人数を4人分→2人分へ（0.5刻み×4）
for (let i = 0; i < 4; i++) {
  await page.click('[data-recipe-step="rc1:-0.5"]');
  await sleep(200);
}
const potato = await previewRow("じゃがいも");
check("2人分でじゃがいもが1½個（買うなら2個）",
  potato && potato.memo.startsWith("1½個（買うなら2個）"));
const beef = await previewRow("牛肉");
check("2人分で牛肉が150g", beef && beef.memo.startsWith("150g"));

// 味噌汁も選ぶ: 置換バリアントと任意グループ
await page.click('[data-recipe-on="rc2"]');
await sleep(400);
let names = await previewNames();
check("複数レシピの材料が合流する",
  names.includes("豆腐") && names.includes("だしパック") && names.includes("乾燥わかめ"));
await page.click('[data-recipe-variant="rc2:dashi"][value="granule"]');
await sleep(400);
names = await previewNames();
check("バリアント切替で顆粒だしに置き換わる",
  names.includes("顆粒だし") && !names.includes("だしパック"));
await page.click('[data-recipe-group="rc2:%E3%83%88%E3%83%83%E3%83%94%E3%83%B3%E3%82%B0"]');
await sleep(400);
names = await previewNames();
check("任意グループを外すとわかめが消える", !names.includes("乾燥わかめ"));

// 追加: 選択中の9品だけがリストに入る
check("追加ボタンに9品と出る",
  (await page.locator("#btn-bulk-add").textContent()).includes("9品"));
await page.click("#btn-bulk-add");
await sleep(700);
check("追加後にシートが閉じる", !(await page.locator("#bulk-sheet.open").isVisible()));
for (const name of ["じゃがいも", "豆腐", "顆粒だし"]) {
  check(name + "が追加されている",
    (await page.locator("#list-open .check-row", { hasText: name }).count()) === 1);
}
for (const name of ["しょうゆ", "乾燥わかめ"]) {
  check(name + "は追加されていない",
    (await page.locator("#list-open .check-row", { hasText: name }).count()) === 0);
}

// JSON取り込み → 一覧に増える。壊れたJSONは取り込まれない
await page.click("#btn-add-float");
await page.click("#btn-bulk-float");
check("主追加シートは閉じ、まとめて追加へ遷移", !(await page.locator("#sheet-add.open").count()));
await sleep(500);
await page.click('[data-bulk-mode="recipe"]');
await sleep(300);
await page.click("#recipe-import-details summary");
await page.fill("#recipe-import-text", JSON.stringify({
  title: "おにぎり", baseServings: 2,
  ingredients: [{ key: "rice", name: "米", qty: 1, unit: "合" }],
}));
await page.click("#btn-recipe-import");
await sleep(600);
check("取り込んだレシピが一覧に出る",
  (await page.locator(".recipe-card", { hasText: "おにぎり" }).count()) === 1);
await page.fill("#recipe-import-text", "{壊れたJSON");
await page.click("#btn-recipe-import");
await sleep(400);
check("壊れたJSONではレシピが増えない",
  (await page.locator(".recipe-card").count()) === 3);

// 削除（confirmはハーネスが自動で承諾）
const onigiriCard = page.locator(".recipe-card", { hasText: "おにぎり" });
await onigiriCard.locator("[data-recipe-delete]").click();
await sleep(600);
check("削除すると一覧から消える",
  (await page.locator(".recipe-card", { hasText: "おにぎり" }).count()) === 0);
await page.click("#btn-bulk-close");

if (errs.length) console.log(errs);
await t.finish();
