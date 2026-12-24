/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Owned by the lead. The empty shell every interface module fills. Sets win.silver.ui:
 *   sidebar  the whole <aside>
 *   top      row above the tabs
 *   viewport clips the page while swiping; SilverSwipe owns its gestures
 *   page     the active profile's page; SilverSwipe moves it, SilverSidebar fills it
 *   bottom   row below the tabs; SilverProfileBar fills it
 *   overlay  layer above everything, for the palette and panels. Clicks pass through where it is empty.
 */
const HTML = "http://www.w3.org/1999/xhtml";

/** Creates an HTML element in a browser window. Text always goes through textContent, never markup. */
export function el(doc, tag, props = {}, ...children) {
  const node = doc.createElementNS(HTML, tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key.startsWith("on")) {
      node.addEventListener(key.slice(2), value);
    } else if (key === "text") {
      node.textContent = value;
    } else {
      node.setAttribute(key, value === true ? "" : value);
    }
  }
  node.append(...children);
  return node;
}

/** Adds one of our style sheets to a window. path is relative to silver/. */
export function addSheet(win, path) {
  win.windowUtils.loadSheetUsingURIString("resource://silver/" + path, win.windowUtils.AUTHOR_SHEET);
}

export const SilverUI = {
  init(win) {
    const doc = win.document;
    addSheet(win, "ui/silver.css");
    const top = el(doc, "div", { id: "silver-top" });
    const page = el(doc, "div", { id: "silver-page" });
    const viewport = el(doc, "div", { id: "silver-viewport" }, page);
    const bottom = el(doc, "div", { id: "silver-bottom" });
    const sidebar = el(doc, "aside", { id: "silver-sidebar", "aria-label": "Tabs" }, top, viewport, bottom);
    const overlay = el(doc, "div", { id: "silver-overlay" });
    // Popup windows made by pages have no room for a sidebar.
    sidebar.hidden = !win.toolbar.visible;
    doc.getElementById("browser").prepend(sidebar);
    doc.body.append(overlay);
    win.silver.ui = { sidebar, top, viewport, page, bottom, overlay };
  },
};
