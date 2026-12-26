/* おうちのおつかい — FCM バックグラウンド受信用 Service Worker
 * アプリを閉じている/バックグラウンドのときに届くプッシュ通知を表示する。
 * メインの sw.js（キャッシュ用）とは別物。getToken に serviceWorkerRegistration として渡す。
 */

// 通知の送信側URLに依存せず、worker本体と同じディレクトリのアプリ本体だけを開く。
// FCM SDK の通知クリック処理より先に登録し、別のタブやURLを開かせない。
const APP_URL = new URL("./app.html", self.location.href).href;

// Existing application entry points: manifest shortcut and maintenance refresh/sign-out.
// Match window identity only; opening a new window always uses APP_URL.
function isShoppingWindow(value) {
  let url;
  try { url = new URL(value); } catch (_) { return false; }
  const app = new URL(APP_URL);
  if (url.origin !== app.origin || url.pathname !== app.pathname ||
      url.username || url.password || url.href.includes("#")) return false;
  return url.href === APP_URL || url.search === "?action=add" || /^\?fresh=[0-9]+$/.test(url.search);
}

async function openShoppingApp() {
  let clients = [];
  try {
    clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  } catch (_) {
    // 列挙できない場合も、通知が指定したURLへは遷移しない。
  }
  for (const client of clients) {
    // An iframe can be a WindowClient even with the canonical URL.
    // If frameType is unavailable, open a new canonical app rather than focusing an unknown frame.
    if (client.frameType !== "top-level" && client.frameType !== "auxiliary") continue;
    if (!isShoppingWindow(client.url) || typeof client.focus !== "function") continue;
    try {
      await client.focus();
      return;
    } catch (_) {
      // タブが閉じた等の場合は別の一致するアプリまたは新規ウィンドウへ。
    }
  }
  if (typeof self.clients.openWindow === "function") return self.clients.openWindow(APP_URL);
}

self.addEventListener("notificationclick", (event) => {
  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil(openShoppingApp());
});

importScripts("https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js");
importScripts("./firebase-config.js");

firebase.initializeApp(self.FIREBASE_CONFIG);

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const n = (payload && payload.notification) || {};
  const data = (payload && payload.data) || {};
  self.registration.showNotification(n.title || "🧺 おうちのおつかい", {
    body: n.body || "買い物リストを確認しよう",
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    tag: data.tag || "otsukai-reminder",
    data: { url: APP_URL }
  });
});
