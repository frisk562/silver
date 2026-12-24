/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 10. Command palette in win.silver.ui.overlay. */
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverSearch } from "resource://silver/core/SilverSearch.sys.mjs";
import { Platform } from "resource://silver/platform/Platform.sys.mjs";
import { el, addSheet } from "resource://silver/ui/SilverUI.sys.mjs";

const KIND_LABELS = {
  tab: "Tab",
  bookmark: "Bookmark",
  history: "History",
  google: "Search",
  url: "Address",
  command: "Command",
};
const controllers = new WeakMap();

function openPalette(win, mode) {
  controllers.get(win)?.open(mode);
}

SilverKeys.register({
  id: "palette.open",
  label: "New tab",
  default: "Accel+T",
  run: win => openPalette(win, "new"),
});

SilverKeys.register({
  id: "palette.location",
  label: "Open address",
  default: "Accel+L",
  run: win => openPalette(win, "location"),
});

function createPalette(win) {
  const doc = win.document;
  const overlay = win.silver.ui.overlay;
  let open = false;
  let mode = "new";
  let seq = 0;
  let results = [];
  let index = 0;
  let pointer = null;
  let latest = Promise.resolve(); // settles when the results match what was typed

  const isAccel = e => (Platform.isMac ? e.metaKey : e.ctrlKey);

  const input = el(doc, "input", {
    type: "text",
    role: "combobox",
    "aria-label": "Search tabs, history and bookmarks, or enter an address",
    placeholder: "Search or enter address",
    "aria-autocomplete": "list",
    "aria-expanded": "false",
    "aria-controls": "silver-palette-list",
    autocomplete: "off",
    spellcheck: "false",
    oninput: () => update(),
    onkeydown: e => onKey(e),
  });
  const list = el(doc, "ul", {
    id: "silver-palette-list",
    role: "listbox",
    "aria-label": "Results",
    // Keeps focus in the input when an option is clicked.
    onmousedown: e => e.preventDefault(),
    onmousemove: e => onPointerMove(e),
  });
  const panel = el(doc, "div", { class: "silver-palette" }, input, list);
  const backdrop = el(doc, "div", {
    class: "silver-palette-backdrop",
    hidden: true,
    onmousedown: e => {
      if (e.target === backdrop) {
        close();
      }
    },
  }, panel);
  overlay.append(backdrop);

  function currentAddress() {
    const spec = win.gBrowser?.selectedBrowser?.currentURI?.spec ?? "";
    return spec === "about:blank" ? "" : spec;
  }

  function focusPage() {
    input.blur();
    win.gBrowser?.selectedBrowser?.focus();
  }

  function setOpen(value) {
    open = value;
    backdrop.hidden = !value;
    input.setAttribute("aria-expanded", String(value && results.length > 0));
  }

  function close() {
    if (!open) {
      return;
    }
    setOpen(false);
    results = [];
    seq++;
    list.replaceChildren();
    focusPage();
  }

  function syncActive() {
    const options = [...list.children];
    options.forEach((option, i) => {
      option.setAttribute("aria-selected", String(i === index));
      option.classList.toggle("selected", i === index);
    });
    if (options.length) {
      input.setAttribute("aria-activedescendant", options[index].id);
      options[index].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
    input.setAttribute("aria-expanded", String(options.length > 0));
  }

  function render() {
    const options = results.map((entry, i) => {
      const parts = [el(doc, "span", { class: "silver-palette-title", text: entry.title || entry.url })];
      parts.push(el(doc, "span", { class: "silver-palette-kind", text: KIND_LABELS[entry.kind] ?? "" }));
      if (entry.url && entry.kind !== "command") {
        parts.push(el(doc, "span", { class: "silver-palette-url", text: entry.url }));
      }
      return el(doc, "li", {
        id: `silver-palette-option-${i}`,
        role: "option",
        "data-index": String(i),
        "aria-selected": String(i === index),
        class: i === index ? "selected" : false,
        onclick: () => choose(i, false),
      }, ...parts);
    });
    list.replaceChildren(...options);
    syncActive();
  }

  async function refresh() {
    const mine = ++seq;
    const text = input.value;
    let found = [];
    try {
      found = await SilverSearch.query(win, text);
    } catch {
      found = [];
    }
    // A late answer to an older query must not replace a newer one.
    if (mine !== seq || !open) {
      return;
    }
    results = found;
    index = 0;
    render();
  }

  function update() {
    latest = refresh();
  }

  /** Enter may come before the results do. Acting on the older list would open the wrong thing. */
  async function chooseWhenReady(forceNew) {
    let waited;
    do {
      waited = latest;
      await waited;
    } while (waited !== latest);
    if (open) {
      choose(index, forceNew);
    }
  }

  function move(step) {
    if (!results.length) {
      return;
    }
    index = (index + step + results.length) % results.length;
    syncActive();
  }

  function onPointerMove(e) {
    // Only a real move selects; a list that re-renders under a still mouse does not.
    const still = !pointer || (pointer.x === e.screenX && pointer.y === e.screenY);
    pointer = { x: e.screenX, y: e.screenY };
    if (still) {
      return;
    }
    const option = e.target.closest?.("[role=option]");
    if (option && Number(option.dataset.index) !== index) {
      index = Number(option.dataset.index);
      syncActive();
    }
  }

  function onKey(e) {
    if (e.isComposing) {
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        move(1);
        break;
      case "ArrowUp":
        move(-1);
        break;
      case "Tab":
        if (e.ctrlKey || e.metaKey || e.altKey) {
          return;
        }
        move(e.shiftKey ? -1 : 1);
        break;
      case "Enter":
        chooseWhenReady(isAccel(e));
        break;
      case "Escape":
        close();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  function choose(i, forceNew) {
    const entry = results[i];
    if (!entry) {
      return;
    }
    const gBrowser = win.gBrowser;
    if (entry.kind === "command") {
      setOpen(false);
      results = [];
      list.replaceChildren();
      SilverKeys.run(win, entry.id);
      return;
    }
    if (entry.kind === "tab" && !forceNew) {
      gBrowser.selectedTab = entry.tab;
      close();
      return;
    }
    const profile = SilverProfiles.active(win);
    // Only a typed address can be an about: page, and those refuse to load for anyone but the browser itself.
    const principal =
      entry.kind === "url" && entry.url.startsWith("about:")
        ? Services.scriptSecurityManager.getSystemPrincipal()
        : Services.scriptSecurityManager.createNullPrincipal({ userContextId: profile?.containerId ?? 0 });
    const newTab = forceNew || mode === "new";
    setOpen(false);
    results = [];
    list.replaceChildren();
    seq++;
    if (newTab) {
      gBrowser.selectedTab = gBrowser.addTab(entry.url, { triggeringPrincipal: principal });
    } else {
      gBrowser.selectedBrowser.loadURI(Services.io.newURI(entry.url), { triggeringPrincipal: principal });
    }
    focusPage();
  }

  function openWith(newMode) {
    mode = newMode;
    setOpen(true);
    input.value = mode === "location" ? currentAddress() : "";
    input.focus();
    if (mode === "location") {
      input.select();
    }
    pointer = null;
    update();
  }

  const profileObserver = {
    observe(subject) {
      if (subject === win && open) {
        close();
      }
    },
  };
  Services.obs.addObserver(profileObserver, "silver-profile-changed");
  win.addEventListener("unload", () => {
    Services.obs.removeObserver(profileObserver, "silver-profile-changed");
  }, { once: true });

  return {
    open: openWith,
    get profileId() {
      return SilverProfiles.active(win)?.id ?? null;
    },
  };
}

export const SilverPalette = {
  init(win) {
    addSheet(win, "ui/palette/palette.css");
    controllers.set(win, createPalette(win));
  },
};
