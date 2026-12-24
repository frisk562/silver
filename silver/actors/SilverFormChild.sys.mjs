/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Remembers whether a trusted input event changed a form field since the page loaded.
 * Cleared on submit. Answers the "dirty" query with a boolean only; typed values are never read or sent.
 */
const FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function isField(el) {
  return el?.isContentEditable === true || FIELD_TAGS.has(el?.tagName);
}

export class SilverFormChild extends JSWindowActorChild {
  #dirty = false;

  handleEvent(event) {
    if (event.type === "submit") {
      this.#dirty = false;
    } else if (event.type === "input" && event.isTrusted && isField(event.target)) {
      this.#dirty = true;
    }
  }

  receiveMessage(message) {
    return message.name === "dirty" ? this.#dirty : undefined;
  }
}
