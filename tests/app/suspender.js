// prefs: {"media.autoplay.default": 0, "media.autoplay.blocking_policy": 0, "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true, "media.navigator.permission.fake": true}
// built-only
const { SilverSuspender } = imp("core/SilverSuspender.sys.mjs");
const home = gBrowser.selectedTab;
const pending = t => t.hasAttribute("pending") || !t.linkedPanel;
const LATER = 30 * 60 * 1000;
// Opens a tab, then selects the home tab so the new one is in the background.
const background = async (url, uci = 0) => {
  const t = await openTab(url, uci);
  gBrowser.selectedTab = home;
  await sleep(300);
  return t;
};
const reasonOf = async t => (await SilverSuspender.canSuspend(t)).reason;
// Sends trusted key presses to the focused page through the text input processor.
const typeInto = async (tab, text) => {
  gBrowser.selectedTab = tab;
  tab.linkedBrowser.focus();
  await sleep(500);
  const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
  tip.beginInputTransactionForTests(window);
  for (const key of text) {
    const init = { key, bubbles: true, cancelable: true };
    tip.keydown(new window.KeyboardEvent("keydown", init), 0);
    tip.keyup(new window.KeyboardEvent("keyup", init), 0);
  }
  await sleep(300);
  gBrowser.selectedTab = home;
  await sleep(300);
};

// 1. An old idle background tab is unloaded by check() and loads again when selected.
const idle = await background(BASE + "/suspend-idle.html?idle");
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(pending(idle), "idle background tab was unloaded");
gBrowser.selectedTab = idle;
await waitFor(() => !idle.hasAttribute("pending") && idle.linkedPanel, "idle tab loads when selected");
await waitFor(() => idle.linkedBrowser.currentURI.spec.includes("suspend-idle"), "idle tab shows its page");
gBrowser.selectedTab = home;

// 2. Selected tab is never unloaded.
const sel = await openTab(BASE + "/suspend-idle.html?selected");
gBrowser.selectedTab = sel;
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(!pending(sel), "selected tab was kept");
assert.equal(await reasonOf(sel), "selected", "selected reason");
gBrowser.selectedTab = home;

// 3. Playing audio.
const outputs = window.windowUtils.audioDevices(Ci.nsIDOMWindowUtils.AUDIO_OUTPUT);
const hasSound = Array.from({ length: outputs.length }, (_, i) => outputs.queryElementAt(i, Ci.nsIAudioDeviceInfo))
  .some(d => d.state === Ci.nsIAudioDeviceInfo.STATE_ENABLED);
if (hasSound) {
  const audio = await background(BASE + "/suspend-audio.html");
  await waitFor(() => audio.soundPlaying, "audio tab plays sound");
  await SilverSuspender.check(window, Date.now() + LATER);
  assert.ok(!pending(audio), "playing tab was kept");
  assert.equal(await reasonOf(audio), "audio", "audio reason");
} else {
  note("no sound device here, so the audio exception was NOT tested");
}

// 4. Keep awake attribute.
const awake = await background(BASE + "/suspend-idle.html?awake");
awake.setAttribute("silver-keep-awake", "");
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(!pending(awake), "keep-awake tab was kept");
assert.equal(await reasonOf(awake), "keep-awake", "keep-awake reason");

// 5. Unsaved form input: typed into the page, then the tab is idle in the background.
const form = await openTab(BASE + "/suspend-form.html");
await typeInto(form, "unsaved");
assert.equal(await reasonOf(form), "form", "typed input makes the tab dirty");
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(!pending(form), "tab with unsaved input was kept");
// Control: an untouched form page is clean and gets unloaded.
const clean = await background(BASE + "/suspend-form.html?clean");
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(pending(clean), "untouched form page was unloaded");

// 6. Call: getUserMedia keeps camera and microphone in use.
const call = await openTab(BASE + "/suspend-call.html");
gBrowser.selectedTab = call; // Firefox holds camera requests from background tabs
await sleep(1500);
gBrowser.selectedTab = home;
await waitFor(async () => (await reasonOf(call)) === "call", "tab reports a call");
await SilverSuspender.check(window, Date.now() + LATER);
assert.ok(!pending(call), "tab in a call was kept");

// 7. onProfileInactive unloads one container and leaves the others alone.
const inA = await background(BASE + "/suspend-idle.html?a", 7);
const inB = await background(BASE + "/suspend-idle.html?b", 8);
await SilverSuspender.onProfileInactive(window, 7);
assert.ok(pending(inA), "tab of the inactive container was unloaded");
assert.ok(!pending(inB), "tab of another container was left alone");
