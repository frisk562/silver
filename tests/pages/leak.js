/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Page for tests/app/leaks.js. It writes every kind of storage with ?write=TOKEN and
// reads it back with ?read=1. Results go into document.title, because tests cannot
// reach page content: "W:ok" after writing, "R:" + JSON after reading, "E:" on errors.
// ?listen=1 and ?send=TOKEN use BroadcastChannel and a SharedWorker ("L:" + JSON, "S:ok").
// ?open=link and ?open=window open a tab from this page ("O:ok").
const q = new URLSearchParams(location.search);

const kv = {
  open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("leak", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async put(key, value) {
    const db = await this.open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  },
  async get(key) {
    const db = await this.open();
    const value = await new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value;
  },
};

async function write(token) {
  document.cookie = `leak=${token}; path=/; max-age=9999`;
  await fetch(`/set?srv=${token}`, { cache: "no-store" });
  localStorage.setItem("leak", token);
  sessionStorage.setItem("leak", token);
  window.name = token;
  await kv.put("leak", token);
  const cache = await caches.open("leak");
  await cache.put("leak-item", new Response(token));
  await navigator.serviceWorker.register("leak-sw.js");
}

async function read() {
  const header = await (await fetch("/cookies", { cache: "no-store" })).text();
  const m = /<title>(.*)<\/title>/.exec(header);
  let cached = null;
  if (await caches.has("leak")) {
    const hit = await (await caches.open("leak")).match("leak-item");
    cached = hit ? await hit.text() : null;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  return {
    cookie: document.cookie || null,
    server: m && m[1] !== "none" ? m[1] : null,
    local: localStorage.getItem("leak"),
    session: sessionStorage.getItem("leak"),
    name: window.name || null,
    idb: await kv.get("leak"),
    cache: cached,
    sw: reg ? reg.scope : null,
  };
}

(async () => {
  try {
    if (q.has("write")) {
      await write(q.get("write"));
      document.title = "W:ok";
    } else if (q.has("read")) {
      document.title = "R:" + JSON.stringify(await read());
    } else if (q.has("listen")) {
      const got = { bc: [], sw: [] };
      const show = () => { document.title = "L:" + JSON.stringify(got); };
      new BroadcastChannel("leak-bc").onmessage = e => { got.bc.push(String(e.data)); show(); };
      const port = new SharedWorker("leak-shared.js").port;
      port.onmessage = e => { got.sw.push(String(e.data)); show(); };
      port.start();
      show();
    } else if (q.has("send")) {
      const token = q.get("send");
      new BroadcastChannel("leak-bc").postMessage(token);
      const port = new SharedWorker("leak-shared.js").port;
      port.start();
      port.postMessage(token);
      document.title = "S:ok";
    } else if (q.has("open")) {
      if (q.get("open") === "link") {
        const a = document.createElement("a");
        a.href = "leak.html?read=1&via=link";
        a.target = "_blank";
        a.textContent = "leak";
        document.body.append(a);
        a.click();
      } else {
        window.open("leak.html?read=1&via=window", "_blank");
      }
      document.title = "O:ok";
    }
  } catch (e) {
    document.title = "E:" + e;
  }
})();
