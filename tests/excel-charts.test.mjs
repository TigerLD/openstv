// Charts in the Excel report are optional: a big batch of traces keeps one
// PNG per trace sheet in memory until the workbook is written. Turning the
// charts off must keep every table and make both the file and the peak memory
// smaller. The memory numbers come from separate processes so that the peak of
// one mode cannot hide behind the garbage collector of the other.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { buildWorkbook, CHART_HINT_TRACES } from "../exporter/src/excel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "small.sor");
const bench = join(here, "..", "tools", "bench-excel.mjs");

function model(index) {
  return toModel(parseSor(readFileSync(fixture)), `small-${index}.sor`);
}

test("charts: false keeps the tables and drops the images", async () => {
  const models = [model(1), model(2), model(3)];
  const withCharts = await buildWorkbook(models, { summary: true, lang: "en" });
  const flat = await buildWorkbook(models, { summary: true, lang: "en", charts: false });

  assert.equal(withCharts.media.length, 3, "every trace sheet carries one chart");
  assert.equal(flat.media.length, 0, "no chart is rendered or embedded");
  assert.equal(flat.worksheets.length, withCharts.worksheets.length, "all sheets stay");

  const flatText = [];
  flat.worksheets.forEach((ws) => ws.eachRow((row) => row.eachCell((cell) => flatText.push(String(cell.value ?? "")))));
  assert.ok(flatText.includes("Loss, dB"), "the event table remains");
  assert.ok(flatText.includes("Events"), "the summary keeps its events sheet");

  const traceWithChart = withCharts.worksheets[2];
  const traceFlat = flat.worksheets[2];
  assert.ok(traceFlat.rowCount < traceWithChart.rowCount, "the chart block is gone");
  assert.ok(traceFlat.rowCount > 10, "the trace tables are still there");
});

function runBenchmark(charts) {
  const args = [bench, "--json", "--traces", "200"];
  if (charts) args.push("--charts");
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 180000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const line = result.stdout.trim().split(/\r?\n/).pop();
  return JSON.parse(line);
}

test("200 traces without charts use less memory and a smaller file", () => {
  const flat = runBenchmark(false);
  const rich = runBenchmark(true);
  assert.equal(flat.charts, false);
  assert.equal(flat.media, 0);
  assert.equal(rich.media, 200);
  assert.ok(rich.bytes > flat.bytes, `file: ${rich.bytes} > ${flat.bytes}`);
  assert.ok(
    rich.peakRssBytes > flat.peakRssBytes,
    `peak RSS: ${rich.peakRssBytes} > ${flat.peakRssBytes}`,
  );
});

test("the CLI hints to disable charts for large batches", () => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-cli-hint-"));
  try {
    const cli = join(here, "..", "exporter", "cli.mjs");
    for (let i = 0; i < CHART_HINT_TRACES + 1; i++) {
      copyFileSync(fixture, join(dir, `trace-${i}.sor`));
    }
    const result = spawnSync(
      process.execPath,
      [cli, "export", "--out", join(dir, "report.xlsx"), dir],
      { encoding: "utf8", timeout: 300000 },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stderr, /disable charts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI --no-charts flag reaches the workbook writer", () => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-cli-charts-"));
  try {
    const cli = join(here, "..", "exporter", "cli.mjs");
    const rich = join(dir, "with.xlsx");
    const flat = join(dir, "without.xlsx");
    const first = spawnSync(process.execPath, [cli, "export", "--out", rich, fixture], {
      encoding: "utf8",
      timeout: 120000,
    });
    const second = spawnSync(
      process.execPath,
      [cli, "export", "--no-charts", "--out", flat, fixture],
      { encoding: "utf8", timeout: 120000 },
    );
    assert.equal(first.status, 0, first.stderr || first.stdout);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.ok(statSync(flat).size < statSync(rich).size, "the chart-free workbook is smaller");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
