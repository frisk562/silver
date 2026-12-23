// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
#include <libgen.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char** argv) {
  char raw[PATH_MAX], exe[PATH_MAX], ini[PATH_MAX], bin[PATH_MAX];
  uint32_t size = sizeof(raw);
  if (_NSGetExecutablePath(raw, &size) != 0 || !realpath(raw, exe)) return 1;
  const char* dir = dirname(exe);
  if (snprintf(ini, sizeof(ini), "%s/../Resources/browser/application.ini", dir) >= (int)sizeof(ini) ||
      snprintf(bin, sizeof(bin), "%s/silver-bin", dir) >= (int)sizeof(bin)) return 1;
  char ini_real[PATH_MAX];
  if (!realpath(ini, ini_real)) { perror("application.ini"); return 1; }
  setenv("XUL_APP_FILE", ini_real, 1);
  argv[0] = bin;
  execv(bin, argv);
  perror("silver-bin");
  return 1;
}
