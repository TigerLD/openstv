# OpenSTV — OTDR trace viewer and processor

[Русский](README.md) | English | [Changelog](CHANGELOG.en.md)

Repository: <https://github.com/TigerLD/openstv>

An open-source viewer and batch processor for OTDR traces in the SOR/Bellcore
format for Windows and Linux (AppImage and deb). It reads the open SOR format,
needs no installation and works without the internet.

OpenSTV is an independent project. It is not affiliated with SORTraceViewer and
contains none of its code, assets, texts or icons. The SOR format is implemented
from the public Telcordia SR-4731 specification and files provided by the user.
Third-party components and their licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Changelog

What's new in 1.8.1 and earlier versions is in [CHANGELOG.en.md](CHANGELOG.en.md).

## Download

Ready-to-use files are in [Releases](https://github.com/TigerLD/openstv/releases/latest):

| File | Purpose |
|---|---|
| `OpenSTV-1.8.1-win64.exe` | desktop app with its own Windows window (the only variant) |
| `OpenSTV-1.8.1.AppImage` | Linux: the same app without installation (needs FUSE 2) |
| `openstv-desktop_1.8.1_amd64.deb` | Linux: package for Debian/Ubuntu |

There are no separate `*-browser.exe` or `*-cli.exe` files in the release any
more. The command line is available in the main file:
`OpenSTV.exe --cli inspect/export/csv/transform/detect`. The browser shell and
the standalone SEA build can be built manually (`exporter/build.mjs`) and are not
part of the release.

Nothing needs to be installed. On the first run the desktop version unpacks
into `%LOCALAPPDATA%\OpenSTV\1.8.1`; subsequent launches are instant.
The files are unsigned, so Windows SmartScreen may show a warning.

## Features

Statuses: **[x]** — verified by a test or by running and accepted,
**[~]** — implemented but not fully verified or experimental,
**[ ]** — not implemented.

- [x] The SOR format is documented — `notes/05-sor-format.md`
- [x] SR-4731 v2 parser (Bellcore 2.0) and v1 reading (Bellcore 1.0),
  `SorError`, limits; round-trip and CRC are covered by tests; v1 is verified
  on public pyOTDR samples (GPL-3.0, local, not shipped; v1 writing is
  rejected)
- [x] Batch Excel/CSV export — in the main release via `OpenSTV.exe --cli export/csv`
- [x] `node:test` tests: round-trip, CRC, truncated/corrupted files, limits,
  token and local API allowlist
- [x] GitHub Actions: tests on Windows and Linux, Linux AppImage/deb build,
  MIME check and SHA-256
- [x] Batch SOR transformations: date, fibres, passport, n, name template
  (`transform`)
- [x] Main release: desktop app with its own Windows window
  (`desktop/dist/OpenSTV.exe`, Electron)
- [x] Command line in the main release: `OpenSTV.exe --cli` (and `cli`) —
  `inspect`, `export`, `csv`, `transform`, `detect`, `gui`; output and exit code
  verified
- [x] Standalone `OpenSTV.exe` (Node.js SEA) and the browser shell — manual
  build only (`exporter/build.mjs`), not part of the release
- [~] Linux: AppImage and deb, `.desktop` entry, `application/x-sor` MIME
  (`*.sor`, case-insensitive) and `update-mime-database`/`xdg-mime` verification
  in CI; the app has not been run on Linux manually
- [~] Trace viewing: chart, A/B cursors, zoom, event table, parameters
  (interface checked manually; server data covered by tests)
- [~] Printing a report for one trace or all selected traces, saving to PDF
- [x] Event thresholds: separate values for 1310, 1550 and "other", for splice
  loss and reflection; exceedances are highlighted in the table and on the
  chart and included in Excel and printing — `tests/thresholds.test.mjs`
- [x] Report settings for Excel and printing: which fields to include, a heading,
  additional information, a signature, a PNG/JPEG logo and local time —
  `tests/report-options.test.mjs`
- [x] Trace navigator: an overview strip under the chart with a draggable
  viewport window, wheel zoom, double-click reset and A/B cursor marks
  (interface checked manually)
- [x] Chart screenshot to PNG: the `PNG` button saves the current view
  (zoom and units included) at double resolution
- [x] Length units: a "Kilometres / Metres" switch in settings changes the X
  axis, event table, parameters, cursor readout and Excel/print reports —
  `tests/report-options.test.mjs`
- [x] OTDR and cable registries: built-in presets, user entries in the profile,
  JSON import/export, fill-in for trace creation, batch transforms and
  protocols — `tests/registries.test.mjs`, `tests/api.test.mjs`
- [x] Editing the trace passport and events (add/edit/delete) with CRC
  recalculation — API tests `tests/api.test.mjs`, `tests/server.test.mjs`
- [~] Automatic event detection on a trace — an experimental feature, enabled
  in settings: the "Auto-detect (experimental)" button, the `detect` action of
  `POST /api/event` and the `detect` CLI command replace the table with the
  events found. On real traces the quality is still low (metrics are in the
  "Automatic event detection" section), and the result always needs an
  operator's review — `tests/autodetect.test.mjs`
- [x] Trimming by A/B cursors and noise reduction of a section — API tests
- [x] A→B span report and FOC-RD-4 / RD-6 / PTE-8 protocols (HTML templates;
  the attenuation norm is set manually) — API tests
- [x] New trace generator (virtual OTDR, SOR v2) — `tests/generator.test.mjs`
- [x] Bidirectional mode: manual selection and automatic reverse-trace
  matching — API test; visual chart editing — API test
- [~] Dragging files and folders into the Electron window (`webUtils`): folder
  expansion and the API are covered by a test, the window itself has not been
  checked manually; the combined Excel events sheet — test
- [x] English localization of the interface and reports, language switch in
  the settings — `tests/i18n.test.mjs`
- [ ] Fluke `.tst` → SOR converter (no sample with OTDR data)

## Tests

```powershell
npm install --prefix exporter
npm test
```

The tests use generated fixtures in `tests/fixtures/*.sor`. Real instrument
files are not committed. Additional traces can be tested without copying them
into the repository:

```powershell
$env:OPENSTV_SAMPLES = "C:\Traces"
npm test
```

`tests/samples.test.mjs` parses every file, verifies the CRC, rebuilds it
without changes (byte for byte) and checks metadata editing; errors are
collected into a "file / status / error" table instead of being printed
silently.

Coils of known length are described in `samples/lengths.csv`
(`file;length_m;tolerance_m`). `tests/lengths.test.mjs` compares the fibre end
length with the passport; on a mismatch the message names the likely cause
(the distance formula is still a hypothesis, IOR/group index, passport
tolerance). The check is skipped when no rows are filled in.

Local API operations are tested through a real HTTP server
(`tests/api.test.mjs`): measurement parameter editing, noise reduction, visual
point editing, batch transformations, bidirectional comparison, folder
expansion on drag, automatic reverse-trace matching, protocols, span report and
export.

## Goal

A standalone tool for viewing, editing and batch processing OTDR traces: Excel
reports for one or all traces, batch transformations, protocols and printing.
The tool is independent and works with the open SOR format.

## OpenSTV.exe

The main release is one self-contained executable: nothing needs to be
installed on the target machine and no internet is required.

| File | Purpose | Size |
|---|---|---|
| `desktop/dist/OpenSTV.exe` | desktop app with its own Windows window — **the only variant** | ≈107 MB |

The same file also works as a command line (`--cli`/`cli`), so a separate
`OpenSTV-cli.exe` is no longer needed. The standalone SEA browser build remains
in `exporter/build.mjs` for manual builds and is not part of the release.

The 1.8.1 builds and their SHA-256 checksums are published in the
[Releases](https://github.com/TigerLD/openstv/releases) section together with
the files.

### Desktop app (Electron)

```powershell
& "<repository folder>\desktop\dist\OpenSTV.exe"
```

A double click opens the program's own window: its own taskbar icon, no address
bar or tabs, no application menu. Inside is the same local interface
(`127.0.0.1`, random port) and the same SOR parsing code as in the other
variants.

The file is a thin NSIS launcher: on the first run it shows progress and unpacks
the program into `%LOCALAPPDATA%\OpenSTV\<version>` (a few seconds, ~360 MB),
then launches it. Subsequent runs use the unpacked copy and start immediately.
After a successful unpack the launcher removes the folders of other versions;
the "keep the previous version" setting in the interface stops that, and the
folder of a running instance is never touched.
To remove it, close the program and delete the `%LOCALAPPDATA%\OpenSTV` folder.
Nothing is written to the registry, the Start menu or Program Files; no
administrator rights are needed.

Extras: single-instance lock (a second double click shows the already open
window), window size fitted to the screen, launch log in
`%APPDATA%\OpenSTV\run\openstv-desktop.log`.

### Linux (AppImage and deb)

The same window and interface are built on Linux:

```bash
cd desktop
npm install
node build.mjs --linux     # -> dist/OpenSTV-*.AppImage and dist/openstv-desktop_*.deb
```

AppImage needs no installation: make the file executable
(`chmod +x OpenSTV-*.AppImage`) and run it. AppImage needs FUSE 2:
on Ubuntu 22.04 — `sudo apt install libfuse2`, on Ubuntu 24.04 —
`sudo apt install libfuse2t64`. Without FUSE the AppImage can be extracted:
`./OpenSTV-*.AppImage --appimage-extract` and then run
`./squashfs-root/openstv`.

Ubuntu 24.04 restricts unprivileged user namespaces through AppArmor, so
Chromium may fail to start. In that case add `--no-sandbox`:

```bash
./OpenSTV-*.AppImage --no-sandbox
```

or allow them system-wide:
`sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

The deb package is installed with `sudo apt install ./openstv-desktop_*.deb`.
Both packages contain `/usr/share/mime/packages/openstv.xml`: one type
`application/x-sor` with a single `*.sor` glob (glob matching is
case-insensitive). The `.desktop` entry contains exactly one
`MimeType=application/x-sor;` line and `Categories=Utility;Science;`. CI
unpacks the deb and the AppImage, checks those files and runs
`update-mime-database` + `xdg-mime query filetype`: both `small.sor` and
`small.SOR` must be detected as `application/x-sor`. If the session has no
`XDG_RUNTIME_DIR` (AppImage in a container, a minimal WM), the app creates a
private directory in the temporary
folder (`/tmp/openstv-runtime-<uid>`) before starting Electron.

### Browser shell (manual build)

`exporter/dist/OpenSTV.exe` is the same interface but opens in a browser tab.
It is not part of the release; build it manually with `exporter/build.mjs`.
It is 14 MB lighter and does not require Electron; convenient when the browser
is already open.

Common interface:

- choosing a trace folder (the "Browse…" button opens a system dialog),
  recursive traversal;
- dragging files and folders into the window (in the Electron desktop version;
  a browser does not expose the file path); dragging a file out of a drive
  root needs a separate confirmation;
- scanning a drive root (`C:\`, `E:\`) requires confirmation in a dialog;
  cancelling leaves the list unchanged, and unreadable folders are reported as
  warnings;
- an interface in the style of a classic OTDR viewer: menu bar, toolbar, file
  list on the left, trace and event table in the centre, parameters on the
  right, status bar with cursors and LSA at the bottom;
- table: file, date (UTC), λ, cable, fibre, events, length, CRC;
- choosing a folder (`📁`) or one/several files (`📄`); selected files are
  read into the table immediately;
- selecting the required traces with checkboxes;
- Excel export (summary + sheet per trace + combined "Events" sheet) and CSV;
- batch editing of passport data with copies written to a separate folder;
- operation log; exit via "File → Exit";
- interface settings: file table, LSA, chart proportions, grid and event
  numbers, language (Russian/English); stored only in the application profile.

Viewing and editing (click a table row):

- trace with automatic scaling, wheel zoom, Shift+wheel panning, double-click
  reset;
- A and B cursors are dragged with the mouse and show levels and attenuation
  between them;
- event table: a click places the cursor and fills the event form;
- editing the trace passport (date, cable, fibre, operator, A/B, IOR, comment);
- adding, editing and deleting events with CRC recalculation;
- automatic event detection: the "Auto-detect" button replaces the table with
  the splices, reflections and far end found on the trace and keeps a copy as
  `<name>_events.sor` (the source file is never modified);
- trimming the trace by A/B and noise reduction of the A/B section;
- bidirectional comparison: the reverse trace is selected manually or matched
  automatically by cable, fibre, wavelength and trace length;
- printing/PDF for one trace or all selected traces;
- the "Open folder" button opens Explorer with the file selected.

Reports and documentation:

- Excel for all traces (summary + sheet per trace with a trace chart);
- CSV of all events;
- before Excel/CSV export the program asks where to save the file;
- ready reports are never overwritten: the file is created exclusively (`wx`),
  and on a name clash it gets the suffix `_2`, `_3`, …; the same applies to
  protocols and the span report;
- A→B span report for GPON: events A and B are set by number or distance
  (10 m tolerance);
- FOC-RD-4, FOC-RD-6 and FOC-PTE-8 protocols in HTML: open in
  Word/LibreOffice, print to PDF, the organisation/object/norm fields are set
  before creation.

Creating traces:

- the "Create trace" card simulates an SOR v2 trace of a given length with
  events (distance, loss, reflection, comment), attenuation slope and noise;
- the result can be opened, trimmed, exported and printed immediately.

The server listens only on `127.0.0.1` on a random port; data never leaves the
machine. Each instance creates its own token: without the `x-openstv-token`
header (and with a foreign `Origin`/`Host`) the API responds with `403`.

File access goes through an allowlist. A path is added after it is chosen in a
dialog or dragged in. A folder can also be entered manually in the scan field:
this is treated as an explicit user choice, and only that folder is added to
the allowlist, not the drive or the parent directory. Such input is protected
by the instance token and the `127.0.0.1` check; there is no separate dialog
confirmation for it — this is a deliberate decision, not an oversight.

### Command line

```powershell
$exe = "<repository folder>\desktop\dist\OpenSTV.exe"

& $exe --cli --help
& $exe --cli version

& $exe --cli inspect "C:\Traces"
& $exe --cli export --out C:\temp\report.xlsx "C:\Traces"
& $exe --cli csv    --out C:\temp\events.csv   "C:\Traces"

& $exe --cli transform --out-dir C:\temp\fixed `
    --date "2025-06-01 09:00" --fiber-start 1 --cable "BN1" `
    --operator "Ivanov I.I." --comment "recheck" `
    --name-template "{cable}_{fiber}.sor" "C:\Traces"

& $exe --cli detect --out-dir C:\temp\found "C:\Traces"
```

The short form is `OpenSTV.exe cli ...`. The launcher uses the console
subsystem, so cmd and PowerShell wait for completion and receive the exit code;
in GUI mode the console is detached immediately. A separate `OpenSTV-cli.exe`
is no longer published, but `exporter/cli.mjs` remains for manual SEA builds.

`transform` options: `--date`, `--shift-days`, `--fiber-start`, `--fiber-id`,
`--cable`, `--operator`, `--location-a`, `--location-b`, `--comment`, `--ior`,
`--pulse`, `--averaging`, `--name-template`, `--dry-run`, `--quiet`.
The name template supports `{cable}`, `{fiber}`, `{index}`, `{index3}`,
`{name}`, `{ext}` (`sor`), `{extUpper}` (`SOR`), `{EXT}` (`.SOR`), `{date}`.
Writing is supported for SOR v2 (Bellcore 2.0) only, the CRC is recalculated
automatically; a file matching the source path is never overwritten.

`detect` options: `--out-dir` (required), `--min-loss` (0.05 dB),
`--min-reflection` (1.5 dB), `--noise-margin` (6 dB), `--step-sigma` (6),
`--min-spacing` (1 m), `--dry-run`, `--quiet`. The command finds events on the
trace itself, replaces the table and writes `<name>_events.sor` into the
`--out-dir` folder; the source file is never modified. The feature is
experimental (see below).

### Automatic event detection (experimental)

The feature stays hidden until "Experimental features" is enabled in settings;
turning it on shows a warning that the result needs a manual review. The reason
is the quality on real records. Measured on 39 files from `tests/fixtures-real`
and `tests/fixtures-public` (38 with events): 19 of 242 instrument events were
found (8% recall), 19 of the 150 detected events matched (13% precision), and
the median loss error on matched events was 0.505 dB. The far-end position
matched the instrument on none of the 33 files where it could be compared
(median offset 422 m). Through the API, detection wrote 31 of 39 files: 5
reported "no events found", 2 were SOR v1 without a Map block, and 1 had no
event block.

How the detector works: it estimates the noise floor from the lowest stable
level, takes the longest continuous run 6 dB above it as the signal, and looks
for steps (difference of the medians before and after a point at 6σ
significance and from 0.05 dB) and peaks 1.5 dB above the trend. The far end
is placed at a sustained drop into the noise; when the record ends while the
signal is still present, no end is created and a warning "end of record, not
the fibre end" is reported.

The reflection estimate is stored separately: `reflectionHeightDb` is the peak
height over the wide trend (`base[i] − trend[i]`). It is not the instrument's
ORL: the height depends on the pulse and the receiver and saturates on strong
peaks, so detected reflections keep `reflectionLossDb` empty (`null`) and it is
never compared with instrument thresholds. The only exception is the far-end
marker: `reflectionLossDb = −45` dB (the SOR convention "reflective end, loss
not measured") with `reflectionPlaceholder = true`.

The result is marked in `SupParams.other`: "autodetect OpenSTV <version>,
op=detect, <parameters>". The protocol, Excel and CSV carry the block "Events
were found automatically and require an operator's review", and the verdict is
always "needs review".

Details and limitations: `notes/11-autodetect.md`.

If Windows shows SmartScreen for an unsigned exe: "More info" →
"Run anyway".

## Building the desktop app

```powershell
cd <repository folder>\desktop
$env:PATH = "<Node folder>;$env:PATH"

& <Node folder>\npm.cmd install   # electron, electron-builder, esbuild
& <Node folder>\node.exe .\build.mjs              # bundle app/main.cjs
& <Node folder>\node.exe .\build.mjs --package    # + dist\OpenSTV.exe
```

`build.mjs` performs four steps: esbuild bundles of the main process
(`external: ["electron"]`) and `cli.cjs`, `electron-builder --win dir` into
`build/out/win-unpacked`, then `makensis` with the `launcher/openstv.nsi`
script — producing a single `dist/OpenSTV.exe` (~107 MB), which unpacks the app
into `%LOCALAPPDATA%\OpenSTV\<version>` on the first run. After the build the
launcher's PE header is switched to the console subsystem: this gives `--cli`
its output and exit code, while NSIS detaches the console in GUI mode.
`makensis` is looked up in the `NSIS` variable, then in the electron-builder
cache, then in `PATH` and the standard NSIS folder; Node and repository paths
are not hard-coded in the build scripts.

On Linux the same command with the `--linux` flag builds AppImage and deb
(`node build.mjs --linux`), see the "Linux (AppImage and deb)" section.

The icon is `app/icon.ico`, generated by `tools/make-icon.ps1`.
Details: `notes/07-openstv-desktop.md`.

## Building OpenSTV.exe (SEA)

Manual build for the browser and command line; not part of the release.

```powershell
cd <repository folder>\exporter
$env:PATH = "<Node folder>;$env:PATH"   # so that npm can find node
& <Node folder>\npm.cmd install          # exceljs, esbuild, postject
& <Node folder>\node.exe .\build.mjs     # -> dist\OpenSTV.exe
```

`build.mjs` first checks that it runs on Windows with Node 24.x (it stops with
an explanation on another OS or Node major), then performs four steps: an
esbuild bundle of `cli.mjs` into CommonJS, `node --experimental-sea-config`
(blob), a copy of `node.exe`, and blob injection through `postject`. Then the PE
header is patched: `OpenSTV.exe` gets the GUI subsystem (2, no console),
`OpenSTV-cli.exe` gets the console subsystem (3). The warning
`The signature seems corrupted!` is expected: `postject` overwrites bytes of the
copied `node.exe`, so Microsoft's signature becomes invalid; the produced exe
must be signed separately.

## Layout

```
openstv/
  README.md        — project description (Russian)
  README.en.md     — project description (English)
  CHANGELOG.md     — changelog (Russian)
  CHANGELOG.en.md  — changelog (English)
  notes/           — SOR format, build, protocols, limitations
  exporter/        — parser, exporter and exe build
    cli.mjs        — CLI: gui / inspect / export / csv / transform / detect
    build.mjs      — builds dist/OpenSTV.exe and dist/OpenSTV-cli.exe (SEA)
    build-host.mjs — SEA build host check (Windows, Node 24.x)
    src/auth.mjs   — constant-time API token comparison
    src/core.mjs   — shared logic: scanning, reports, transform, detect
    src/autodetect.mjs — event detection on a reflectogram (thresholds, SOR table)
    src/gui.mjs    — local web interface (HTTP routes)
    src/page.mjs   — built-in interface page (HTML/CSS/JS)
    src/i18n.mjs   — ru/en dictionaries and language selection
    src/blocks.mjs — SOR block table and CRC-16
    src/text.mjs   — string field encoding (UTF-8 / cp1251)
    src/events.mjs — event list and geometry editing
    src/paths.mjs  — path allowlist with symbolic link handling
    src/instance.mjs — port and token of the running instance
    src/shell.mjs  — process and dialog launching without a shell
    src/sor.mjs    — SR-4731 v2 parser (Bellcore 2.0) and v1 reading
    src/writer.mjs — SOR metadata editing, Map and CRC rebuild
    src/generator.mjs — new SOR v2 generator (virtual OTDR)
    src/protocol.mjs — HTML FOC-RD-4 / RD-6 / PTE-8 protocols
    src/chartpng.mjs — PNG chart for embedding into Excel
    src/excel.mjs  — xlsx (summary + sheet per trace with a chart)
    src/csv.mjs    — CSV for Excel (;, UTF-8 BOM)
  tests/           — automated tests (node --test tests/*.test.mjs)
    samples.test.mjs — checks real .sor files from fixtures and OPENSTV_SAMPLES
  desktop/         — desktop app (Electron)
    src/main.mjs   — window + local server launch, --cli mode
    src/args.mjs   — --cli / cli and .sor path parsing in the launch arguments
    src/lifecycle.mjs — window loading, renderer crashes, second instance
    build.mjs      — main and cli bundles, win-unpacked and dist/OpenSTV.exe
    build-args.mjs — packaging flags (--package/--win/--linux) by platform
    launcher.mjs   — NSIS launcher build and PE subsystem switch
    launcher/      — NSIS script of the single-file launcher
    app/           — icon.ico; main.cjs is created during the build
    tools/         — icon generation, window snapshot for checks
```

## Development commands

```powershell
# parser and export without building an exe
cd exporter
npm install
# the paths below are examples; substitute your own trace folder
node .\cli.mjs inspect ..\traces\sample.sor
node .\cli.mjs export --out ..\out\report.xlsx ..\traces
node .\cli.mjs transform --out-dir ..\out\t --fiber-start 1 ..\traces
node .\cli.mjs detect --out-dir ..\out\found ..\traces

# standalone exe build (Node.js SEA)
node .\build.mjs

# desktop app (Electron)
cd ..\desktop
npm install
node .\build.mjs            # bundle app/main.cjs
node .\build.mjs --package  # + dist\OpenSTV.exe
```

## Notes

- `notes/05-sor-format.md` — SOR structure from real files, units, CRC.
- `notes/06-openstv-exe.md` — how the standalone exe (Node.js SEA) and the web shell are built.
- `notes/07-openstv-desktop.md` — Electron desktop app: architecture and build.
- `notes/08-feature-gaps.md` — OpenSTV capabilities and what could be added.
- `notes/09-tst-format.md` — analysis of the Fluke `.tst` format and conclusions from the sample.
- `notes/10-build-size.md` — comparison of build options by size (Electron, SEA, Tauri, WebView2).
- `notes/11-autodetect.md` — event detection: algorithm, `reflectionHeightDb` vs ORL, metrics and limitations.

## Contributors

| Contributor | Contribution |
|---|---|
| [TigerLD](https://github.com/TigerLD) | project author, task definition, acceptance and maintenance |
| OpenCode Agent (DeepSeek V4.1 Flash Free) | code, automated tests, builds and documentation under the author's guidance |

## License

MIT. See [LICENSE](LICENSE).
