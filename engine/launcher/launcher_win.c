/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Windows launcher for Silver. Sets XUL_APP_FILE to Silver's application.ini,
 * starts silver-bin.exe from the same folder with the original arguments,
 * waits for it and returns its exit code. No console window. */
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

/* Writes arg to p using the MSVC quoting rules that CommandLineToArgvW reverses.
 * Returns the position after the last character written. */
static wchar_t* put_arg(wchar_t* p, const wchar_t* s) {
  int quote = s[0] == 0 || wcschr(s, L' ') || wcschr(s, L'\t') || wcschr(s, L'"');
  if (quote) *p++ = L'"';
  for (const wchar_t* c = s;; c++) {
    int bs = 0;
    while (*c == L'\\') { bs++; c++; }
    if (*c == 0) {
      /* Backslashes before the closing quote are doubled. */
      for (int i = 0; i < (quote ? bs * 2 : bs); i++) *p++ = L'\\';
      break;
    }
    if (*c == L'"') {
      for (int i = 0; i < bs * 2 + 1; i++) *p++ = L'\\';
      *p++ = L'"';
    } else {
      for (int i = 0; i < bs; i++) *p++ = L'\\';
      *p++ = *c;
    }
  }
  if (quote) *p++ = L'"';
  return p;
}

static void show_error(const wchar_t* text) {
  MessageBoxW(NULL, text, L"Silver", MB_OK | MB_ICONERROR);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, LPWSTR cmdline, int show) {
  (void)inst; (void)prev; (void)cmdline; (void)show;

  /* Own path, growing the buffer until it fits (paths can exceed MAX_PATH). */
  DWORD cap = 1024, n = 0;
  wchar_t* exe = NULL;
  for (;;) {
    wchar_t* grown = realloc(exe, cap * sizeof(wchar_t));
    if (!grown) return 1;
    exe = grown;
    n = GetModuleFileNameW(NULL, exe, cap);
    if (n == 0) { free(exe); return 1; }
    if (n < cap - 1) break;
    cap *= 2;
  }
  wchar_t* slash = wcsrchr(exe, L'\\');
  if (!slash) { free(exe); return 1; }
  *slash = 0;
  const wchar_t* dir = exe;

  size_t dlen = wcslen(dir);
  size_t bin_len = dlen + wcslen(L"\\silver-bin.exe") + 1;
  size_t ini_len = dlen + wcslen(L"\\browser\\application.ini") + 1;
  wchar_t* bin = malloc(bin_len * sizeof(wchar_t));
  wchar_t* ini = malloc(ini_len * sizeof(wchar_t));
  if (!bin || !ini) return 1;
  swprintf(bin, bin_len, L"%s\\silver-bin.exe", dir);
  swprintf(ini, ini_len, L"%s\\browser\\application.ini", dir);
  SetEnvironmentVariableW(L"XUL_APP_FILE", ini);

  /* Re-quote the arguments, skipping argv[0]. */
  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  size_t total = wcslen(bin) * 2 + 4;
  for (int i = 1; argv && i < argc; i++) total += wcslen(argv[i]) * 3 + 4;
  wchar_t* cl = malloc((total + 1) * sizeof(wchar_t));
  if (!cl) return 1;
  wchar_t* p = cl;
  *p++ = L'"';
  wcscpy(p, bin);
  p += wcslen(bin);
  *p++ = L'"';
  for (int i = 1; argv && i < argc; i++) {
    *p++ = L' ';
    p = put_arg(p, argv[i]);
  }
  *p = 0;
  if (argv) LocalFree(argv);

  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  memset(&si, 0, sizeof(si));
  memset(&pi, 0, sizeof(pi));
  si.cb = sizeof(si);
  DWORD code = 1;
  if (!CreateProcessW(bin, cl, NULL, NULL, FALSE, 0, NULL, dir, &si, &pi)) {
    show_error(L"Silver could not start. Reinstall Silver and try again.");
  } else {
    WaitForSingleObject(pi.hProcess, INFINITE);
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
  }
  free(cl);
  free(bin);
  free(ini);
  free(exe);
  return (int)code;
}
