// Test-only startup barrier. Observe the actual screen; do not change storage or auth.
async function openSignIn(page) {
  await page.waitForSelector('#screen-welcome.active, #screen-auth.active', {state:'visible'});
  if (await page.locator('#screen-welcome.active').isVisible()) {
    await page.locator('#btn-welcome-login').click();
  }
  await page.waitForSelector('#screen-auth.active', {state:'visible'});
  await page.locator('#auth-email').waitFor({state:'visible'});
}
module.exports={openSignIn};
