// Manual check: metadata edit round-trip and CRC.
//   node tests/manual/test-writer.mjs tests/fixtures/small.sor
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readMetadata, updateSor } from "../../exporter/src/writer.mjs";
import { parseSor } from "../../exporter/src/sor.mjs";

const buf = readFileSync(process.argv[2]);
const same = updateSor(buf, {});
console.log("identity bytes equal:", Buffer.compare(same, buf) === 0, same.length, buf.length);

const edited = updateSor(buf, {
  fiberId: "77",
  cableId: "TEST",
  operator: "Иванов И.И.",
  comment: "Проверка записи",
  ior: 1.47,
  timestamp: 1735689600,
});

const dir = mkdtempSync(join(tmpdir(), "openstv-manual-"));
try {
  const out = join(dir, "edited.sor");
  writeFileSync(out, edited);
  const sor = parseSor(readFileSync(out));
  console.log({
    fiber: sor.gen.fiberId,
    cable: sor.gen.cableId,
    operator: sor.gen.operator,
    comment: sor.gen.comment,
    ior: sor.fxd.indexOfRefraction,
    date: sor.fxd.date.toISOString(),
    crc: sor.checksum,
    events: sor.events.count,
  });
  console.log("meta:", readMetadata(readFileSync(out)));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
