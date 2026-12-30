// 新規は食品を初期選択し、既存カテゴリと未分類の編集ルールは維持する。
import { startHarness } from "../harness.mjs";
const t = await startHarness({ noAnimation: true });
const { page, sleep } = t;
const check = t.check;
const categoryOf = (collection, name) => page.evaluate(async ({collection, name}) => {
  const snap = await firebase.database().ref("families/fam1/" + collection).once("value");
  const hit = Object.values(snap.val() || {}).find(r => r && r.name === name);
  return hit ? hit.category : undefined;
}, {collection, name});
const chip = (selector, cat) => page.locator(`#${selector} .cat-chip[data-cat="${cat}"]`);
const selected = (selector, cat) => chip(selector, cat).evaluate(el => el.classList.contains("selected"));
await t.ready();

for (const width of [320, 390]) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
  await page.click("#btn-add-float");
  check(`${width}px: 食品が初期選択`, await selected("new-category", "food"));
  check(`${width}px: 選択は1件のみ`, await page.locator("#new-category .selected").count() === 1);
  if (width === 390) {
    await chip("new-category", "food").click();
    check("選択済みの食品をタップしても解除されない", await selected("new-category", "food"));
  }
  const name = "りんご" + width;
  await page.fill("#new-name", name);
  await page.click("#btn-add-request");
  await sleep(600);
  check(`${width}px: 選択操作なしで食品として保存`, await categoryOf("requests", name) === "food");
}

await page.click("#btn-add-float");
await page.fill("#new-name", "洗濯ネット");
await chip("new-category", "other").click();
await page.click("#btn-add-request");
await sleep(600);
check("その他として保存", await categoryOf("requests", "洗濯ネット") === "other");
await page.click("#btn-add-float");
check("開き直すと食品に戻る", await selected("new-category", "food"));
await page.click("#btn-sheet-close");
const edit = async name => {
  const id = await page.evaluate(async name => {
    const snap = await firebase.database().ref("families/fam1/requests").once("value");
    return Object.entries(snap.val() || {}).find(([, r]) => r && r.name === name)?.[0];
  }, name);
  const btn = page.locator(`[data-edit-btn="${id}"]`);
  if (!(await btn.isVisible())) {
    await page.locator(".check-row", { hasText: name }).first().locator(".check-main").click();
  }
  await btn.click();
};
await edit("洗濯ネット");
check("編集時はその他のまま", await selected("new-category", "other"));
await page.click("#btn-add-request");
await sleep(400);
check("カテゴリを変えない編集で既存値を維持", await categoryOf("requests", "洗濯ネット") === "other");
await page.evaluate(async () => firebase.database().ref("families/fam1/requests").push().set({
  name: "旧未分類品", diff: "normal", status: "open", requestedBy: "uid-parent", requestedAt: Date.now()
}));
await sleep(400);
await edit("旧未分類品");
check("旧未分類の編集は勝手に食品にしない", await page.locator("#new-category .selected").count() === 0);
await page.click("#btn-add-request");
check("旧未分類のまま保存できない", await page.locator("#sheet-add.open").isVisible() &&
  (await page.locator("#toasts").innerText()).includes("カテゴリを選んでください"));
await chip("new-category", "daily").click();
await page.click("#btn-add-request");
await sleep(400);
check("明示選択で旧未分類品を保存", await categoryOf("requests", "旧未分類品") === "daily");

await page.click('[data-tab="stock"]');
await page.click("#btn-stock-register");
check("ストックでも食品が初期選択", await selected("stock-category", "food"));
await page.fill("#stock-name", "バナナ試験");
await page.click("#btn-add-stock");
await sleep(600);
check("ストックも食品として保存", await categoryOf("stocks", "バナナ試験") === "food");
await page.click("#btn-stock-register");
await chip("stock-category", "daily").click();
await chip("stock-category", "daily").click();
check("選択済みの日用品をタップしても解除されない", await selected("stock-category", "daily"));
await page.click("#btn-stock-sheet-close");
await page.click("#btn-stock-register");
check("ストックも開き直すと食品に戻る", await selected("stock-category", "food"));
await page.click("#btn-stock-sheet-close");
check("廃止した登録ボタンは存在しない", await page.locator("#btn-shortcut-register").count() === 0);
await t.finish();
