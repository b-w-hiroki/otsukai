// 📋「まとめて追加」（貼り付け取り込み）の検証:
// 1行1品の買い物メモを貼ると品名と分量メモに分かれてプレビューに出る。
// 同じ品名は1品にまとまり、既にリストにある品・[x]購入済みの品・
// 「在庫確認」見出し以降の品は初期状態で未選択になる。
// 選んだ品だけが一括追加され、品名に分量が混ざらない。
import { startHarness } from "../harness.mjs";
// Only the loopback test response re-enables the dormant UI. Deployed HTML remains disabled.
const restoreBulkFixture = (rel, text) => rel === "app.html" ? text.replace(/(<button type="button" id="btn-bulk-float"[^>]*?) disabled(?=>)/, "$1").replace('<div id="bulk-sheet" class="sheet" hidden inert>', '<div id="bulk-sheet" class="sheet">') : null;
const t = await startHarness({ transform: restoreBulkFixture, noAnimation: true, dialogAction: "dismiss" });
const { page, sleep, errs } = t;
const check = t.check;
await t.ready();

// 320/390でフッターに追加ボタンだけ。追加画面のまとめてボタンは使える。
for (const width of [320, 390]) {
  await page.setViewportSize({width,height:844});
  await page.click("#btn-add-float");
  const box=await page.locator("#btn-bulk-float").boundingBox();
  check(width+"px: まとめて導線は画面内・44px", box && box.x>=0 && box.x+box.width<=width+1 && box.height>=44);
  check(width+"px: フッターは追加1ボタンだけ", (await page.locator("#shortcut-float-wrap button").count())===1 &&
    (await page.locator(".bottom-nav,#btn-shortcut-toggle").count())===0);
  await page.fill("#new-name","未保存の試験品");
  await page.click("#btn-bulk-float");
  check(width+"px: 切替キャンセルで入力保持", (await page.locator("#sheet-add.open").count())===1 &&
    (await page.inputValue("#new-name"))==="未保存の試験品" && (await page.locator("#bulk-sheet.open").count())===0);
  await page.click("#btn-sheet-close");
}
// シードには未受託の「牛乳」「卵」、買いに行くの「食パン」がある
await page.click("#btn-add-float");
await page.click("#btn-bulk-float");
check("主追加シートは閉じ、まとめて追加へ遷移", !(await page.locator("#sheet-add.open").count()));
await sleep(500);
check("まとめて追加シートが開く", await page.locator("#bulk-sheet.open").isVisible());
check("貼る前は追加ボタンが無効", await page.locator("#btn-bulk-add").isDisabled());

await page.fill("#bulk-text", [
  "- [ ] 牛乳 1本",
  "- [ ] 玉ねぎ 1個",
  "- [ ] 玉ねぎ 2個",
  "- [ ] にんじん 3本",
  "- [x] 洗剤",
  "在庫確認（あれば買わない）:",
  "- [ ] 塩・こしょう（在庫確認）",
].join("\n"));
await sleep(400);

const rows = page.locator(".bulk-row");
check("プレビューは重複をまとめて6品", (await rows.count()) === 6);
check("玉ねぎの分量メモが＋でつながる",
  (await page.locator('[data-bulk-memo]').nth(1).inputValue()) === "1個＋2個");
check("既にリストにある牛乳は未選択",
  !(await page.locator('[data-bulk-check="0"]').isChecked()));
check("既存品のバッジが出る",
  (await page.locator(".bulk-badge", { hasText: "既にリストにある" }).count()) === 1);
check("購入済みの記載は未選択",
  !(await page.locator('[data-bulk-check="3"]').isChecked()));
check("在庫確認の品は未選択",
  !(await page.locator('[data-bulk-check="4"]').isChecked()) &&
  !(await page.locator('[data-bulk-check="5"]').isChecked()));
check("追加ボタンに選択数が入る",
  (await page.locator("#btn-bulk-add").textContent()).includes("2品"));

// 在庫確認の塩だけ手で選んで、共通メモ付きで追加する
await page.click('[data-bulk-check="4"]');
await page.fill("#bulk-common-memo", "週末の買い出し");
check("選択数が3品になる",
  (await page.locator("#btn-bulk-add").textContent()).includes("3品"));
await page.click("#btn-bulk-add");
await sleep(700);
check("追加後にシートが閉じる", !(await page.locator("#bulk-sheet.open").isVisible()));
check("玉ねぎが1品だけ追加されている",
  (await page.locator("#list-open .check-row", { hasText: "玉ねぎ" }).count()) === 1);
check("にんじんが追加されている",
  (await page.locator("#list-open .check-row", { hasText: "にんじん" }).count()) === 1);
check("手で選んだ塩が追加されている",
  (await page.locator("#list-open .check-row", { hasText: "塩" }).count()) === 1);
check("未選択のこしょうは追加されていない",
  (await page.locator("#list-open .check-row", { hasText: "こしょう" }).count()) === 0);
check("購入済みの洗剤は追加されていない",
  (await page.locator("#list-open .check-row", { hasText: "洗剤" }).count()) === 0);
check("牛乳は元の1品のまま（二重追加なし）",
  (await page.locator("#list-open .check-row", { hasText: "牛乳" }).count()) === 1);

// 空で開き直しても壊れない
await page.click("#btn-add-float");
await page.click("#btn-bulk-float");
check("主追加シートは閉じ、まとめて追加へ遷移", !(await page.locator("#sheet-add.open").count()));
await sleep(500);
check("開き直すと貼り付け欄は空", (await page.inputValue("#bulk-text")) === "");
check("空のときは追加ボタンが無効", await page.locator("#btn-bulk-add").isDisabled());
await page.click("#btn-bulk-close");
await sleep(400);
check("閉じられる", !(await page.locator("#bulk-sheet.open").isVisible()));

if (errs.length) console.log(errs);
await t.finish();
