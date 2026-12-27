// 履歴シートが「開いた後に閉じられる」ことの回帰テスト
import { startHarness } from "../harness.mjs";
const t = await startHarness();
const { url, browser, ctx, page, errs, sleep, OUT } = t;
const check = t.check;

await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#screen-main", { state: "visible", timeout: 20000 });
await sleep(800);

// 履歴を開く（完了28件＝かなり長い）
await t.openHistory();
await sleep(800);
check("履歴シートが開く", await page.locator("#history-sheet.open").count() === 1);
const rows = await page.locator("#history-list .req-row").count();
check("履歴に多数のアイテム", rows >= 20, rows + "件");
const legacy = page.locator("#history-list .req-row").filter({hasText:"オレンジジュース"});
check("旧購入は表示・金額記録を維持し、取り消しを案内", await legacy.isVisible() &&
  await legacy.locator(".cost-btn").isVisible() && (await legacy.innerText()).includes("取り消し対象外"));
check("旧購入に取り消し操作は出ない", await legacy.locator('[data-act="reopen"]').count()===0);

// シートが画面内に収まっているか
const sheetBox = await page.locator("#history-sheet").boundingBox();
check("シート上端が画面内 (y>=0)", sheetBox.y >= 0, "y=" + Math.round(sheetBox.y));
check("シート高さが画面以下", sheetBox.height <= 844, Math.round(sheetBox.height) + "px");

// ✕ボタンが画面内でクリック可能か
const closeBtn = page.locator("#btn-history-close");
const cb = await closeBtn.boundingBox();
check("✕ボタンが画面内", cb && cb.y >= 0 && cb.y + cb.height <= 844, cb ? "y=" + Math.round(cb.y) : "not found");
check("✕ボタンが可視", await closeBtn.isVisible());

// 実際に閉じる
await closeBtn.click();
await sleep(600);
check("✕タップで閉じる", await page.locator("#history-sheet.open").count() === 0);
check("背景も消える", await page.locator("#sheet-backdrop.open").count() === 0);

// 背景タップでも閉じられるか
await t.openHistory();
await sleep(700);
await page.locator("#sheet-backdrop").click({ position: { x: 195, y: 40 } });
await sleep(600);
check("背景タップで閉じる", await page.locator("#history-sheet.open").count() === 0);

// 履歴内スクロール後もヘッダーが残るか（sticky）
await t.openHistory();
await sleep(700);
await page.locator("#history-sheet .sheet-content").evaluate(el => el.scrollTop = 600);
await sleep(400);
const cb2 = await page.locator("#btn-history-close").boundingBox();
check("スクロール後も✕が画面内(sticky)", cb2 && cb2.y >= 0 && cb2.y + cb2.height <= 844, cb2 ? "y=" + Math.round(cb2.y) : "not found");
await page.screenshot({ path: `${OUT}/hist-scrolled.png` });
await page.click("#btn-history-close");
await sleep(500);
check("スクロール後も閉じられる", await page.locator("#history-sheet.open").count() === 0);

// 新規購入の証跡を同じplannerで生成し、履歴からの取消を確認。
const dbBefore=await page.evaluate(async()=>JSON.stringify((await db.ref("families/fam1/requests/r6").once("value")).val()));
const total=await page.evaluate(async()=>(await db.ref("families/fam1/stats/uid-parent/completedCount").once("value")).val());
await page.click('[data-check="r1"]');
await page.waitForFunction(()=>state.requests.r1.status==="claimed");
await page.click('[data-complete="r1"]');
await page.waitForFunction(()=>state.requests.r1.status==="done");
await t.openHistory();
check("新版購入は取り消しボタンあり", await page.locator('[data-act="reopen"][data-id="r1"]').isVisible());
await page.click('[data-act="reopen"][data-id="r1"]');
await page.waitForFunction(()=>state.requests.r1.status==="open");
check("新版購入の取消で統計が一度戻る", await page.evaluate(async n=>(await db.ref("families/fam1/stats/uid-parent/completedCount").once("value")).val()===n,total));
check("旧購入履歴は変更されない", dbBefore===await page.evaluate(async()=>JSON.stringify((await db.ref("families/fam1/requests/r6").once("value")).val())));
await t.finish();
