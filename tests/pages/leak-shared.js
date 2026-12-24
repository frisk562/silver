/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// SharedWorker for tests/app/leaks.js: passes every message to the other connected ports.
const ports = new Set();
self.onconnect = e => {
  const port = e.ports[0];
  ports.add(port);
  port.onmessage = m => {
    for (const other of ports) {
      if (other !== port) {
        other.postMessage(m.data);
      }
    }
  };
  port.start();
};
