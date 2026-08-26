/**
 * NutriCanada — background service worker.
 *
 * Content scripts run inside the *page's* security context, so a fetch()
 * issued from ingredients.js is treated as coming from https://www.canada.ca
 * and is subject to canada.ca's CORS rules — which is why direct fetches to
 * world.openfoodfacts.org were being blocked by the browser with
 * "No 'Access-Control-Allow-Origin' header is present".
 *
 * host_permissions in manifest.json only grant CORS-exempt cross-origin
 * fetch to extension-privileged contexts (background service worker,
 * popup, options page) — NOT to content scripts. So the fix is to do the
 * network request here, and have the content script relay through
 * chrome.runtime.sendMessage.
 */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'NC_OFF_SEARCH') {
    return false; // not for us, let other listeners (if any) handle it
  }

  (async () => {
    let res;
    try {
      res = await fetch(message.url);
    } catch (networkErr) {
      sendResponse({ networkError: true, message: networkErr && networkErr.message });
      return;
    }

    if (!res.ok) {
      sendResponse({ ok: false, status: res.status });
      return;
    }

    try {
      const data = await res.json();
      sendResponse({ ok: true, status: res.status, data });
    } catch (parseErr) {
      sendResponse({ ok: false, status: res.status, parseError: true });
    }
  })();

  return true; // keep the message channel open for the async sendResponse above
});
