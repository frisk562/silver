/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 9. Swiping on the sidebar changes profile. */
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { SilverSidebar } from "resource://silver/ui/sidebar/SilverSidebar.sys.mjs";
import { addSheet, el } from "resource://silver/ui/SilverUI.sys.mjs";

/**
 * true: fingers moving left bring in the next profile from the right, like a page of content.
 * To be checked by hand on a trackpad; if the page moves the wrong way, change only this.
 */
const FINGERS_LEFT_IS_NEXT = true;
// The engine (widget/SwipeTracker.cpp) always pairs DIRECTION_RIGHT with negative delta, and both with
// fingers moving left. Keep the pair together, or the page follows one way and the profile switches the other.
const NEXT_DELTA_SIGN = FINGERS_LEFT_IS_NEXT ? -1 : 1;
const NEXT_DIRECTION = FINGERS_LEFT_IS_NEXT ? "DIRECTION_RIGHT" : "DIRECTION_LEFT";
const PREVIOUS_DIRECTION = FINGERS_LEFT_IS_NEXT ? "DIRECTION_LEFT" : "DIRECTION_RIGHT";
/** Sign of a Shift+wheel delta that means "next". */
const WHEEL_NEXT_SIGN = 1;
/** Shift+wheel events closer together than this are one flick: one step. */
const WHEEL_COOLDOWN_MS = 350;
const ANIMATION_MS = 180;
/** How far a page moves when there is no profile in that direction. */
const RUBBER = 0.25;
const PREVIEW_CLASS = "silver-swipe-preview";

const states = new WeakMap();

function stateOf(win) {
  let st = states.get(win);
  if (!st) {
    st = {
      toward: 0, // -1..1, positive when the fingers move toward "next"
      side: 0, // side of the preview: 1 next, -1 previous, 0 none
      pageX: 0,
      previewX: 0,
      preview: null,
      previewId: null,
      accentSaved: null, // the accent before this swipe changed it
      frame: 0,
      pending: null,
      anim: null,
      finishNow: null,
      gesturing: false,
      success: 0, // side of a successful gesture, 0 if none
      wheelAt: -Infinity,
    };
    states.set(win, st);
  }
  return st;
}

const reduced = win => win.matchMedia("(prefers-reduced-motion: reduce)").matches;
const width = win => win.silver.ui.viewport.clientWidth;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const tx = px => `translateX(${px}px)`;

/** The profile one step away from the active one, or null at the ends. side: 1 next, -1 previous. */
function neighbourOf(win, side) {
  const active = SilverProfiles.active(win);
  const list = SilverProfiles.list();
  const i = list.findIndex(p => p.id === active?.id);
  const j = i + side;
  return i >= 0 && j >= 0 && j < list.length ? list[j] : null;
}

/** Side of a gesture event: 1 next, -1 previous. */
function sideOfDirection(event) {
  return event.direction === event[NEXT_DIRECTION] ? 1 : -1;
}

function parseHex(color) {
  const m = /^#([0-9a-f]{6})$/i.exec(color ?? "");
  if (!m) {
    return null;
  }
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Blends two #rrggbb colours. t = 0 is a, t = 1 is b. Other formats switch at the middle. */
function mix(a, b, t) {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) {
    return t < 0.5 ? a : b;
  }
  const hex = pa.map((c, i) => Math.round(c + (pb[i] - c) * t).toString(16).padStart(2, "0"));
  return `#${hex.join("")}`;
}

function setAccent(win, st, color) {
  const root = win.document.documentElement;
  if (st.accentSaved === null) {
    st.accentSaved = root.style.getPropertyValue("--silver-accent");
  }
  root.style.setProperty("--silver-accent", color);
}

function restoreAccent(win, st) {
  if (st.accentSaved !== null) {
    const root = win.document.documentElement;
    if (st.accentSaved) {
      root.style.setProperty("--silver-accent", st.accentSaved);
    } else {
      root.style.removeProperty("--silver-accent");
    }
    st.accentSaved = null;
  }
}

function setPos(win, st, pageX, previewX) {
  st.pageX = pageX;
  st.previewX = previewX;
  win.silver.ui.page.style.transform = tx(pageX);
  if (st.preview) {
    st.preview.style.transform = tx(previewX);
  }
}

function removePreview(st) {
  st.preview?.remove();
  st.preview = null;
  st.previewId = null;
}

function ensurePreview(win, st, profile) {
  if (st.preview && st.previewId === profile.id) {
    return;
  }
  removePreview(st);
  const doc = win.document;
  const node = el(doc, "div", { class: PREVIEW_CLASS, "aria-hidden": "true" });
  win.silver.ui.viewport.append(node);
  st.preview = node;
  st.previewId = profile.id;
  if (typeof SilverSidebar.renderPage === "function") {
    SilverSidebar.renderPage(win, profile.id, node);
  }
}

/** Puts the page and, when there is a profile that way, its neighbour beside it. */
function layout(win, st, toward, side) {
  const W = width(win);
  const neighbour = side ? neighbourOf(win, side) : null;
  if (neighbour) {
    ensurePreview(win, st, neighbour);
    setPos(win, st, -toward * W, (side - toward) * W);
    const active = SilverProfiles.active(win);
    setAccent(win, st, mix(active?.color, neighbour.color, Math.abs(toward)));
  } else {
    removePreview(st);
    setPos(win, st, -toward * W * RUBBER, 0);
    restoreAccent(win, st);
  }
}

/** Removes the preview and puts everything back where it was before the swipe. */
function resetVisual(win, st) {
  removePreview(st);
  st.toward = 0;
  st.side = 0;
  st.pageX = 0;
  st.previewX = 0;
  win.silver.ui.page.style.transform = "";
}

/**
 * Animates the page and the preview to the given positions, then calls onDone.
 * The positions are applied before onDone, so nothing paints in between.
 */
function glide(win, st, pageTo, previewTo, onDone) {
  const { page } = win.silver.ui;
  const preview = st.preview;
  // The engine already moves the last part after the fingers lift, so often nothing is left to animate.
  if (reduced(win) || Math.abs(pageTo - st.pageX) < 2) {
    setPos(win, st, pageTo, previewTo);
    onDone();
    return;
  }
  const opts = { duration: ANIMATION_MS, easing: "ease-out" };
  const anims = [page.animate([{ transform: tx(st.pageX) }, { transform: tx(pageTo) }], opts)];
  if (preview) {
    anims.push(preview.animate([{ transform: tx(st.previewX) }, { transform: tx(previewTo) }], opts));
  }
  let ended = false;
  const end = () => {
    if (ended) {
      return;
    }
    ended = true;
    setPos(win, st, pageTo, previewTo);
    for (const a of anims) {
      a.cancel();
    }
    st.anim = null;
    st.finishNow = null;
    onDone();
  };
  anims[0].onfinish = end;
  st.anim = anims[0];
  st.finishNow = end;
}

/** Ends an animation that is still running, at once. */
function finishNow(st) {
  st.finishNow?.();
}

/** Moves to the neighbour on one side: one profile, always. */
function commit(win, st, side) {
  const neighbour = neighbourOf(win, side);
  if (!neighbour) {
    cancel(win, st);
    return;
  }
  if (reduced(win)) {
    resetVisual(win, st);
    SilverProfiles.switchTo(win, neighbour.id);
    return;
  }
  layout(win, st, st.toward, side);
  st.side = side;
  const from = SilverProfiles.active(win)?.id;
  glide(win, st, -side * width(win), 0, () => {
    try {
      if (SilverProfiles.active(win)?.id !== from || !SilverProfiles.get(neighbour.id)) {
        return; // something else switched or removed a profile meanwhile
      }
      // The switch sets the accent for real. Keep the new colour, do not restore the old one.
      setAccent(win, st, neighbour.color);
      st.accentSaved = null;
      SilverProfiles.switchTo(win, neighbour.id);
    } finally {
      st.accentSaved = null;
      resetVisual(win, st);
    }
  });
}

/** Animates back to where the swipe started. */
function cancel(win, st) {
  const side = st.side;
  const W = width(win);
  const previewTo = st.preview && side ? side * W : 0;
  glide(win, st, 0, previewTo, () => {
    resetVisual(win, st);
    restoreAccent(win, st);
  });
}

/** Applies a progress value, at most once per animation frame. */
function update(win, st, toward) {
  st.toward = clamp(toward, -1, 1);
  const t = st.toward;
  const side = t > 0 ? 1 : t < 0 ? -1 : 0;
  if (!side && !st.preview) {
    setPos(win, st, 0, 0);
    return;
  }
  layout(win, st, t, side);
  st.side = side;
}

function schedule(win, st, toward) {
  st.pending = toward;
  if (!st.frame) {
    st.frame = win.requestAnimationFrame(() => {
      st.frame = 0;
      if (st.pending !== null && !st.anim) {
        const value = st.pending;
        st.pending = null;
        update(win, st, value);
      }
    });
  }
}

/** Applies a pending frame now, so the last position counts before the gesture ends. */
function flushPending(win, st) {
  if (st.frame) {
    win.cancelAnimationFrame(st.frame);
    st.frame = 0;
  }
  if (st.pending !== null) {
    const value = st.pending;
    st.pending = null;
    update(win, st, value);
  }
}

/** One step from a keyboard command or a Shift+wheel flick. Returns false at the ends. */
function step(win, side) {
  const st = stateOf(win);
  finishNow(st);
  if (st.gesturing || !neighbourOf(win, side)) {
    return false;
  }
  st.toward = 0;
  commit(win, st, side);
  return true;
}

function onMayStart(win, event) {
  event.preventDefault();
  event.stopPropagation();
  finishNow(stateOf(win));
  let allowed = 0;
  if (neighbourOf(win, 1)) {
    allowed |= event[NEXT_DIRECTION];
  }
  if (neighbourOf(win, -1)) {
    allowed |= event[PREVIOUS_DIRECTION];
  }
  event.allowedDirections = allowed;
}

function onStart(win, event) {
  event.preventDefault();
  event.stopPropagation();
  const st = stateOf(win);
  finishNow(st);
  st.gesturing = true;
  st.success = 0;
  st.toward = 0;
}

function onUpdate(win, event) {
  event.preventDefault();
  event.stopPropagation();
  const st = stateOf(win);
  st.gesturing = true;
  if (st.anim) {
    return;
  }
  schedule(win, st, NEXT_DELTA_SIGN * event.delta);
}

function onGesture(win, event) {
  event.preventDefault();
  event.stopPropagation();
  const st = stateOf(win);
  const side = sideOfDirection(event);
  st.success = neighbourOf(win, side) ? side : 0;
}

function onEnd(win, event) {
  event.preventDefault();
  event.stopPropagation();
  const st = stateOf(win);
  flushPending(win, st);
  st.gesturing = false;
  const success = st.success;
  st.success = 0;
  if (st.anim) {
    return;
  }
  if (success) {
    commit(win, st, success);
  } else {
    cancel(win, st);
  }
}

function onWheel(win, event) {
  if (!event.shiftKey) {
    return;
  }
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (!delta) {
    return;
  }
  event.preventDefault();
  const st = stateOf(win);
  const now = win.performance.now();
  const idle = now - st.wheelAt > WHEEL_COOLDOWN_MS;
  // Every event extends the cooldown, so one continuous flick counts once.
  st.wheelAt = now;
  if (idle) {
    step(win, delta * WHEEL_NEXT_SIGN > 0 ? 1 : -1);
  }
}

export const SilverSwipe = {
  init(win) {
    // Private windows have no profile and do nothing.
    if (!SilverProfiles.active(win)) {
      return;
    }
    const sidebar = win.silver.ui.sidebar;
    addSheet(win, "ui/swipe/swipe.css");

    const handlers = {
      MozSwipeGestureMayStart: e => onMayStart(win, e),
      MozSwipeGestureStart: e => onStart(win, e),
      MozSwipeGestureUpdate: e => onUpdate(win, e),
      MozSwipeGesture: e => onGesture(win, e),
      MozSwipeGestureEnd: e => onEnd(win, e),
      wheel: e => onWheel(win, e),
    };
    for (const [type, fn] of Object.entries(handlers)) {
      sidebar.addEventListener(type, fn, { passive: false });
    }
    win.addEventListener(
      "unload",
      () => {
        for (const [type, fn] of Object.entries(handlers)) {
          sidebar.removeEventListener(type, fn);
        }
        const st = states.get(win);
        if (st?.frame) {
          win.cancelAnimationFrame(st.frame);
        }
      },
      { once: true }
    );

    SilverKeys.register({
      id: "profile.next",
      label: "Next profile",
      default: "Accel+Alt+Right",
      run: w => step(w, 1),
    });
    SilverKeys.register({
      id: "profile.previous",
      label: "Previous profile",
      default: "Accel+Alt+Left",
      run: w => step(w, -1),
    });
  },
};
