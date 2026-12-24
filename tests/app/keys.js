/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
// Editable shortcuts: normalising, clashes, reserved keys, broken pref, runs, restart, tab order, recorder, Firefox keys.
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const { Platform } = imp("platform/Platform.sys.mjs");
const { sidebarTabs } = imp("ui/keys/SilverKeysUI.sys.mjs");
const mac = Platform.isMac;
const accel = mac ? { metaKey: true } : { ctrlKey: true };
const press = (key, code, mods = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
const keysOf = id => SilverKeys.list().find(c => c.id === id).keys;
const ran = [];
const register = () => SilverKeys.register({ id: "test.run", label: "Test command", default: "Accel+Alt+Y", run: () => ran.push("test.run") });

Services.prefs.clearUserPref("silver.keys");
register();
assert.equal(SilverKeys.normalize("alt+shift+accel+k"), "Accel+Shift+Alt+K", "order and case");
assert.equal(SilverKeys.normalize("accel+ctrl+k"), mac ? "Accel+Ctrl+K" : "Accel+K", "Ctrl is Accel on Windows");
assert.equal(SilverKeys.normalize("cmd+f5"), "Accel+F5", "F keys");
assert.equal(SilverKeys.normalize("accel++"), "Accel++", "the plus key");
assert.equal(SilverKeys.normalize("accel+"), null, "no key");
assert.equal(SilverKeys.normalize("accel+accel+k"), null, "repeated modifier");

assert.equal(SilverKeys.set("test.run", "Shift+K").ok, false, "a letter needs Accel, Ctrl or Alt");
assert.equal(SilverKeys.set("test.run", "Alt+K").ok, true, "Alt is a modifier");
SilverKeys.reset("test.run");
const system = mac ? "Accel+Q" : "Alt+F4";
const refused = SilverKeys.set("window.new", system);
assert.equal(refused.ok, false, "the system keeps this shortcut");
assert.equal(refused.reason, "reserved", "refused as reserved");
assert.equal(keysOf("window.new"), "Accel+N", "nothing changed");

const clash = SilverKeys.set("test.run", "Accel+W");
assert.equal(clash.conflict, "tab.close", "clash names the other command");
assert.equal(keysOf("test.run"), "Accel+Alt+Y", "nothing changed on a clash");

Services.prefs.setStringPref("silver.keys", "{broken");
assert.equal(keysOf("page.print"), "Accel+P", "a broken pref counts as empty");
Services.prefs.clearUserPref("silver.keys");

press("y", "KeyY", { ...accel, altKey: true });
assert.equal(ran.length, 1, "the shortcut runs its command");
assert.equal(SilverKeys.set("test.run", "Accel+Alt+U").ok, true, "change saved");
press("y", "KeyY", { ...accel, altKey: true });
assert.equal(ran.length, 1, "the old shortcut no longer runs at once");
press("u", "KeyU", { ...accel, altKey: true });
assert.equal(ran.length, 2, "the new shortcut runs at once");

const t1 = await openTab(BASE + "/form.html?k1");
const t2 = await openTab(BASE + "/form.html?k2");
gBrowser.selectedTab = t2;
press("1", "Digit1", accel);
assert.ok(gBrowser.selectedTab === sidebarTabs(window)[0], "tab.1 is the first tab in sidebar order");
press("9", "Digit9", accel);
assert.ok(gBrowser.selectedTab === sidebarTabs(window).at(-1), "tab.last is the last tab in sidebar order");

const dKeys = [...document.querySelectorAll("#mainKeyset key")].filter(k =>
  (k.getAttribute("key") ?? "").toLowerCase() === "d" && /accel|meta|control/.test(k.getAttribute("modifiers") ?? ""));
assert.equal(dKeys.length, 0, "no Firefox key fires for Accel+D");

SilverKeys.run(window, "settings.keys");
const panel = document.getElementById("silver-keys");
assert.ok(panel && !panel.hidden, "the settings panel opens");
panel.querySelector('[data-id="page.print"] .silver-keys-shortcut').click();
press("Y", "KeyY", { ...accel, shiftKey: true });
assert.equal(keysOf("page.print"), "Accel+Shift+Y", "the recorder saves a shortcut");
panel.querySelector('[data-id="test.run"] .silver-keys-shortcut').click();
press("w", "KeyW", accel);
assert.ok(panel.querySelector('[role="status"]').textContent.includes("Close tab"), "the clash names the other command");
press("Escape", "Escape");
assert.equal(keysOf("test.run"), "Accel+Alt+U", "Esc cancels recording");
panel.querySelector('[data-id="page.print"] .silver-keys-shortcut').click();
press("Backspace", "Backspace");
assert.equal(keysOf("page.print"), "", "Backspace removes the shortcut");
SilverKeys.reset("page.print");
assert.equal(keysOf("page.print"), "Accel+P", "reset puts the default back");
press("Escape", "Escape");
assert.ok(panel.hidden, "Esc closes the panel");

// ---restart---
const { SilverKeys: Keys2 } = imp("core/SilverKeys.sys.mjs");
const { Platform } = imp("platform/Platform.sys.mjs");
const ran = [];
const keysOf = id => Keys2.list().find(c => c.id === id).keys;
const press = (key, code, mods = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
const accel = Platform.isMac ? { metaKey: true } : { ctrlKey: true };
Keys2.register({ id: "test.run", label: "Test command", default: "Accel+Alt+Y", run: () => ran.push("test.run") });
assert.equal(keysOf("test.run"), "Accel+Alt+U", "the change survives a restart");
press("y", "KeyY", { ...accel, altKey: true });
assert.equal(ran.length, 0, "the old shortcut does not run after a restart");
press("u", "KeyU", { ...accel, altKey: true });
assert.equal(ran.length, 1, "the new shortcut runs after a restart");
Keys2.reset("test.run");
assert.equal(keysOf("test.run"), "Accel+Alt+Y", "reset after restart");
