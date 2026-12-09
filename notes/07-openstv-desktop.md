# OpenSTV desktop (Electron): отдельное окно вместо вкладки браузера

## Зачем

`exporter/dist/OpenSTV.exe` (Node.js SEA) поднимает локальный HTTP-сервер и
открывает его в браузере. Это работало, но выглядело как вкладка. Для
«настоящего приложения» собран отдельный вариант: то же самое приложение
внутри Electron, со своим окном, иконкой в панели задач и без адресной строки.

Исходники: `desktop/`.

```
desktop/
  package.json      electron + electron-builder + esbuild, конфиг сборки
  build.mjs         esbuild-бандл; с --package — win-unpacked + NSIS-лаунчер
  src/main.mjs      Electron main: окно + запуск локального сервера
  app/main.cjs      результат сборки (бандл)
  app/icon.ico      иконка приложения
  launcher/openstv.nsi  NSIS-скрипт однофайлового запускателя
  tools/make-icon.ps1   генерация иконки (System.Drawing)
  tools/shot.ps1        снимок окна для проверок
  build/out/win-unpacked  промежуточная сборка electron-builder (не нужна пользователю)
  dist/OpenSTV.exe  готовый файл: NSIS-лаунчер + приложение внутри
```

## Как устроено

`desktop/src/main.mjs` импортирует `startGui()` из
`exporter/src/gui.mjs` — тот самый локальный сервер с интерфейсом. Внутри
Electron он слушает `127.0.0.1` на случайном порту, а `BrowserWindow` грузит
`http://127.0.0.1:<порт>/`. Никакого второго UI не дублируется: браузерный
вариант и оконный используют одну и ту же страницу и один и тот же API.

Отличия от браузерного режима:

- `openBrowser: false` — браузер не открывается;
- `onQuit` — кнопка «Завершить» вызывает `app.quit()`, а не `process.exit(0)`;
- включён single-instance lock: второй двойной щелчок поднимает существующее
  окно, а не создаёт второй процесс;
- `will-navigate` / `setWindowOpenHandler` не дают окну уйти с локального
  адреса (внешние ссылки уходят в системный браузер);
- меню приложения убрано (`Menu.setApplicationMenu(null)`), `autoHideMenuBar`;
- размер окна подгоняется под рабочую область экрана (`screen.workAreaSize`),
  иначе на ноутбуке 1280×800 нижняя часть уходит за панель задач.

Безопасность окна: `contextIsolation: true`, `nodeIntegration: false`,
`sandbox: true`, `devTools: false`. Страница общается с main-процессом только
через HTTP на loopback, как обычный браузер.

## Упаковка: свой NSIS-лаунчер вместо target portable

`dist/OpenSTV.exe` — не «портативный» exe electron-builder, а тонкий
NSIS-запускатель (`launcher/openstv.nsi`), внутри которого лежит обычная
распакованная сборка Electron (`build/out/win-unpacked`).

Как он работает:

1. Первый запуск: NSIS показывает страницу прогресса и распаковывает
   приложение в `%LOCALAPPDATA%\OpenSTV\<версия>` (~300 МБ), затем пишет
   маркер `.complete` и запускает `OpenSTV.exe` из этой папки.
2. Повторный запуск: маркер есть → `SetSilent silent` в `.onInit` и
   `Abort` в `MUI_PAGE_CUSTOMFUNCTION_PRE`, то есть ни окна, ни распаковки:
   сразу `Exec` уже распакованного приложения. Запуск занимает доли секунды.
3. Удаление: закрыть программу и удалить `%LOCALAPPDATA%\OpenSTV`.
   В реестр, меню «Пуск» и Program Files ничего не пишется:
   `RequestExecutionLevel user`.
4. Старые версии: после успешной распаковки `.onInstSuccess` перебирает
   `%LOCALAPPDATA%\OpenSTV\*` и удаляет каталоги, кроме текущего. Папка
   занятого экземпляра не переименовывается и потому не трогается; ошибки
   удаления игнорируются. Настройка «хранить предыдущую версию» создаёт файл
   `%LOCALAPPDATA%\OpenSTV\keep-previous`, и тогда очистка пропускается.
   Проверка — `tests/launcher.test.mjs` (собирает лаунчер `makensis` во
   временном `INSTALLROOT`).

### Почему не `target: portable`

Stub портативного target делает `RMDir /r $INSTDIR` **и перед распаковкой, и
после выхода дочернего процесса**, а распаковывает во временную папку.
Последствия, которые и наблюдались:

- второй запуск при работающем первом удаляет файлы из-под живого
  экземпляра — окно белеет, renderer умирает;
- после закрытия окна папка с программой удаляется целиком (в том числе
  логи и кэш).

Свой лаунчер распаковывает один раз в постоянную папку пользователя и ничего
не удаляет после запуска. Это же поведение подтверждено проверками:
два запуска подряд дают один порт, одно окно и живой renderer.

## Грабли

**`app.quit()` до `ready` не завершает процесс.** Если второй экземпляр не
получил lock, одного `app.quit()` мало: процесс остаётся жить «зомби» — без
окна, но с собственным сервером на другом порту (и перезаписывает
`%APPDATA%\OpenSTV\run\openstv.port`). Поэтому в ветке «lock не получен» стоит
`app.quit(); app.exit(0);`. Проверка: два запуска подряд дают один порт,
одно окно и строку `another instance is running, exiting` в журнале.

**Лаунчер сразу завершается.** `dist/OpenSTV.exe` (NSIS) распаковывает
приложение (если нужно) и вызывает `Exec`, не дожидаясь его завершения,
поэтому после запуска остаются только процессы приложения из
`%LOCALAPPDATA%`: главный и дочерние Electron (`--type=gpu-process`,
`--type=renderer`, `--type=utility`). Никакого «лишнего» процесса-обёртки в
диспетчере задач нет.

**Кодировка скрипта NSIS.** Файл `launcher/openstv.nsi` сохранён в UTF-8
**с BOM**. Без BOM NSIS читает его как CP1251: строки в окне прогресса и
`FileDescription` в ресурсе версии становятся «кракозябрами». После правки
скрипта проверять первые три байта (`EF BB BF`).

**Диагностика.** Main-процесс пишет в
`%APPDATA%\OpenSTV\run\openstv-desktop.log` версию,
порт сервера, создание окна, второй запуск и необработанные исключения.
Порт работающего сервера — в `%APPDATA%\OpenSTV\run\openstv.port`, токен — в
`openstv.token` рядом; при штатном выходе оба файла удаляются. Это первое,
что нужно смотреть, если у пользователя «не запускается».

## Сборка

```powershell
cd <папка репозитория>\desktop
$env:PATH="<папка Node>;$env:PATH"

node build.mjs              # только бандл: app/main.cjs
node build.mjs --package    # win-unpacked + dist/OpenSTV.exe
```

Три шага `build.mjs`:

1. esbuild (`bundle`, `platform: node`, `format: cjs`,
   `external: ["electron"]`) — `exceljs` и парсер SOR оказываются внутри
   одного `app/main.cjs` (~2,5 МБ), а `require("electron")` остаётся внешним;
2. `electron-builder --win dir` — `build/out/win-unpacked` (обычная сборка
   Electron, без установщика);
3. `makensis` — берётся из `NSIS` (если задан), затем из кэша
   electron-builder (`.cache/builder/nsis-3.0.4.1/*/Bin/makensis.exe`),
   затем из `PATH`, затем из стандартной папки NSIS; параметры
   `/DOUTFILE`, `/DSOURCEDIR`, `/DICON`, `/DAPPVERSION` — `dist/OpenSTV.exe`.

Иконка — `app/icon.ico` (256×256 PNG внутри ICO), генерируется
`tools/make-icon.ps1`. NSIS не требуется устанавливать в систему: обычно
используется копия из кэша, которую electron-builder скачивает при первой
упаковке.

## Отличия от SEA-варианта

| | `exporter/dist/OpenSTV.exe` | `desktop/dist/OpenSTV.exe` |
|---|---|---|
| окно | вкладка браузера | собственное окно |
| размер | ~92 МБ | ~106 МБ + ~300 МБ после первого запуска |
| командная строка | есть (`OpenSTV-cli.exe`) | нет |
| первый запуск | мгновенно | распаковка несколько секунд |
| внешние зависимости | нет | нет |

Оба варианта используют один и тот же код разбора SOR, экспорта и правки
метаданных: `exporter/src/*.mjs`.

## Модули 1.2.0

- `gui.mjs` — окно просмотра и API: `/api/trace`, `/api/edit`, `/api/crop`,
  `/api/denoise`, `/api/event`, `/api/measure`, `/api/bidir`, `/api/setpoint`,
  `/api/create`, `/api/protocol`, `/api/span`; разметка и клиентский скрипт
  страницы — в `page.mjs`;
- `writer.mjs` — `rewriteSor`: замена DataPts/KeyEvents, правка FxdParams
  (число точек, импульс, время накопления) и пересчёт Map/CRC;
- `generator.mjs` — сборка SOR v2 с нуля (виртуальный OTDR);
- `protocol.mjs` — HTML-протоколы ВОЛС-РД-4, РД-6, ПТЭ-8;
- `excel.mjs` — `writeSpanReport` (потери на участке A→B);
- результаты правки, обрезки, сглаживания и создания трасс сохраняются только
  в новый файл (`wx`); существующий файл не перезаписывается, а имя
  санитизируется (`sanitizeFileName`);
- настройки полей интерфейса хранятся в localStorage профиля приложения.

### Пересборка той же версии

Лаунчер считает папку `%LOCALAPPDATA%\OpenSTV\<версия>` готовой по маркеру
`.complete`. Если пересобрать exe с тем же номером версии, при запуске
останется старая распаковка. Перед проверкой удалите эту папку или поднимите
версию в `desktop/package.json` (и в `exporter/src/gui.mjs`/`cli.mjs`).

## Интерфейс 1.3.0

Внешний вид — классический OTDR-просмотрщик: строка меню (Файл, Вид, События, Отчёт,
Сервис, Справка), панель инструментов, три рабочие области (файлы — график и
события — параметры) и строка состояния с курсорами A/B и LSA.

- График: чёрная рефлектограмма, зелёный участок A…B, красный/синий курсоры,
  метки событий, мини-обзор всей трассы в правом верхнем углу, оси в метрах и дБ.
- Таблица файлов: файл, длина, CRC; выделение строк синим.
- Справа — таблица параметров «Параметр / Значение».
- Отчёты, пакетное преобразование, создание трасс, свойства и настройки —
  в модальных окнах, как в классическом Windows-приложении.
- LSA в строке состояния считает наклон между курсорами линейной регрессией.
- Настройки интерфейса (видимость таблицы файлов, LSA, пропорции графика,
  последние папки и поля) хранятся в localStorage профиля.

## Выбор файлов и упрощение (1.3.1)

- В строке пути две кнопки: `📁` — выбор папки, `📄` — выбор одного или
  нескольких файлов (OpenFileDialog с `Multiselect`). Выбранные файлы сразу
  читаются и попадают в таблицу; `Сканировать` повторяет чтение.
- Если в поле пути указать файл вместо папки, `Сканировать` откроет его как
  одну трассу.
- `/api/scan` принимает либо `dir`, либо `files` (массив путей).
- Меню сокращено до пяти пунктов (Файл, Вид, Отчёт, Сервис, Справка),
  панель инструментов — до десяти кнопок. Операции с событиями доступны
  в «Сервис → Свойства трассы и события».

## Linux (AppImage и deb)

- `desktop/package.json` → `build.linux`: targets `AppImage` и `deb`,
  `category: Utility;Science;`, `executableName: openstv`,
  `icon: app/icon.png` (256×256, получен из `app/icon.ico`).
- Одна запись `fileAssociations` (`ext: "sor"`, `mimeType:
  "application/x-sor"`): electron-builder сам создаёт из неё
  `/usr/share/mime/packages/openstv.xml` с одним `<glob pattern="*.sor"/>`
  и строку `MimeType=application/x-sor;` в `.desktop`. Регистр глоб не
  различает, поэтому `*.SOR` отдельно не дублируется.
- `desktopName: "openstv.desktop"` и `linux.syncDesktopName: true` — чтобы
  WM_CLASS окна совпадал с `.desktop` и значок в панели задач был правильным.
- Сборка: `node desktop/build.mjs --linux` (на Linux; на Windows AppImage
  не собирается — electron-builder не находит `mksquashfs`). CI-job
  `build-linux` делает это на `ubuntu-latest` и выкладывает артефакты.
- Диалоги выбора папки/файла теперь идут через `dialog.showOpenDialog` /
  `showSaveDialog` Electron: `main.mjs` передаёт их в `startGui({ dialogs })`,
  а `gui.mjs` использует их, если они есть. PowerShell-диалоги остались
  запасным вариантом для браузерной SEA-сборки.
- `revealPath` и `openUrl` на Linux вызывают `xdg-open` вместо Explorer.
- Если `XDG_RUNTIME_DIR` не задан (AppImage в контейнере, минимальный WM),
  `main.mjs` создаёт `/tmp/openstv-runtime-<uid>` с правами 0700 до старта
  Electron — иначе single-instance socket не создаётся.
- AppImage требует FUSE 2 (`libfuse2` / `libfuse2t64`); на Ubuntu 24.04
  AppArmor ограничивает user namespaces, поэтому может понадобиться
  `--no-sandbox` или `sysctl kernel.apparmor_restrict_unprivileged_userns=0`.
  Это описано в README.

