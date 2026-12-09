// Excel export benchmark: peak RSS and file size for a batch of traces.
//
//   node tools/bench-excel.mjs [--traces 3000] [--charts] [--fixture path] [--json]
//
// By default charts are disabled (the "summary and events" batch mode the
// streaming decision was about); --charts measures the full report. The peak
// RSS comes from process.resourceUsage().maxRSS, which the OS tracks for the
// whole process, so it includes the transient PNG buffers as well.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../exporter/src/core.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : true;
}

const traces = Math.max(1, Number(option("--traces", 200)) || 200);
const charts = process.argv.includes("--charts");
const fixture = resolve(String(option("--fixture", join(here, "..", "tests", "fixtures", "small.sor"))));
const json = process.argv.includes("--json");

const { models, errors } = load([fixture]);
if (!models.length) {
  console.error(`cannot read a trace: ${fixture}${errors[0] ? ` (${errors[0].error})` : ""}`);
  process.exit(1);
}
const base = models[0];
// Cloning keeps the benchmark independent of the file system: real batches
// differ in metadata, but the sheet count and the chart rendering cost are the
// same and those dominate the memory footprint.
const batch = Array.from({ length: traces }, (_, i) => ({
  ...structuredClone(base),
  file: `trace-${i + 1}.sor`,
}));

const started = Date.now();
const workbook = await buildWorkbook(batch, { charts, lang: "ru" });
const buffer = await workbook.xlsx.writeBuffer();
const elapsed = Date.now() - started;
const result = {
  traces,
  charts,
  fixture,
  ms: elapsed,
  bytes: buffer.length,
  peakRssBytes: process.resourceUsage().maxRSS * 1024,
  media: Array.isArray(workbook.media) ? workbook.media.length : 0,
};

if (json) {
  console.log(JSON.stringify(result));
} else {
  console.log(
    `${traces} traces, charts ${charts ? "on" : "off"}: ` +
    `${(result.bytes / 1024 / 1024).toFixed(1)} MiB, ` +
    `peak RSS ${(result.peakRssBytes / 1024 / 1024).toFixed(0)} MiB, ` +
    `${(elapsed / 1000).toFixed(1)} s, ${result.media} image(s)`,
  );
}
