import {startHarness} from "../../harness.mjs";
import {openSignIn} from "./open-sign-in.cjs";
const t=await startHarness({noAnimation:true,authUser:"signed-out",authDelayMs:1200});
const {page:p,url,check}=t;
await p.goto(url+"app.html",{waitUntil:"domcontentloaded"});
// Historical race: immediate isVisible returns false before auth restoration completes.
check("fault control: early welcome visibility probe false",!await p.locator("#btn-welcome-login").isVisible());
await p.waitForSelector("#screen-welcome.active");
check("fault control: login fields remain hidden without welcome action",!await p.locator("#auth-email").isVisible());
await openSignIn(p);
check("candidate waits, uses actual login button and reaches visible fields",await p.locator("#auth-email").isVisible()&&await p.locator("#auth-password").isVisible());
await p.fill("#auth-email","demo@example.test");
check("candidate can fill real login input",await p.locator("#auth-email").inputValue()==="demo@example.test");
await p.reload({waitUntil:"domcontentloaded"});
await openSignIn(p);
check("returning device auth screen accepted",await p.locator("#screen-auth.active").isVisible());
await t.finish();
