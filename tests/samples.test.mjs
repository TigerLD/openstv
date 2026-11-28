// Automatic checks on real traces. Fixtures always run; extra files can be
// pointed to with OPENSTV_SAMPLES (a file or a folder, ';'-separated on Windows).
// Every check is an assert: a broken sample fails the test instead of printing
// a line and exiting zero.
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor, SorError, summarize } from "../exporter/src/sor.mjs";
import { readMetadata, updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function collect(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return /\.sor$/i.test(path) ? [path] : [];
  const found = [];
  for (const name of readdirSync(path)) {
    const full = join(path, name);
    if (statSync(full).isDirectory()) found.push(...collect(full));
    else if (/\.sor$/i.test(full)) found.push(full);
  }
  return found;
}

const fixtures = collect(join(here, "fixtures"));
const extra = (process.env.OPENSTV_SAMPLES ?? "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean)
  .flatMap(collect);
const samples = [...new Set([...fixtures, ...extra])];

test(
  "sample traces: parse, identity rebuild and metadata edit",
  { skip: samples.length === 0 ? "нет .sor образцов" : false },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "openstv-samples-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const report = [];
    const stamp = 1735689600;
    const comment = "Проверка записи OpenSTV";

    for (const file of samples) {
      try {
        const buf = readFileSync(file);
        const sor = parseSor(buf);
        const s = summarize(sor, basename(file));
        assert.equal(s.checksum, true, `${file}: CRC`);
        assert.ok(s.points > 0, `${file}: нет точек`);
        assert.ok(s.events >= 0, `${file}: нет списка событий`);

        // Rebuilding an unedited file must not touch a single byte.
        const same = updateSor(buf, {});
        assert.equal(Buffer.compare(buf, same), 0, `${file}: пересборка без правок изменила байты`);

        const edited = updateSor(buf, {
          fiberId: "77",
          cableId: "TEST",
          operator: "Иванов И.И.",
          comment,
          ior: 1.47,
          timestamp: stamp,
        });
        const out = join(dir, `${basename(file)}.edited.sor`);
        writeFileSync(out, edited);
        const after = parseSor(readFileSync(out));
        assert.equal(after.checksum.match, true, `${file}: CRC после правки`);
        assert.equal(after.gen.fiberId, "77");
        assert.equal(after.gen.cableId, "TEST");
        assert.equal(after.gen.operator, "Иванов И.И.");
        assert.equal(after.gen.comment, comment);
        assert.ok(Math.abs(after.fxd.indexOfRefraction - 1.47) < 1e-9);
        assert.equal(after.fxd.timestamp, stamp);

        const meta = readMetadata(edited);
        assert.equal(meta.fiberId, "77");
        assert.equal(meta.cableId, "TEST");
        assert.equal(meta.comment, comment);

        report.push({ file: basename(file), status: "ok", points: s.points, events: s.events, crc: "OK" });
      } catch (e) {
        report.push({ file: basename(file), status: "error", error: e.message });
        if (!(e instanceof SorError)) throw e;
      }
    }

    console.table(report);
    assert.deepEqual(
      report.filter((r) => r.status !== "ok"),
      [],
      "все образцы должны разбираться и пересобираться"
    );
  }
);
