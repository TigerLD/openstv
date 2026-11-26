// Manual check: parse files and print a compact summary.
//   node tests/manual/check.mjs tests/fixtures/small.sor
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseSor, summarize } from "../../exporter/src/sor.mjs";

for (const file of process.argv.slice(2)) {
  const sor = parseSor(readFileSync(file));
  const s = summarize(sor, basename(file));
  console.log("=".repeat(72));
  console.log(JSON.stringify({ ...s, eventList: undefined }, null, 2));
  console.table(s.eventList);
  console.log("checksum:", s.checksum);
}
