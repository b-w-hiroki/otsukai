const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(process.env.NOTIFICATION_SW_TEST_SOURCE ||
  path.join(__dirname, "..", "firebase-messaging-sw.js"), "utf8");

// Real candidate source; Firebase imports and browser APIs are only inert stubs.
// The second simulated SDK click listener detects unwanted propagation.
function fixture(scope, script, windows = [], { matchFails = false, openFails = false, canOpen = true } = {}) {
  const target = new URL("./app.html", script).href;
  const log = [], listeners = [], shown = [];
  let background;
  const self = {
    registration: { scope, showNotification: async (title, options) => shown.push({title, options}) },
    location: new URL(script),
    FIREBASE_CONFIG: { apiKey: "local-only" },
    clients: {
      matchAll: async options => {
        assert.equal(options.type, "window");
        assert.equal(options.includeUncontrolled, true);
        log.push("match");
        if (matchFails) throw new Error("enumeration failed");
        return windows.map(({url, id, fail, noFocus}) => ({
          url,
          ...(noFocus ? {} : {focus: async () => {
            log.push("focus:"+id);
            if (fail) throw new Error("window closed");
            return {url};
          }})
        }));
      },
      ...(canOpen ? { openWindow: async url => {
        log.push("open:"+url);
        if (openFails) throw new Error("open refused");
        return {url};
      }} : {})
    },
    addEventListener: (type, callback) => {
      assert.equal(type, "notificationclick");
      listeners.push(callback);
    }
  };
  const context = vm.createContext({
    self, URL,
    importScripts: name => {
      if (name.includes("firebase-messaging-compat")) {
        self.addEventListener("notificationclick", event => {
          log.push("sdk-click");
          event.stopImmediatePropagation();
        });
      }
    },
    firebase: {
      initializeApp: () => {},
      messaging: () => ({onBackgroundMessage: callback => { background = callback; }})
    }
  });
  vm.runInContext(source, context);
  async function click(data) {
    let stopped = false;
    const waits = [];
    const event = {
      notification: {data,close: () => log.push("close")},
      stopImmediatePropagation() { stopped = true; },
      waitUntil(promise) { waits.push(promise); }
    };
    for (const callback of listeners) {
      callback(event);
      if (stopped) break;
    }
    assert.equal(waits.length, 1, "exactly one handler extends worker lifetime");
    await waits[0];
    assert.equal(stopped, true, "prevent alternate SDK navigation");
  }
  return { target, log, shown, click, background };
}

for (const [scope, script] of [
  ["https://app.example.invalid/", "https://app.example.invalid/firebase-messaging-sw.js"],
  ["https://pages.example.invalid/otsukai/", "https://pages.example.invalid/otsukai/firebase-messaging-sw.js"],
  ["https://app.example.invalid/fcm/", "https://app.example.invalid/firebase-messaging-sw.js"],
  ["https://pages.example.invalid/otsukai/fcm/", "https://pages.example.invalid/otsukai/firebase-messaging-sw.js?v=171"]
]) {
  const target = new URL("./app.html", script).href;
  const guide = new URL("./guide.html", script).href;
  const app = {url:target, id:"app"};
  const guideClient = {url:guide, id:"guide"};
  const fx = (name, windows, payload, expected, options) =>
    test(scope+" "+name, async () => {
      const f = fixture(scope, script, windows, options);
      await f.click(payload);
      assert.deepEqual(f.log, ["close","match",...expected]);
    });
  fx("app only", [app], {url:"./app.html"}, ["focus:app"]);
  fx("guide listed first", [guideClient, app], {}, ["focus:app"]);
  fx("app listed first", [app, guideClient], {}, ["focus:app"]);
  fx("guide only", [guideClient], {url:guide}, ["open:"+target]);
  fx("no clients", [], undefined, ["open:"+target]);
  fx("nonmatching windows", [
    guideClient, {url:target+"?action=other", id:"query"},
    {url:target+"#elsewhere", id:"fragment"},
    {url:target+"-lookalike", id:"suffix"},
    {url:"https://other.example.invalid/app.html",id:"external"},
    {url:"not-a-url",id:"malformed"}
  ], {url:"//other.example.invalid"}, ["open:"+target]);
  // A future dedicated FCM registration scope must not redefine the app location.
  const scopeApp = new URL("./app.html", scope).href;
  if (scopeApp !== target) {
    fx("dedicated-scope app lookalike ignored", [{url:scopeApp,id:"scope-app"},guideClient],
      {url:scopeApp}, ["open:"+target]);
    fx("actual app still focused from dedicated scope", [{url:scopeApp,id:"scope-app"},app],
      {url:scopeApp}, ["focus:app"]);
  }
  fx("exact target without focus", [{...app,noFocus:true},guideClient], {}, ["open:"+target]);
  fx("focus failure falls back to another app", [
    {...app,id:"closed",fail:true},guideClient,app
  ], {}, ["focus:closed","focus:app"]);
  fx("focus failure opens canonical", [{...app,fail:true},guideClient], {}, ["focus:app","open:"+target]);
  fx("enumeration failure", [guideClient], {}, ["open:"+target], {matchFails:true});
  fx("cannot open", [guideClient], {}, [], {canOpen:false});
  for (const payloadURL of [
    "javascript:alert(1)", "data:text/html,other", "//bad.example.invalid/app.html",
    "https://bad.example.invalid/app.html", "../admin.html", "./app.html?next=other",
    "https://app.example.invalid.evil.invalid/app.html", ["./app.html"], null
  ]) {
    fx("reject notification destination "+JSON.stringify(payloadURL), [guideClient],
      {url:payloadURL}, ["open:"+target]);
  }
  test(scope+" open failure remains a failure", async () => {
    const f = fixture(scope, script, [guideClient], {openFails:true});
    await assert.rejects(f.click({url:"https://bad.example.invalid/"}), /open refused/);
    assert.deepEqual(f.log, ["close","match","open:"+target]);
  });
  test(scope+" background payload stores only canonical URL", async () => {
    const f = fixture(scope, script);
    await f.background({notification:{title:"sample",body:"message"},data:{tag:"test",url:"https://bad.example.invalid"}});
    assert.equal(f.shown.length, 1);
    assert.equal(f.shown[0].title, "sample");
    assert.equal(f.shown[0].options.body, "message");
    assert.equal(f.shown[0].options.tag, "test");
    assert.equal(f.shown[0].options.data.url, target);
    await f.background(undefined);
    assert.equal(f.shown[1].options.tag,"otsukai-reminder");
    assert.equal(f.shown[1].options.data.url,target);
  });
}
