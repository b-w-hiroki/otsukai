import { startHarness } from "../harness.mjs";

const t = await startHarness({ noAnimation: true, authDelayMs: 700 });
const { page, url } = t;
const check = t.check;

try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  check("session restoration keeps the loading screen visible", await page.locator("#screen-loading.active").count() === 1);
  check("login and welcome do not flash during restoration", await page.locator("#screen-auth.active, #screen-welcome.active").count() === 0);
  // Same visibility predicate and 5-second budget as waitForSelector. Poll from
  // Node so a headless worker's requestAnimationFrame scheduling cannot stall the
  // assertion. Keep a failed result/diagnostic rather than silently passing.
  const deadline = Date.now() + 5000;
  const main = page.locator("#screen-main.active");
  let visible = false;
  while (Date.now() <= deadline) {
    if (await main.isVisible()) { visible = Date.now() <= deadline; break; }
    await t.sleep(Math.min(75, Math.max(0, deadline - Date.now())));
  }
  check("signed-in user reaches the app", visible && await main.count() === 1,
    visible ? "" : await page.locator(".screen.active").evaluateAll(els => els.map(el => el.id).join(", ")));
} finally {
  await t.finish();
}
