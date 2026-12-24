// The profile bar: buttons, editor, validation, switching, accent, Google sign-in, removal, private windows.
// Google is never contacted: gBrowser.addTab is replaced by a recorder for that check.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const { SilverProfileBar } = imp("ui/profiles/SilverProfileBar.sys.mjs");
const ui = window.silver.ui;
const GOOGLE = "https://accounts.google.com/ServiceLogin?continue=https://www.google.com/";
const buttons = () => [...ui.bottom.querySelectorAll("button[data-profile]")];
const buttonFor = id => buttons().find(b => b.dataset.profile === id);
const activeId = () => SilverProfiles.active(window)?.id;
const dialog = () => ui.overlay.querySelector(".silver-dialog");
const swatches = () => dialog().querySelectorAll(".silver-swatch");
const key = (node, k) => node.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true }));

// 1. One button per profile, and the active one is marked.
assert.equal(buttons().length, SilverProfiles.list().length, "one button per profile");
assert.equal(buttons().filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.dataset.profile),
  [activeId()], "active profile is marked");

// 2. Create a profile: the name is trimmed, then Google sign-in is offered.
SilverProfileBar.openEditor(window, null);
let d = dialog();
assert.ok(d, "editor opens");
d.querySelector(".silver-name").value = "  Work  ";
swatches()[2].click();
const shown = [...swatches()].map(s => getComputedStyle(s).backgroundColor);
assert.equal(new Set(shown).size, shown.length, "every swatch shows its own colour");
const workColor = swatches()[2].dataset.color;
d.querySelector(".silver-icon-choice").click();
d.querySelector(".silver-save").click();
const work = SilverProfiles.list().find(p => p.name === "Work");
assert.ok(work, "created with a trimmed name");
assert.equal(work.color, workColor, "colour is saved");
assert.ok(ui.overlay.querySelector(".silver-signin"), "Google sign-in is offered after creating");
ui.overlay.querySelector(".silver-notnow").click();
assert.equal(ui.overlay.querySelectorAll(".silver-scrim").length, 0, "Not now closes the offer");
assert.ok(buttonFor(work.id), "the bar shows the new profile");
assert.equal(activeId(), work.id, "a new profile is switched to");

// 3. Validation: errors are shown and nothing is saved. Esc cancels, Enter saves.
let count = SilverProfiles.list().length;
SilverProfileBar.openEditor(window, null);
d = dialog();
d.querySelector(".silver-name").value = "   ";
d.querySelector(".silver-save").click();
assert.ok(d.querySelector(".silver-error").textContent.includes("1 to 40"), "empty name refused");
assert.equal(d.querySelector(".silver-name").getAttribute("aria-invalid"), "true", "the bad field is marked");
d.querySelector(".silver-name").value = "x".repeat(41);
d.querySelector(".silver-save").click();
assert.ok(d.querySelector(".silver-error").textContent.includes("1 to 40"), "41 characters refused");
d.querySelector(".silver-name").value = "Fine";
d.querySelector(".silver-icon-text").value = "ab";
d.querySelector(".silver-save").click();
assert.ok(d.querySelector(".silver-error").textContent.includes("emoji"), "two letters are not an icon");
assert.equal(SilverProfiles.list().length, count, "nothing saved on error");
key(d, "Escape");
assert.equal(ui.overlay.querySelectorAll(".silver-scrim").length, 0, "Esc cancels");
assert.equal(SilverProfiles.list().length, count, "cancel saves nothing");

assert.equal(SilverProfileBar.validate({ name: "a", icon: "\u{1F642}", color: "#4A90E2" }).value.color,
  "#4a90e2", "colour is stored as lowercase #rrggbb");
for (const color of ["red", "#4a90e", "#gggggg", "#4a90e2ff"]) {
  assert.equal(SilverProfileBar.validate({ name: "a", icon: "\u{1F642}", color }).ok, false, "bad colour " + color);
}

SilverProfileBar.openEditor(window, null);
d = dialog();
d.querySelector(".silver-name").value = "Enter";
key(d.querySelector(".silver-name"), "Enter");
assert.ok(SilverProfiles.list().find(p => p.name === "Enter"), "Enter saves");
ui.overlay.querySelector(".silver-notnow").click();

// 4. Edit an existing profile. Editing does not offer sign-in again.
SilverProfileBar.openEditor(window, work.id);
d = dialog();
assert.equal(d.querySelector(".silver-name").value, "Work", "editor is filled in");
d.querySelector(".silver-name").value = "Office";
d.querySelector(".silver-save").click();
assert.equal(SilverProfiles.get(work.id).name, "Office", "edit renames");
assert.equal(ui.overlay.querySelectorAll(".silver-dialog").length, 0, "no sign-in offer after edit");

// 5. Right-click menu has Edit, Google account and Remove.
buttonFor(work.id).dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const menu = document.getElementById("mainPopupSet").querySelector("menupopup.silver-profile-menu");
assert.equal([...menu.querySelectorAll("menuitem")].map(m => m.getAttribute("label")),
  ["Edit", "Google account", "Remove"], "context menu items");
menu.hidePopup();

// 6. Click switches; the accent is the profile colour.
const other = SilverProfiles.list().find(p => p.id !== activeId());
buttonFor(other.id).click();
assert.equal(activeId(), other.id, "click switches profile");
assert.equal(buttonFor(other.id).getAttribute("aria-pressed"), "true", "new active one is marked");
assert.equal(document.documentElement.style.getPropertyValue("--silver-accent"), other.color, "accent is the colour");

// 7. Commands: profile.N switches, a missing N does nothing, profile.new opens the editor.
assert.ok(SilverProfiles.list().length < 9, "fewer than nine profiles, so profile.9 is missing");
SilverKeys.run(window, "profile.1");
assert.equal(activeId(), SilverProfiles.list()[0].id, "profile.1 switches");
const before = activeId();
SilverKeys.run(window, "profile.9");
assert.equal(activeId(), before, "missing profile is a no-op");
SilverKeys.run(window, "profile.new");
assert.ok(dialog(), "profile.new opens the editor");
key(dialog(), "Escape");

// 8. Google sign-in opens in the profile's container, after switching to it.
const realAdd = gBrowser.addTab;
const opened = [];
let signInTab = null;
gBrowser.addTab = (uri, options = {}) => {
  if (uri.startsWith("https://accounts.google.com/")) {
    opened.push({ uri, userContextId: options.userContextId });
    return (signInTab = realAdd.call(gBrowser, "about:blank", options));
  }
  return realAdd.call(gBrowser, uri, options);
};
try {
  SilverProfileBar.signIn(window, work.id);
} finally {
  gBrowser.addTab = realAdd;
}
assert.equal(opened, [{ uri: GOOGLE, userContextId: SilverProfiles.get(work.id).containerId }],
  "sign-in opens in the profile's container");
assert.equal(activeId(), work.id, "the profile is switched to first");
assert.ok(signInTab.selected, "the sign-in tab is in front");

// 9. Remove asks first, keeps the profile when declined, and refuses the last one.
const asked = [];
const realConfirm = SilverProfileBar.confirmRemove;
let answer = false;
SilverProfileBar.confirmRemove = async (win, p) => { asked.push(p.name); return answer; };
try {
  await SilverProfileBar.remove(window, work.id);
  assert.equal(asked, ["Office"], "asks before removing");
  assert.ok(SilverProfiles.get(work.id), "declining keeps the profile");
  answer = true;
  await SilverProfileBar.remove(window, work.id);
  assert.equal(SilverProfiles.get(work.id), null, "confirmed removal deletes the profile");
  assert.ok(!buttonFor(work.id), "the bar drops it");
  while (SilverProfiles.list().length > 1) {
    await SilverProfileBar.remove(window, SilverProfiles.list().at(-1).id);
  }
  const lone = SilverProfiles.list()[0];
  const askedBefore = asked.length;
  await assert.throws(() => SilverProfileBar.remove(window, lone.id), "the last profile cannot be removed");
  assert.equal(asked.length, askedBefore, "no question for the last profile");
  assert.ok(SilverProfiles.get(lone.id), "the last profile is kept");
} finally {
  SilverProfileBar.confirmRemove = realConfirm;
}

// 10. A private window shows a label and no profile buttons.
const priv = window.OpenBrowserWindow({ private: true });
try {
  await waitFor(() => priv.silver?.ui?.bottom?.querySelector(".silver-private"), "private window label", 20000);
  assert.equal(priv.silver.ui.bottom.querySelectorAll("button[data-profile]").length, 0, "no profile buttons");
  assert.equal(priv.silver.ui.bottom.querySelector(".silver-private").textContent, "Private", "label says Private");
  assert.equal(priv.document.documentElement.style.getPropertyValue("--silver-accent"), "", "no accent in private");
} finally {
  priv.close();
}
