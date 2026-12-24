/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Task 9: swipe and Shift+wheel on the sidebar change profile, with synthetic events.
const { SilverProfiles } = imp("core/SilverProfiles.sys.mjs");
const { SilverKeys } = imp("core/SilverKeys.sys.mjs");
const ui = window.silver.ui;
const sb = ui.sidebar;

if (SilverProfiles.list().length < 2) {
  SilverProfiles.create({ name: "Swipe second", icon: "S", color: "#e24a4a" });
}
const list = SilverProfiles.list();
const first = list[0];
const last = list[list.length - 1];
const activeId = () => SilverProfiles.active(window).id;
const previews = () => ui.viewport.querySelectorAll(".silver-swipe-preview").length;

// Counts profile switches in this window.
const switches = [];
const onSwitch = (subject, topic, data) => {
  if (topic === "silver-profile-changed" && subject === window) {
    switches.push(data);
  }
};
Services.obs.addObserver(onSwitch, "silver-profile-changed");

// Events that reach the window; the sidebar must stop all of them.
const reached = [];
const seen = e => reached.push(e.type);
const SWIPE_TYPES = ["MozSwipeGestureMayStart", "MozSwipeGestureStart", "MozSwipeGestureUpdate", "MozSwipeGesture", "MozSwipeGestureEnd"];
for (const type of [...SWIPE_TYPES, "wheel"]) {
  window.addEventListener(type, seen);
}

// The engine pairs direction and sign like this (widget/SwipeTracker.cpp): right is negative, left is positive.
const directionOf = delta => (delta < 0 ? SimpleGestureEvent.DIRECTION_RIGHT : SimpleGestureEvent.DIRECTION_LEFT);

function gesture(type, props = {}) {
  const e = new CustomEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperties(e, {
    DIRECTION_LEFT: { value: SimpleGestureEvent.DIRECTION_LEFT },
    DIRECTION_RIGHT: { value: SimpleGestureEvent.DIRECTION_RIGHT },
  });
  Object.assign(e, props);
  return e;
}
const mayStart = (target = sb) => {
  const e = gesture("MozSwipeGestureMayStart");
  target.dispatchEvent(e);
  return e;
};
const fire = (type, props, target = sb) => {
  const e = gesture(type, props);
  target.dispatchEvent(e);
  return e;
};

// Runs one swipe. deltas are progress values; gestureDirection null means a cancelled swipe.
async function swipe(deltas, gestureDirection) {
  mayStart();
  fire("MozSwipeGestureStart", {});
  for (const delta of deltas) {
    fire("MozSwipeGestureUpdate", { delta });
    await sleep(20);
  }
  if (gestureDirection !== null) {
    fire("MozSwipeGesture", { direction: gestureDirection });
  }
  fire("MozSwipeGestureEnd", {});
}
const settled = () => previews() === 0 && ui.page.style.transform === "";

// Start at the first profile.
SilverProfiles.switchTo(window, first.id);
await waitFor(() => activeId() === first.id, "start at first profile");
await waitFor(settled, "no preview at start");
switches.length = 0;
reached.length = 0;

// MayStart: next is allowed at the first profile, previous is not.
{
  const e = mayStart();
  assert.ok(e.defaultPrevented, "MayStart is prevented");
  assert.equal(e.allowedDirections & e.DIRECTION_RIGHT, e.DIRECTION_RIGHT, "next is allowed at the first");
  assert.equal(e.allowedDirections & e.DIRECTION_LEFT, 0, "previous is not allowed at the first");
  // Pass the gesture on its own so the test state stays clean.
  fire("MozSwipeGestureEnd", {});
  await waitFor(settled, "clean after probe");
}
assert.equal(reached.length, 0, "no swipe event reaches the window");

// A full swipe switches exactly once, and the page follows the fingers.
{
  mayStart();
  fire("MozSwipeGestureStart", {});
  fire("MozSwipeGestureUpdate", { delta: -0.4 });
  await sleep(40);
  assert.ok(previews() === 1, "preview appears while moving");
  assert.ok(ui.page.style.transform.startsWith("translateX("), "page moves with the fingers");
  fire("MozSwipeGestureUpdate", { delta: -0.7 });
  await sleep(40);
  fire("MozSwipeGesture", { direction: directionOf(-1) });
  fire("MozSwipeGestureEnd", {});
  await waitFor(() => activeId() === list[1].id, "full swipe reaches the next profile");
  await waitFor(settled, "preview removed after a full swipe");
  await sleep(300);
  assert.equal(switches.length, 1, "full swipe switches exactly once");
  assert.equal(reached.length, 0, "full swipe events never reach the window");
}

// A cancelled swipe does not switch and leaves no transform or preview.
{
  await swipe([-0.3, -0.5], null);
  await waitFor(settled, "cancelled swipe animates back");
  assert.equal(activeId(), list[1].id, "cancelled swipe keeps the profile");
  assert.equal(switches.length, 1, "cancelled swipe does not switch");
}

// The page and the switch go the same way, for both directions.
{
  await swipe([0.3, 0.8], directionOf(1));
  await waitFor(() => activeId() === first.id, "positive movement goes to the previous profile");
  await waitFor(settled, "previous swipe settled");
  await swipe([-0.3, -0.8], directionOf(-1));
  await waitFor(() => activeId() === list[1].id, "negative movement goes to the next profile");
  await waitFor(settled, "next swipe settled");
}

// At the last profile, moving toward next is not allowed: rubber band only.
SilverProfiles.switchTo(window, last.id);
await waitFor(() => activeId() === last.id, "start at last profile");
await waitFor(settled, "settled at last");
switches.length = 0;
{
  const e = mayStart();
  assert.equal(e.allowedDirections & e.DIRECTION_RIGHT, 0, "next is not allowed at the last");
  assert.equal(e.allowedDirections & e.DIRECTION_LEFT, e.DIRECTION_LEFT, "previous is allowed at the last");
  fire("MozSwipeGestureStart", {});
  fire("MozSwipeGestureUpdate", { delta: -1 });
  await sleep(40);
  assert.equal(previews(), 0, "no preview past the last profile");
  const x = parseFloat(ui.page.style.transform.match(/-?[\d.]+/)?.[0] ?? "0");
  assert.ok(Math.abs(x) < ui.viewport.clientWidth * 0.5, "only a small rubber band past the end");
  fire("MozSwipeGesture", { direction: directionOf(-1) });
  fire("MozSwipeGestureEnd", {});
  await waitFor(settled, "rubber band returns");
  assert.equal(activeId(), last.id, "no switch past the last profile");
  assert.equal(switches.length, 0, "no switch at the end");
}

// Keyboard commands use the same path and stop at the ends.
{
  SilverKeys.run(window, "profile.previous");
  await waitFor(() => activeId() === list[list.length - 2].id, "profile.previous steps back");
  await waitFor(settled, "previous settled");
  SilverKeys.run(window, "profile.next");
  await waitFor(() => activeId() === last.id, "profile.next steps forward");
  await waitFor(settled, "next settled");
  SilverKeys.run(window, "profile.next");
  await sleep(300);
  assert.equal(activeId(), last.id, "profile.next stops at the last profile");
}

// Shift+wheel switches once per flick; a plain wheel does nothing and is not prevented.
{
  SilverProfiles.switchTo(window, first.id);
  await waitFor(() => activeId() === first.id, "start at first for wheel");
  await waitFor(settled, "settled for wheel");
  await sleep(400);
  switches.length = 0;
  let prevented = false;
  for (let i = 0; i < 3; i++) {
    const w = new WheelEvent("wheel", { deltaY: 40, shiftKey: true, bubbles: true, cancelable: true });
    sb.dispatchEvent(w);
    prevented ||= w.defaultPrevented;
    await sleep(30);
  }
  await waitFor(() => activeId() === list[1].id, "shift+wheel steps once");
  await waitFor(settled, "wheel settled");
  await sleep(400);
  assert.equal(switches.length, 1, "one flick is one step");
  assert.ok(prevented, "Shift+wheel is prevented");

  const plain = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
  sb.dispatchEvent(plain);
  await sleep(500);
  assert.equal(activeId(), list[1].id, "plain wheel does not switch");
  assert.equal(plain.defaultPrevented, false, "plain wheel is not prevented");
  assert.equal(switches.length, 1, "plain wheel causes no switch");
  SilverProfiles.switchTo(window, first.id);
  await waitFor(() => activeId() === first.id, "restore first");
}

Services.obs.removeObserver(onSwitch, "silver-profile-changed");
for (const type of [...SWIPE_TYPES, "wheel"]) {
  window.removeEventListener(type, seen);
}
