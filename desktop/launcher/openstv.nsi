; OpenSTV: однофайловый запускатель.
;
; Первый запуск распаковывает приложение в %LOCALAPPDATA%\OpenSTV\<версия>
; и запускает его. Следующие запуски используют уже распакованную копию:
; распаковка не повторяется, окно прогресса не показывается.
;
; Именно поэтому здесь свой NSIS-скрипт, а не target `portable` из
; electron-builder: тот распаковывает приложение во временную папку, удаляет
; её перед каждым запуском и после выхода, из-за чего второй запуск убивает
; файлы работающего экземпляра.
;
; Файл сохранён в UTF-8 с BOM: иначе NSIS читает его как CP1251 и русский
; текст в ресурсе версии и в окне прогресса превращается в «кракозябры».
;
; Параметры сборки (см. build.mjs):
;   /DOUTFILE=<путь к готовому exe>
;   /DSOURCEDIR=<путь к win-unpacked>
;   /DICON=<путь к icon.ico>
;   /DAPPVERSION=<x.y.z>

Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "${ICON}"

; Куда распаковываются версии. Определяется отдельно, чтобы тест мог собрать
; лаунчер в временный каталог и не трогать профиль пользователя.
!ifndef INSTALLROOT
  !define INSTALLROOT "$LOCALAPPDATA\OpenSTV"
!endif

Name "OpenSTV"
Caption "OpenSTV"
OutFile "${OUTFILE}"
Icon "${ICON}"
BrandingText "OpenSTV"
RequestExecutionLevel user
AutoCloseWindow true
ShowInstDetails nevershow
!ifdef SILENTTEST
  SilentInstall silent
!else
  SilentInstall normal
!endif

InstallDir "${INSTALLROOT}\${APPVERSION}"

VIProductVersion "${APPVERSION}.0"
VIAddVersionKey "ProductName" "OpenSTV"
VIAddVersionKey "FileDescription" "OpenSTV — пакетная обработка OTDR-трасс (SOR)"
VIAddVersionKey "FileVersion" "${APPVERSION}"
VIAddVersionKey "ProductVersion" "${APPVERSION}"
VIAddVersionKey "LegalCopyright" "OpenSTV"
VIAddVersionKey "OriginalFilename" "OpenSTV.exe"

!define MUI_PAGE_HEADER_TEXT "OpenSTV"
!define MUI_PAGE_HEADER_SUBTEXT "Первый запуск: подготовка файлов программы…"
!define MUI_INSTFILESPAGE_PROGRESSBAR smooth
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfReady
!insertmacro MUI_PAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"

Var Marker
Var Params

; Уже распаковано: работаем без окна и без страницы прогресса.
Function .onInit
  ${GetParameters} $Params
  ; The launcher is built with the console subsystem so that `--cli` can
  ; inherit stdout and the caller's exit code. In GUI mode the console that
  ; Windows created for us is detached immediately.
  StrCmp $Params "--cli" cli_console
  StrCpy $R0 $Params 6
  StrCmp $R0 "--cli " cli_console
  StrCmp $Params "cli" cli_console
  StrCpy $R0 $Params 4
  StrCmp $R0 "cli " cli_console

  System::Call 'kernel32::GetConsoleWindow() i .r0'
  IntCmp $r0 0 console_ready
    System::Call 'kernel32::FreeConsole() i .r0'
  Goto console_ready

  cli_console:
    ; Normal console startup already provides a console; AllocConsole covers
    ; launching the CLI from Explorer or another GUI process.
    System::Call 'kernel32::GetConsoleWindow() i .r0'
    IntCmp $r0 0 0 console_ready
      System::Call 'kernel32::AllocConsole() i .r0'

  console_ready:
  IfFileExists "$INSTDIR\.complete" 0 init_done
    SetSilent silent
  init_done:
FunctionEnd

Function SkipIfReady
  IfFileExists "$INSTDIR\.complete" 0 skip_done
    Abort
  skip_done:
FunctionEnd

Section "-OpenSTV"
  IfFileExists "$INSTDIR\.complete" unpack_done
    RMDir /r "$INSTDIR"
    CreateDirectory "$INSTDIR"
    SetOutPath "$INSTDIR"
    File /r "${SOURCEDIR}\*.*"
    FileOpen $Marker "$INSTDIR\.complete" w
    FileClose $Marker
  unpack_done:
SectionEnd

; После успешной распаковки убираем каталоги других версий. Маркер
; keep-previous пишет интерфейс, когда включена настройка «Хранить предыдущую
; версию»; по умолчанию его нет и старые версии удаляются.
;
; Шаблон *.*.* сам по себе не отсекает имена без точек: Windows трактует его
; как обычную маску. Поэтому после FindFirst имя проверяется отдельно:
; только цифры и ровно две точки (1.6.0). Служебные каталоги (data, profile,
; keep-previous) не подходят и остаются на месте.
;
; Папку занятого приложения переименовать нельзя (Windows не даёт), поэтому
; Rename используется как проверка занятости: не удалось — пропускаем. Ошибки
; удаления игнорируются: место освободится при следующем запуске.

; $R2 = 1, если $1 похоже на номер версии.
Function IsVersionName
  StrCpy $R2 0
  StrLen $R3 $1
  StrCmp $R3 0 version_no
  StrCpy $R4 0
  StrCpy $R5 0
  StrCpy $R7 ""
  version_loop:
    StrCmp $R5 $R3 version_end
    StrCpy $R6 $1 1 $R5
    StrCmp $R6 "." version_dot
    StrCmp $R6 "0" version_step
    StrCmp $R6 "1" version_step
    StrCmp $R6 "2" version_step
    StrCmp $R6 "3" version_step
    StrCmp $R6 "4" version_step
    StrCmp $R6 "5" version_step
    StrCmp $R6 "6" version_step
    StrCmp $R6 "7" version_step
    StrCmp $R6 "8" version_step
    StrCmp $R6 "9" version_step
    Goto version_no
  version_dot:
    StrCmp $R5 0 version_no
    StrCmp $R7 "." version_no
    IntOp $R4 $R4 + 1
    IntCmp $R4 3 version_no
  version_step:
    StrCpy $R7 $R6
    IntOp $R5 $R5 + 1
    Goto version_loop
  version_end:
    IntCmp $R4 2 0 version_no 0
    StrCmp $R7 "." version_no
    StrCpy $R2 1
  version_no:
FunctionEnd

Function CleanOldVersions
  IfFileExists "${INSTALLROOT}\keep-previous" clean_end
  FindFirst $0 $1 "${INSTALLROOT}\*.*.*"
  clean_loop:
    StrCmp $1 "" clean_close
    StrCmp $1 "." clean_next
    StrCmp $1 ".." clean_next
    StrCmp $1 "${APPVERSION}" clean_next
    Push $1
    Call IsVersionName
    Pop $1
    StrCmp $R2 1 0 clean_next
    IfFileExists "${INSTALLROOT}\$1\*.*" 0 clean_next
    Rename "${INSTALLROOT}\$1" "${INSTALLROOT}\.old-$1"
    IfErrors clean_next
    ClearErrors
    RMDir /r "${INSTALLROOT}\.old-$1"
    IfErrors 0 clean_next
      ClearErrors
      Rename "${INSTALLROOT}\.old-$1" "${INSTALLROOT}\$1"
    clean_next:
    FindNext $0 $1
    Goto clean_loop
  clean_close:
    FindClose $0
  clean_end:
FunctionEnd

Function .onInstSuccess
  Call CleanOldVersions
  ; `--cli` or `cli` runs the command line inside the same release. The
  ; launcher waits for it and returns its exit code; `cli` is accepted as a
  ; shorter alias and normalized to `--cli`.
  StrCmp $Params "--cli" cli_mode
  StrCpy $R0 $Params 6
  StrCmp $R0 "--cli " cli_mode
  StrCmp $Params "cli" cli_alias
  StrCpy $R0 $Params 4
  StrCmp $R0 "cli " cli_alias
  Exec '"$INSTDIR\OpenSTV.exe" $Params'
  Return

  cli_alias:
    StrCpy $Params $Params "" 3
    StrCpy $Params "--cli$Params"
  cli_mode:
    ; ExecWait drops the launcher's standard handles, so the CLI output would
    ; be lost. CreateProcessW with bInheritHandles = TRUE hands our console
    ; (or pipe) handles to the child, and the launcher waits for it and returns
    ; its exit code. The command line goes straight to CreateProcessW, never
    ; through cmd.exe, so ^ & | < > % and quotes stay ordinary argument bytes.
    ; It is copied into a TCHAR buffer because System::Call would otherwise
    ; parse the embedded quotes.
    ;
    ; STARTUPINFO (32-bit): cb, lpReserved, lpDesktop, lpTitle, dwX..dwFill,
    ; dwFlags = STARTF_USESHOWWINDOW, wShowWindow = SW_HIDE, cbReserved2,
    ; lpReserved2 and the three unset std handles.
    System::Call '*(i 68, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 1, i 0, i 0, i 0, i 0, i 0) p .R4'
    System::Alloc 16
    Pop $R5
    StrCpy $R6 '"$INSTDIR\OpenSTV.exe" $Params'
    System::Call '*(&t4096 R6) p .R7'
    System::Call 'kernel32::CreateProcessW(p 0, p $R7, p 0, p 0, i 1, i 0, p 0, p 0, p $R4, p $R5) i .R6 ?e'
    Pop $R8
    StrCmp $R6 0 cli_failed
    System::Call '*$R5(p .R0, p .R1)'
    System::Call 'kernel32::WaitForSingleObject(p $R0, i 0xFFFFFFFF)'
    System::Call 'kernel32::GetExitCodeProcess(p $R0, *i .R9)'
    System::Call 'kernel32::CloseHandle(p $R0)'
    System::Call 'kernel32::CloseHandle(p $R1)'
    System::Free $R7
    System::Free $R5
    System::Free $R4
    SetErrorLevel $R9
    Return

  cli_failed:
    DetailPrint "OpenSTV: cannot start the command line (error $R8)"
    System::Free $R7
    System::Free $R5
    System::Free $R4
    SetErrorLevel 2
FunctionEnd
