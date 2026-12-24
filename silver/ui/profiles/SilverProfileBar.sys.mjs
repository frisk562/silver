/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Task 11. Profile icons in win.silver.ui.bottom, profile editor, Google sign-in. */
import { SilverProfiles } from "resource://silver/core/SilverProfiles.sys.mjs";
import { SilverKeys } from "resource://silver/core/SilverKeys.sys.mjs";
import { addSheet, el } from "resource://silver/ui/SilverUI.sys.mjs";

const GOOGLE_URL = "https://accounts.google.com/ServiceLogin?continue=https://www.google.com/";
const HEX = /^#[0-9a-f]{6}$/;

const ICONS = [
  ["\u{1F642}", "Smiling"], ["\u{1F60E}", "Cool"], ["\u{1F913}", "Study"], ["\u{1F600}", "Happy"],
  ["\u{1F3E0}", "Home"], ["\u{1F4BC}", "Work"], ["\u{1F393}", "School"], ["\u{1F3AE}", "Games"],
  ["\u{1F3A8}", "Art"], ["\u{1F3B5}", "Music"], ["\u{1F4DA}", "Books"], ["\u{1F6D2}", "Shopping"],
  ["\u2708\uFE0F", "Travel"], ["\u{1F355}", "Food"], ["\u{1F331}", "Plants"], ["\u{1F680}", "Projects"],
  ["\u2B50", "Favourite"], ["\u2764\uFE0F", "Family"], ["\u{1F527}", "Tools"], ["\u{1F4F7}", "Photos"],
  ["\u{1F3CB}\uFE0F", "Fitness"], ["\u{1F9EA}", "Lab"], ["\u{1F30D}", "World"], ["\u{1F4A1}", "Ideas"],
];
const COLOURS = [
  "#4a90e2", "#e25a4a", "#3aa76d", "#f5a623", "#9b59b6",
  "#e84393", "#1abc9c", "#7f8c8d", "#34495e", "#d35400",
];

/** Per-window state, keyed by window. */
const states = new WeakMap();
let dialogCount = 0;

/** Checks the editor's values. @returns {{ok: true, value: object} | {ok: false, errors: object}} */
function validate({ name = "", icon = "", color = "" } = {}) {
  const errors = {};
  const trimmed = String(name).trim();
  const length = [...trimmed].length;
  if (length < 1 || length > 40) {
    errors.name = "Name must be 1 to 40 characters.";
  }
  const glyph = String(icon).trim();
  const graphemes = [...new Intl.Segmenter().segment(glyph)];
  if (graphemes.length !== 1 || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(glyph)) {
    errors.icon = "Pick one emoji for the icon.";
  }
  const hex = String(color).trim().toLowerCase();
  if (!HEX.test(hex)) {
    errors.color = "Colour must be a hex value such as #4a90e2.";
  }
  if (Object.keys(errors).length) {
    return { ok: false, errors };
  }
  return { ok: true, value: { name: trimmed, icon: glyph, color: hex } };
}

/** Keeps Tab and Shift+Tab inside the dialog. */
function trapFocus(dialog, event) {
  const items = [...dialog.querySelectorAll("input, button")].filter(n => !n.disabled);
  if (!items.length) {
    return;
  }
  const first = items[0];
  const last = items.at(-1);
  const current = dialog.ownerDocument.activeElement;
  if (event.shiftKey && (current === first || !dialog.contains(current))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (current === last || !dialog.contains(current))) {
    event.preventDefault();
    first.focus();
  }
}

/** Shows one dialog in the overlay. Esc closes it; Enter runs onEnter unless a button has focus. */
function openDialog(st, { title, body, actions, onEnter }) {
  st.dialog?.close();
  const doc = st.win.document;
  const returnTo = doc.activeElement;
  const titleId = `silver-dialog-title-${++dialogCount}`;
  const scrim = el(doc, "div", { class: "silver-scrim" });
  const dialog = el(
    doc, "div",
    { class: "silver-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId },
    el(doc, "h2", { id: titleId, text: title }),
    ...body,
    el(doc, "div", { class: "silver-dialog-actions" }, ...actions)
  );
  scrim.append(dialog);
  const handle = {
    dialog,
    close() {
      if (!scrim.isConnected) {
        return;
      }
      scrim.remove();
      if (st.dialog === handle) {
        st.dialog = null;
      }
      if (returnTo?.isConnected) {
        returnTo.focus();
      }
    },
  };
  scrim.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handle.close();
    } else if (event.key === "Enter" && onEnter && event.target.localName !== "button") {
      event.preventDefault();
      onEnter();
    } else if (event.key === "Tab") {
      trapFocus(dialog, event);
    }
  });
  st.win.silver.ui.overlay.append(scrim);
  st.dialog = handle;
  dialog.querySelector("input, button")?.focus();
  return handle;
}

/** The new or edit dialog. id is null for a new profile. */
function showEditor(st, id) {
  const { win } = st;
  if (SilverProfiles.active(win) === null) {
    return;
  }
  const profile = id ? SilverProfiles.get(id) : null;
  if (id && !profile) {
    return;
  }
  const doc = win.document;
  let icon = profile?.icon ?? ICONS[0][0];
  let color = profile?.color ?? COLOURS[0];

  const nameInput = el(doc, "input", { type: "text", class: "silver-name", autocomplete: "off", spellcheck: "false" });
  nameInput.value = profile?.name ?? "";
  const iconInput = el(doc, "input", { type: "text", class: "silver-icon-text", autocomplete: "off" });
  const colorInput = el(doc, "input", { type: "color", class: "silver-color", "aria-label": "Custom colour", title: "Custom colour" });
  const error = el(doc, "p", { class: "silver-error", role: "alert" });

  const iconButtons = ICONS.map(([glyph, label]) => el(doc, "button", {
    type: "button", class: "silver-icon-choice", "data-icon": glyph,
    "aria-label": label, title: label, text: glyph,
    onclick: () => setIcon(glyph),
  }));
  const swatches = COLOURS.map(hex => el(doc, "button", {
    type: "button", class: "silver-swatch", "data-color": hex,
    "aria-label": `Colour ${hex}`, title: `Colour ${hex}`,
    onclick: () => setColor(hex),
  }));
  swatches.forEach((s, i) => (s.style.background = COLOURS[i]));

  const sync = () => {
    for (const b of iconButtons) {
      b.setAttribute("aria-pressed", String(b.dataset.icon === icon));
    }
    for (const s of swatches) {
      s.setAttribute("aria-pressed", String(s.dataset.color === color));
    }
    if (iconInput.value !== icon) {
      iconInput.value = icon;
    }
    colorInput.value = color;
  };
  const setIcon = glyph => { icon = glyph; sync(); };
  const setColor = hex => { color = hex; sync(); };
  iconInput.value = icon;
  iconInput.addEventListener("input", () => { icon = iconInput.value; sync(); });
  colorInput.addEventListener("input", () => { color = colorInput.value; sync(); });
  sync();

  const showErrors = errors => {
    error.textContent = Object.values(errors).join(" ");
    nameInput.setAttribute("aria-invalid", String(!!errors.name));
    iconInput.setAttribute("aria-invalid", String(!!errors.icon));
    (errors.name ? nameInput : iconInput).focus();
  };
  let handle = null;
  const submit = () => {
    const res = validate({ name: nameInput.value, icon: iconInput.value, color });
    if (!res.ok) {
      showErrors(res.errors);
      return;
    }
    try {
      if (profile) {
        SilverProfiles.update(profile.id, res.value);
        handle.close();
      } else {
        const created = SilverProfiles.create(res.value);
        handle.close();
        SilverProfiles.switchTo(win, created.id);
        showSignIn(st, created);
      }
    } catch (e) {
      error.textContent = "The profile could not be saved.";
      console.error("Silver: could not save profile", e);
    }
  };

  handle = openDialog(st, {
    title: profile ? "Edit profile" : "New profile",
    body: [
      el(doc, "label", { class: "silver-field" }, el(doc, "span", { text: "Name" }), nameInput),
      el(
        doc, "div", { class: "silver-field" },
        el(doc, "span", { text: "Icon" }),
        el(doc, "div", { class: "silver-icon-grid", role: "group", "aria-label": "Icon" }, ...iconButtons),
        el(doc, "label", { class: "silver-icon-own" }, el(doc, "span", { text: "Or type one emoji" }), iconInput)
      ),
      el(
        doc, "div", { class: "silver-field" },
        el(doc, "span", { text: "Colour" }),
        el(doc, "div", { class: "silver-swatches", role: "group", "aria-label": "Colour" }, ...swatches),
        colorInput
      ),
      error,
    ],
    actions: [
      el(doc, "button", { type: "button", class: "silver-cancel", text: "Cancel", onclick: () => handle.close() }),
      el(doc, "button", { type: "button", class: "silver-save default", text: "Save", onclick: submit }),
    ],
    onEnter: submit,
  });
}

/** Offered once after a profile is created. */
function showSignIn(st, profile) {
  const doc = st.win.document;
  const handle = openDialog(st, {
    title: "Sign in to Google?",
    body: [
      el(doc, "p", {
        text: `Sign in to Google in ${profile.name}? The first account you sign in with here becomes Google's default for Gmail, Drive, Calendar and Search.`,
      }),
      el(doc, "p", { class: "silver-note", text: "Silver never reads or stores your account or password." }),
    ],
    actions: [
      el(doc, "button", { type: "button", class: "silver-notnow", text: "Not now", onclick: () => handle.close() }),
      el(doc, "button", {
        type: "button", class: "silver-signin default", text: "Sign in to Google",
        onclick: () => {
          handle.close();
          SilverProfileBar.signIn(st.win, profile.id);
        },
      }),
    ],
  });
}

/** Right-click menu on a profile button. */
function showMenu(st, anchor, id) {
  const doc = st.win.document;
  const popup = doc.createXULElement("menupopup");
  popup.setAttribute("class", "silver-profile-menu");
  const canRemove = SilverProfiles.list().length > 1;
  const items = [
    ["Edit", () => showEditor(st, id)],
    ["Google account", () => SilverProfileBar.signIn(st.win, id)],
    ["Remove", () => SilverProfileBar.remove(st.win, id)],
  ];
  for (const [label, run] of items) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("label", label);
    if (label === "Remove" && !canRemove) {
      item.setAttribute("disabled", "true");
    }
    item.addEventListener("command", () => {
      Promise.resolve().then(run).catch(e => console.error("Silver: profile action failed", e));
    });
    popup.append(item);
  }
  popup.addEventListener("popuphidden", () => popup.remove());
  doc.getElementById("mainPopupSet").append(popup);
  popup.openPopup(anchor, "after_start");
}

/** Rebuilds the bar from the saved profiles. Accent follows this window's active profile. */
function render(st) {
  const { win, bar } = st;
  const doc = win.document;
  const active = SilverProfiles.active(win);
  const hadFocus = bar.contains(doc.activeElement);
  bar.replaceChildren();

  if (!active) {
    bar.append(el(doc, "span", { class: "silver-private", text: "Private" }));
    doc.documentElement.style.removeProperty("--silver-accent");
    return;
  }
  for (const p of SilverProfiles.list()) {
    const btn = el(doc, "button", {
      type: "button",
      class: p.id === active.id ? "silver-profile active" : "silver-profile",
      "data-profile": p.id,
      "aria-pressed": String(p.id === active.id),
      "aria-label": p.name,
      title: p.name,
      text: p.icon,
      onclick: () => {
        if (p.id !== SilverProfiles.active(win)?.id) {
          SilverProfiles.switchTo(win, p.id);
        }
      },
      oncontextmenu: event => {
        event.preventDefault();
        showMenu(st, btn, p.id);
      },
    });
    btn.style.setProperty("background", p.color);
    bar.append(btn);
  }
  bar.append(el(doc, "button", {
    type: "button", class: "silver-profile-add", text: "+",
    "aria-label": "New profile", title: "New profile",
    onclick: () => showEditor(st, null),
  }));
  doc.documentElement.style.setProperty("--silver-accent", active.color);
  if (hadFocus) {
    (bar.querySelector(".active") ?? bar.lastElementChild)?.focus();
  }
}

export const SilverProfileBar = {
  init(win) {
    const ui = win.silver?.ui;
    if (!ui || states.has(win)) {
      return;
    }
    addSheet(win, "ui/profiles/profiles.css");
    const bar = el(win.document, "div", { class: "silver-profilebar", role: "toolbar", "aria-label": "Profiles" });
    ui.bottom.append(bar);
    const st = { win, bar, dialog: null, observer: null };
    states.set(win, st);

    // Render from the current state; the active profile is looked up per window.
    st.observer = { observe: () => render(st) };
    Services.obs.addObserver(st.observer, "silver-profile-changed");
    Services.obs.addObserver(st.observer, "silver-profiles-updated");
    win.addEventListener("unload", () => {
      Services.obs.removeObserver(st.observer, "silver-profile-changed");
      Services.obs.removeObserver(st.observer, "silver-profiles-updated");
      st.dialog?.close();
      states.delete(win);
    }, { once: true });
    render(st);
  },

  /** @returns {{ok: true, value: {name: string, icon: string, color: string}} | {ok: false, errors: object}} */
  validate,

  /** Opens the editor for a profile id, or a new profile when id is null. */
  openEditor(win, id) {
    const st = states.get(win);
    if (st) {
      showEditor(st, id);
    }
  },

  /** Switches this window to the profile, then opens Google sign-in in its container. */
  signIn(win, id) {
    const profile = SilverProfiles.get(id);
    if (!profile || SilverProfiles.active(win) === null) {
      return;
    }
    SilverProfiles.switchTo(win, id);
    win.gBrowser.selectedTab = win.gBrowser.addTab(GOOGLE_URL, {
      userContextId: profile.containerId,
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  },

  /** Asks before removing. Replaceable in tests. @returns {boolean} true to remove */
  confirmRemove(win, profile) {
    const prompt = Services.prompt;
    const flags =
      Ci.nsIPrompt.BUTTON_POS_0 * Ci.nsIPrompt.BUTTON_TITLE_IS_STRING +
      Ci.nsIPrompt.BUTTON_POS_1 * Ci.nsIPrompt.BUTTON_TITLE_CANCEL +
      Ci.nsIPrompt.BUTTON_POS_1_DEFAULT;
    const text =
      `Remove "${profile.name}"? Its tabs, history, bookmarks and logins will be deleted. ` +
      "This cannot be undone.";
    return prompt.confirmEx(win, "Remove profile", text, flags, "Remove", null, null, null, {}) === 0;
  },

  /** Throws for the last profile, without asking. */
  async remove(win, id) {
    const profile = SilverProfiles.get(id);
    if (!profile) {
      return false;
    }
    if (SilverProfiles.list().length <= 1) {
      throw new Error("The last profile cannot be removed.");
    }
    if (!(await SilverProfileBar.confirmRemove(win, profile))) {
      return false;
    }
    await SilverProfiles.remove(id);
    return true;
  },
};

// Commands. Registered once, at import.
for (let n = 1; n <= 9; n++) {
  SilverKeys.register({
    id: `profile.${n}`,
    label: `Switch to profile ${n}`,
    default: `Accel+Alt+${n}`,
    run(win) {
      const profile = SilverProfiles.list()[n - 1];
      if (profile) {
        SilverProfiles.switchTo(win, profile.id);
      }
    },
  });
}
SilverKeys.register({
  id: "profile.new",
  label: "New profile",
  run(win) {
    SilverProfileBar.openEditor(win, null);
  },
});
