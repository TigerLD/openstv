# OpenSTV changelog

[Русский](CHANGELOG.md) | English

Newest versions come first. Build files and full release notes are in
[Releases](https://github.com/TigerLD/openstv/releases). What the current
version can do is described in [README.en.md](README.en.md).

## 1.8.1

### Event auto-detection

- The detector no longer mistakes noise spikes for events: the signal is the
  longest continuous run above the noise floor, and peaks and steps are looked
  for only inside it, dropping the tail after the far end. On real fixtures,
  instead of 73–86 false events it finds a handful of events, and writing no
  longer goes out of the SOR field ranges.
- The far end is placed only at a sustained drop into the noise. When the
  record ends while the signal is still present, no end is created and a
  warning "end of record, not the fibre end" is reported (`truncated: true`).
- The reflection estimate is stored in `reflectionHeightDb`, the peak height
  over the wide trend (`base[i] − trend[i]`). It is not the instrument's ORL:
  the height depends on the pulse and the receiver and saturates on strong
  peaks, so detected reflections keep `reflectionLossDb` empty (`null`) and it
  is never compared with instrument thresholds. The only exception is the
  far-end marker: `reflectionLossDb = −45` dB with `reflectionPlaceholder =
  true`.
- Slope estimates outside the physical range (> 10 dB/km) are dropped with a
  warning. SOR fields are validated before writing (`SorError` with the field
  name and range); `/api/event` answers 400 with a clear message instead of a
  `RangeError`.
- Detection is now linear: 200k points in under 2 s, 1M in under 10 s (was
  14.4 s for 200k).
- The result is marked in `SupParams.other`: "autodetect OpenSTV <version>,
  op=detect, <parameters>". The protocol, Excel and CSV carry the block "Events
  were found automatically and require an operator's review", and the verdict
  is always "needs review".
- The feature is experimental: it stays hidden until "Experimental features"
  is enabled in settings, and turning it on shows a warning. Honest metrics on
  39 real files (38 with events): 8% recall (19 of 242 instrument events), 13%
  precision (19 of 150 detected), median loss error on matched events 0.505 dB;
  the far end matched the instrument on none of the 33 comparable files (median
  offset 422 m). Through the API, 31 of 39 files were written successfully.
  Until the quality improves, the result must not be used for acceptance
  without an operator's review.

### Reports and SOR

- Excel: the span column is now "Span loss per km" (it includes splice losses),
  and a note was added to the header.
- Excel: when there is no instrument summary, it prints "no summary written by
  the instrument" instead of "instrument, unedited".
- EN reports: the "modified by OpenSTV" prefix is translated; the EN mark no
  longer contains Cyrillic.
- `report.comment=false` hides comments on the "Events" sheet as well.
- An empty Cksum block (`size 0`) is read and rebuilt instead of failing with
  "Cksum block is shorter than its name".
- Numbers: `-0.000` prints as `0.000`, zero end-event loss is not replaced by a
  dash, and the event type in the span header is translated.
- Excel: the row limit (1,048,576) is checked before writing, with a clear
  error.
- `cableAttenuation` returns `null` for 1625 nm instead of the 1550 nm value.
- `readTraceData` accepts `n2 ≠ n`; `parseRegistries` rejects a bare JSON array
  and accepts only `{kind, entries}` or the envelope.

### Interface, API and build

- Scanning a drive root from the interface: on a 400 `confirmRoot` the UI asks
  for confirmation and retries with `confirmRoot: true`; dragging a file out of
  a drive root needs a separate confirmation.
- Unreadable folders during a scan are reported as warnings in the CLI and GUI
  instead of being lost.
- `revealPath`/`openUrl` report launch failures; `/api/reveal` answers 400 when
  the file manager did not open.
- The `cli` alias works in the Electron build (`--cli`/`cli`), not only in the
  NSIS launcher.
- The SEA build requires Windows and Node 24.x; `desktop/build.mjs` packages
  only with explicit `--package`/`--win`/`--linux`.
- The EN page is translated segment by segment instead of a global substring
  replacement.
- The state directory and the port/token files are created with 0700/0600
  permissions; the `XDG_RUNTIME_DIR` fallback checks the owner and the type of
  the directory.
- Lint passes from the repository root and from `exporter` (CommonJS files are
  linted too).

### Tests and documentation

- Regex checks of source text were replaced by behavioural tests: the API
  token, the Electron window lifecycle, the launcher build, the CI workflow and
  the NSIS launcher (metacharacters, the `cli` alias).
- The CDP test covers three scenarios: scan → open a trace → auto-detect →
  export.
- Detection is tested on real fixtures; SOR range checks, the time budget and
  reports gained tests.
- README, CHANGELOG, `desktop/README.txt` and `notes` were updated: detection
  is experimental, the honest metrics are stated, `reflectionHeightDb` is
  documented, and the unpacked build size is corrected.

## 1.8.0

- Event auto-detection on a reflectogram: the "Auto-detect" button in the event
  table, the `detect` action of `POST /api/event` and the `detect` CLI command
  replace the table with the events found on the trace (splices, reflections,
  the far end) and write a copy named `<name>_events.sor`. The source file is
  never modified.
- The algorithm follows the order in which an operator reads a trace: the noise
  floor from the lowest stable level (median and MAD), the signal as 6 dB above
  it, loss steps as the difference of the medians before and after a point at 6σ
  significance and from 0.05 dB, reflections as peaks 1.5 dB above the trend.
  The far-end definition and the reflection estimate were reworked in 1.8.1
  (see above).
- Thresholds are configurable: `--min-loss`, `--min-reflection`,
  `--noise-margin`, `--step-sigma`, `--min-spacing` in the CLI and an `options`
  object in the API.

## 1.7.2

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

## 1.7.1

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

## 1.7.0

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

## 1.6.0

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

## 1.5.1

- Linux MIME: `/usr/share/mime/packages/openstv.xml` now has a single
  `application/x-sor` block with a single `*.sor` glob. Glob matching is
  case-insensitive, so `*.SOR` is no longer duplicated.
- A single `fileAssociations` entry (`ext: "sor"`); the `.desktop` entry has
  exactly one `MimeType=application/x-sor;` line. CI checks that the XML has
  one block and one glob, and that `application/x-sor` appears exactly once in
  the `.desktop` entry.

## 1.5.0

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

## 1.4.0

- English interface and reports. The "Язык / Language" switch in the settings
  changes the language of the window, menus, buttons, dialogs, messages, Excel,
  CSV, FOC protocols and printing. The choice is saved in
  `%APPDATA%\OpenSTV\run\openstv.lang`.
- On the first run the language follows the system: Russian Windows gives
  Russian, anything else gives English. Russian remains the primary language;
  English is enabled manually or on a non-Russian system.
- Two project descriptions: `README.md` (Russian) and `README.en.md` (English).
- The command line and its help remain in Russian.

## 1.3.6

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

## 1.3.5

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

## 1.3.4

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
