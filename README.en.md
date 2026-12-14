# OpenSTV — OTDR trace viewer and processor

[Русский](README.md) | English

Repository: <https://github.com/TigerLD/openstv>

An open-source viewer and batch processor for OTDR traces in the SOR/Bellcore
format for Windows and Linux (AppImage and deb). It reads the open SOR format,
needs no installation and works without the internet.

OpenSTV is an independent project. It is not affiliated with SORTraceViewer and
contains none of its code, assets, texts or icons. The SOR format is implemented
from the public Telcordia SR-4731 specification and files provided by the user.
Third-party components and their licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## What's new in 1.7.2

- Second-review fixes: computed loss is marked "needs review" when the event
  sum and slope disagree with the instrument summary; "Total loss" comes from
  the model, and the instrument summary is marked stale after an edit.
- SOR writes: `SupParams.other` gets an operation/version mark
  ("modified by OpenSTV 1.7.2, …"); CRC is verified against the re-read file;
  files with no stored CRC and no recalculation say so in the report.
- Reports and CSV: length and window headers follow the selected units; CSV
  marks a simulated/modified trace and a not-recomputed summary and states UTC
  explicitly; report options reach the summary sheets and the span report, and
  "Operator" is hidden by default.
- Large data: the trace is a `Float64Array`, the SVG chart and folder walk no
  longer overflow the stack (checked with 2M points and 200k files), and
  `/api/scan` no longer ships the trace itself.
- API and UI: the logo is validated before upload, Excel errors return 500 and
  close the request, `/api/span` returns report rows, and scanning a drive root
  requires explicit confirmation.
- Tools: the generator writes consistent distance fields (round-trip ±0.1%);
  Excel sheet names fit Excel's 31 UTF-16 units (emoji and CJK are never
  split); `relayoutEvents` updates every
  neighbour reference; value flags without a value and malformed dates are
  errors instead of silent defaults.
- The Windows launcher forwards the child CLI's stdout/stderr and exit code
  (without `cmd.exe`); one version source, `LICENSE` and
  `THIRD-PARTY-NOTICES.md` in the package; the anonymizer clears `fiberId`,
  `SupParams.other` and `cableCodeFiberType`.

## What's new in 1.7.1

- Interface settings and custom registry entries live in profile files
  (`openstv-settings.json`, `openstv-registries.json`) and survive a restart,
  a different port and a reinstall; old localStorage keys are migrated once
  and removed.
- The launcher update removes only version-named folders such as `1.6.0`;
  service folders `data`, `profile` and "keep the previous version" are left
  alone.
- Independent-review fixes: deleting an event really removes it from the file;
  a bidirectional average is not replaced by zero, and an incomplete computed
  total is marked as such.
- Edit results never overwrite existing files: a clash gets `_2`, `_3`, a
  symlink target is refused, and text in loss, reflection or slope fields
  returns a clear 400 error.
- Command line: `inspect` prints “—” for the 32700/32767 sentinels,
  `--key=value` and the `--` separator are supported, and the port and token
  files are owner-only.
- Compatibility and speed: CRC-16 uses a lookup table, scanning a huge folder
  no longer overflows the stack, both bundles target node22, and CI runs ESLint.
- The distance formula is verified against the declared vendor ranges; reports
  and protocols name the refractive index used and remind about fibre slack in
  ducts.

## What's new in 1.7.0

- Trace navigator: an overview strip of the whole reflectogram with a viewport
  window now sits under the chart. Drag the window to pan, use the wheel to
  zoom, double-click to reset; A/B cursors are shown on the strip. The old
  mini-overview in the chart corner is gone.
- Chart screenshot: the `PNG` button in the viewer header saves the current
  view (zoom and units included) as a PNG at double resolution.
- Length units: a "Kilometres / Metres" switch in settings changes the X axis,
  the event table, parameters, the cursor readout and Excel/print reports.
  SOR data and the edit fields stay in metres/kilometres.
- OTDR and cable registries (`Tools → Registries…`): built-in instrument and
  generic fibre presets, your own entries in the application profile
  (`openstv-registries.json` in the state folder), JSON import and export.
  Picking an instrument fills in the wavelength and IOR;
  picking a cable fills in the brand, fibre type and 1310/1550 nm attenuation
  when creating a trace, in batch transforms and in fibre link protocols.
- Excel charts can be turned off: the "Charts in the report" checkbox in the
  report dialog or `--no-charts` on the command line. Tables, events and the
  summary stay, while the file and peak memory get noticeably smaller; for
  batches over 500 traces both the interface and the CLI hint at it.
- Old versions after an update: the launcher deletes the folders of other
  versions in `%LOCALAPPDATA%\OpenSTV\` after a successful unpack. Only folders
  named like a version (`1.6.0`) are removed; service folders (`data`,
  `profile`) and loose files next to them stay. The "keep the previous version"
  setting preserves versions too; a folder of a running instance is left alone.

## What's new in 1.6.0

- SOR CRC: four instrument behaviours are recognized. In addition to
  CCITT-FALSE (Noyes and anonymized traces) and XMODEM (Anritsu), there is the
  EXFO variant (init `0x2226` over the bytes up to the `Cksum` block) and
  "CRC not written" (FiberCloud FC3200, field `0x0000`). An unknown vendor CRC
  (Optix) is reported as "not confirmed", never as damage.
- Structural integrity: bytes after the last block and a DataPts/FxdParams
  point-count mismatch are warnings; truncation and a broken block layout are
  damage.
- Editing keeps the source CRC variant. For instruments that never write a
  CRC the field stays zero unless "fill in a CRC for instruments that never
  write one" is enabled in settings (CLI: `--recalc-crc`).

## What's new in 1.5.1

- Linux MIME: `/usr/share/mime/packages/openstv.xml` now has a single
  `application/x-sor` block with a single `*.sor` glob. Glob matching is
  case-insensitive, so `*.SOR` is no longer duplicated.
- A single `fileAssociations` entry (`ext: "sor"`); the `.desktop` entry has
  exactly one `MimeType=application/x-sor;` line. CI checks that the XML has
  one block and one glob, and that `application/x-sor` appears exactly once in
  the `.desktop` entry.

## What's new in 1.5.0

- One main release — `OpenSTV-1.5.0-win64.exe` for Windows (Electron) and
  AppImage/deb for Linux. Separate browser and command-line builds are no
  longer published: the command line ships inside the main executable
  (`OpenSTV.exe --cli ...`), and the browser shell can be built manually when
  needed.
- `OpenSTV.exe --cli ...` and the short form `OpenSTV.exe cli ...` run
  `inspect`, `export`, `csv`, `transform` and `gui` with the same output and
  exit code as the former `OpenSTV-cli.exe`. A small `cli.cjs` runs inside
  Electron in Node.js mode, so no window is opened.
- Linux: deb and AppImage now contain `/usr/share/mime/packages/openstv.xml`
  with type `application/x-sor` and a single `*.sor` glob (glob matching is
  case-insensitive); the `.desktop` entry gets `MimeType=application/x-sor;`
  and `Categories=Utility;Science;`.
  CI unpacks both packages, checks the files and runs
  `update-mime-database` + `xdg-mime query filetype` for `.sor` and `.SOR`.
- README no longer promises double-click opening of `.sor` until that check
  passes in CI.

## What's new in 1.4.0

- English interface and reports. The "Язык / Language" switch in the settings
  changes the language of the window, menus, buttons, dialogs, messages, Excel,
  CSV, FOC protocols and printing. The choice is saved in
  `%APPDATA%\OpenSTV\run\openstv.lang`.
- On the first run the language follows the system: Russian Windows gives
  Russian, anything else gives English. Russian remains the primary language;
  English is enabled manually or on a non-Russian system.
- Two project descriptions: `README.md` (Russian) and `README.en.md` (English).
- The command line and its help remain in Russian.

## What's new in 1.3.6

- The attenuation verdict no longer depends on the `endEventLoss` setting:
  both the lower bound (without end-event loss) and the upper bound (with it)
  are computed. If the lower bound is above the norm the result is "fail"; if
  the upper bound is at or below the norm it is "pass"; if the norm falls
  between the bounds it is "check required". The protocol prints both bounds
  and the reason for the verdict.
- Public SOR v1 samples (pyOTDR, GPL-3.0) are downloaded on CI, so the v1
  reading tests run on Windows and Linux instead of being skipped.
- Linux: AppImage and deb builds (`node desktop/build.mjs --linux`), the package
  includes a `.desktop` entry with `MimeType=application/x-sor` and an icon.
  File and folder dialogs use the Electron `dialog`, "open folder" uses
  `xdg-open`, and a private directory is created when `XDG_RUNTIME_DIR` is
  missing. AppImage needs FUSE 2 (`libfuse2`/`libfuse2t64`); Ubuntu 24.04 may
  need `--no-sandbox` (see the Linux section).
- The local API validates paths fail-closed: dangling and cyclic symlinks, as
  well as a path through a regular file, are not allowed. Reports (Excel, CSV,
  HTML, SOR) are created exclusively (`wx`) and never overwrite an existing
  file: on a name clash `_2`, `_3`, … is appended; a symlink target is refused
  and nothing is written outside the allowed folder.
- The value `32767` (`i16` saturation) in event loss and slope is treated as
  "not set" together with `32700`; an incomplete row in a block is no longer
  lost silently — it is reported in the parse `warnings`.

## What's new in 1.3.5

- SOR v1 (Bellcore 1.0) reading. pyOTDR samples (GPL-3.0) are not shipped;
  writing is still v2 only, and files without a block table are rejected.
- Undefined instrument values no longer look like zeros: `32700` in event loss
  and slope and an empty zero summary are shown as a dash, and the total is
  computed from events with a source note.
- The slope in an event refers to the following section; the section loss
  calculation in reports has been fixed. Generated traces get a start connector
  at 0 m.
- End-event loss is printed on a separate line. Including it in the total is
  controlled by the `endEventLoss` setting (`include` / `exclude`); without it
  the verdict is "check required".
- The distance formula without division by 2 is confirmed indirectly by the
  instrument field `acquisitionRangeDistance`; final verification is done with
  a coil of known length.
- Verification on real anonymized traces: CRC, point count, spacing and events.

## What's new in 1.3.4

- A→B span report: events A and B are set by number, type, distance with a
  tolerance or a range.
- Bidirectional mode: the reverse trace is selected automatically by cable,
  fibre, wavelength and trace length.
- An "Events" sheet with all events of the selected traces is added to the
  combined Excel workbook.
- Files and folders can be dragged into the Electron window (the window was
  verified by launching it; the drop itself needs a separate manual check).
- Pulse and averaging can be changed in batch; the name template understands
  `{EXT}` (`.SOR`).
- Settings: chart grid and event numbers.
- The build no longer contains hard-coded absolute paths; `makensis` is looked
  up through `NSIS`, the cache, `PATH` and the standard folder.

### Fixes after the audit

- Fibre length is taken from the end event rather than the data window length;
  attenuation is computed with section slopes, and reports show the instrument
  and calculated values with their source.
- Simulated traces are marked with a "SIMULATED TRACE" banner; edits are
  appended to `SupParams.other` while preserving the original text.
- PowerShell dialogs work asynchronously; typographic quotes are escaped.
- The allowlist for a drive root has been fixed; the folder input policy is
  described above.
- The PNG chart is built from the min/max of each column; the last point and
  event numbers are not lost.
- After editing event loss, reports and the table state that the instrument
  summary has not been recalculated.
- README no longer contains machine-specific paths, examples are marked as
  examples.
- Format hypotheses (distance formula, `N` repeats, DataPts scale, the second
  range field, Exfo/Viavi/Yokogawa types) are noted in
  `notes/05-sor-format.md`; a coil check with tolerance has been added.

## Download

Ready-to-use files are in [Releases](https://github.com/TigerLD/openstv/releases/latest):

| File | Purpose |
|---|---|
| `OpenSTV-1.7.2-win64.exe` | desktop app with its own Windows window (the only variant) |
| `OpenSTV-1.7.2.AppImage` | Linux: the same app without installation (needs FUSE 2) |
| `openstv-desktop_1.7.2_amd64.deb` | Linux: package for Debian/Ubuntu |

There are no separate `*-browser.exe` or `*-cli.exe` files in the release any
more. The command line is available in the main file:
`OpenSTV.exe --cli inspect/export/csv/transform`. The browser shell and the
standalone SEA build can be built manually (`exporter/build.mjs`) and are not
part of the release.

Nothing needs to be installed. On the first run the desktop version unpacks
into `%LOCALAPPDATA%\OpenSTV\1.7.2`; subsequent launches are instant.
The files are unsigned, so Windows SmartScreen may show a warning.

## Features

Statuses: **[x]** — verified by a test or by running, **[~]** — implemented
without an automated test, **[ ]** — not implemented.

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
  `inspect`, `export`, `csv`, `transform`, `gui`; output and exit code verified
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
- [x] Trimming by A/B cursors and noise reduction of a section — API tests
- [x] A→B span report and FOC-RD-4 / RD-6 / PTE-8 protocols (HTML templates;
  the attenuation norm is set manually) — API tests
- [x] New trace generator (virtual OTDR, SOR v2) — `tests/generator.test.mjs`
- [x] Bidirectional mode: manual selection and automatic reverse-trace
  matching — API test; visual chart editing — API test
- [~] Dragging files and folders into the Electron window (`webUtils`): folder
  expansion and the API are covered by a test, the window itself has not been
  checked manually; the combined Excel events sheet — test
- [ ] Automatic event detection on a trace (needs an agreed algorithm and
  thresholds)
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

SHA-256 checksums of the 1.7.2 build:

| File | Size | SHA-256 |
|---|---|---|
| `OpenSTV-1.7.2-win64.exe` | 112 494 950 | `963BCF2D1C87C7EBC6D85C0416BD2CACBBC1787CE119FEBEC5285FF5B70D4FD8` |
| `OpenSTV-1.7.2.AppImage` | 101 354 762 | `156FF65208C8018ADD437F0003E6EF5CA62C97AD0E5B22115403C5E559BFE202` |
| `openstv-desktop_1.7.2_amd64.deb` | 102 008 080 | `2EEEF05B1D3DB1B300877E2F30B88F17E7181EC3879F3095BAB338D303E911FC` |

### Desktop app (Electron)

```powershell
& "<repository folder>\desktop\dist\OpenSTV.exe"
```

A double click opens the program's own window: its own taskbar icon, no address
bar or tabs, no application menu. Inside is the same local interface
(`127.0.0.1`, random port) and the same SOR parsing code as in the other
variants.

The file is a thin NSIS launcher: on the first run it shows progress and unpacks
the program into `%LOCALAPPDATA%\OpenSTV\<version>` (a few seconds, ~300 MB),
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
  a browser does not expose the file path);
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

`build.mjs` performs four steps: an esbuild bundle of `cli.mjs` into CommonJS,
`node --experimental-sea-config` (blob), a copy of `node.exe`, and blob
injection through `postject`. Then the PE header is patched: `OpenSTV.exe` gets
the GUI subsystem (2, no console), `OpenSTV-cli.exe` gets the console subsystem
(3). The warning `The signature seems corrupted!` is expected — Microsoft's
signature on the copied `node.exe` is invalid after injection.

## Layout

```
openstv/
  README.md        — project description (Russian)
  README.en.md     — project description (English)
  notes/           — SOR format, build, protocols, limitations
  exporter/        — parser, exporter and exe build
    cli.mjs        — CLI: gui / inspect / export / csv / transform
    build.mjs      — builds dist/OpenSTV.exe and dist/OpenSTV-cli.exe (SEA)
    src/core.mjs   — shared logic: scanning, reports, transform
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
    build.mjs      — main and cli bundles, win-unpacked and dist/OpenSTV.exe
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

## Contributors

| Contributor | Contribution |
|---|---|
| [TigerLD](https://github.com/TigerLD) | project author, task definition, acceptance and maintenance |
| OpenCode Agent (DeepSeek V4.1 Flash Free) | code, automated tests, builds and documentation under the author's guidance |

## License

MIT. See [LICENSE](LICENSE).
