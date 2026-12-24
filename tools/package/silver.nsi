; This Source Code Form is subject to the terms of the Mozilla Public
; License, v. 2.0. If a copy of the MPL was not distributed with this
; file, You can obtain one at http://mozilla.org/MPL/2.0/.
;
; Per-user Silver installer. Build with:
;   makensis /DVERSION=162.0.2 /DAPPDIR=<dist\Silver> /DOUTFILE=<out.exe> silver.nsi
; Installs to %LOCALAPPDATA%\Programs\Silver without admin rights.
; Profile data in %APPDATA% is never removed, including on uninstall.

Unicode true

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef APPDIR
  !error "Pass /DAPPDIR=<folder that holds silver.exe>"
!endif
!ifndef OUTFILE
  !define OUTFILE "SilverSetup-x64.exe"
!endif

!define APP_NAME "Silver"
!define EXE_NAME "silver.exe"
!define BIN_NAME "silver-bin.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Silver"
!define CLIENT_KEY "Software\Clients\StartMenuInternet\Silver"
!define URL_PROGID "SilverURL"
!define HTML_PROGID "SilverHTML"

Name "${APP_NAME}"
OutFile "${OUTFILE}"
RequestExecutionLevel user
; Fixed on purpose: install and uninstall delete this whole folder, so it must never be one the user picked.
!define FIXED_DIR "$LOCALAPPDATA\Programs\Silver"
InstallDir "${FIXED_DIR}"
SetCompressor /SOLID lzma
ShowInstDetails show

!include "LogicLib.nsh"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

; Refuse to continue while Silver runs (its engine process is silver-bin.exe).
!macro CheckRunning UN
Function ${UN}CheckRunning
  nsExec::Exec 'cmd /c tasklist /NH /FI "IMAGENAME eq ${BIN_NAME}" | find /I "${BIN_NAME}" >nul'
  Pop $0
  ${If} $0 == 0
    IfSilent +2 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Silver is running. Close all Silver windows and run this again."
    Abort
  ${EndIf}
FunctionEnd
!macroend

!insertmacro CheckRunning ""
!insertmacro CheckRunning "un."

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "${FIXED_DIR}"
  Call CheckRunning
FunctionEnd

Function un.onInit
  SetShellVarContext current
  StrCpy $INSTDIR "${FIXED_DIR}"
  Call un.CheckRunning
FunctionEnd

Section "Silver"
  RMDir /r "$INSTDIR" ; drop files of an older version
  SetOutPath "$INSTDIR"
  File /r "${APPDIR}\*.*"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Silver"
  CreateShortCut "$SMPROGRAMS\Silver\Silver.lnk" "$INSTDIR\${EXE_NAME}"

  ; Programs for http, https and .html. Silver is listed as an available browser only;
  ; the user makes it the default in Windows Settings.
  WriteRegStr HKCU "Software\Classes\${URL_PROGID}" "" "Silver URL"
  WriteRegStr HKCU "Software\Classes\${URL_PROGID}\DefaultIcon" "" "$INSTDIR\${EXE_NAME},0"
  WriteRegStr HKCU "Software\Classes\${URL_PROGID}\shell\open\command" "" '"$INSTDIR\${EXE_NAME}" -osint -url "%1"'
  WriteRegStr HKCU "Software\Classes\${HTML_PROGID}" "" "Silver HTML Document"
  WriteRegStr HKCU "Software\Classes\${HTML_PROGID}\DefaultIcon" "" "$INSTDIR\${EXE_NAME},0"
  WriteRegStr HKCU "Software\Classes\${HTML_PROGID}\shell\open\command" "" '"$INSTDIR\${EXE_NAME}" -osint -url "%1"'

  WriteRegStr HKCU "${CLIENT_KEY}" "" "Silver"
  WriteRegStr HKCU "${CLIENT_KEY}\DefaultIcon" "" "$INSTDIR\${EXE_NAME},0"
  WriteRegStr HKCU "${CLIENT_KEY}\shell\open\command" "" '"$INSTDIR\${EXE_NAME}"'
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities" "ApplicationName" "Silver"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities" "ApplicationDescription" "Lightweight desktop browser"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\URLAssociations" "http" "${URL_PROGID}"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\URLAssociations" "https" "${URL_PROGID}"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\FileAssociations" ".html" "${HTML_PROGID}"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\FileAssociations" ".htm" "${HTML_PROGID}"
  WriteRegStr HKCU "Software\RegisteredApplications" "Silver" "${CLIENT_KEY}\Capabilities"

  ; Apps & features entry (per user)
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "Silver"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Silver"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE_NAME},0"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "un.Uninstall"
  Delete "$SMPROGRAMS\Silver\Silver.lnk"
  RMDir "$SMPROGRAMS\Silver"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Silver"
  DeleteRegKey HKCU "${CLIENT_KEY}"
  DeleteRegKey HKCU "Software\Classes\${URL_PROGID}"
  DeleteRegKey HKCU "Software\Classes\${HTML_PROGID}"
  DeleteRegKey HKCU "${UNINST_KEY}"
  ; Program files only. Profiles (tabs, history, cookies) stay in %APPDATA%.
  RMDir /r "$INSTDIR"
SectionEnd
