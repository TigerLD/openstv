// Manual check: an unedited rebuild must be byte-identical.
//   node tests/manual/test-identity.mjs tests/fixtures/small.sor
import { readFileSync } from "node:fs";
import { updateSor } from "../../exporter/src/writer.mjs";

const buf = readFileSync(process.argv[2]);
const same = updateSor(buf, {});
let diffs = 0;
for (let i = 0; i < Math.min(buf.length, same.length); i++) {
  if (buf[i] !== same[i]) {
    if (diffs < 20) console.log(`@0x${i.toString(16)} orig=${buf[i].toString(16)} new=${same[i].toString(16)}`);
    diffs++;
  }
}
console.log("identity bytes equal:", Buffer.compare(buf, same) === 0, same.length, buf.length, "diffs:", diffs);
process.exitCode = Buffer.compare(buf, same) === 0 ? 0 : 1;
