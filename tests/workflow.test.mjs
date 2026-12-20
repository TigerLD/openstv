// Checks the CI workflow as a structured document: jobs and their steps, not
// regexes over raw YAML.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const workflowPath = join(repo, ".github", "workflows", "test.yml");

// Extract jobs and their steps from the subset of YAML used by this workflow:
// two-space job keys under `jobs:`, six-space `- step` items, and the rest of
// each step as indented continuation lines.
function parseWorkflow(text) {
  const jobs = {};
  let inJobs = false;
  let job = null;
  let step = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    const jobMatch = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      job = { name: "", steps: [] };
      jobs[jobMatch[1]] = job;
      step = null;
      continue;
    }
    if (!job) continue;
    const stepMatch = /^      - (.*)$/.exec(line);
    if (stepMatch) {
      step = { text: stepMatch[1] };
      job.steps.push(step);
      continue;
    }
    const field = /^    ([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (field) {
      step = null;
      if (field[1] === "name") job.name = field[2];
      continue;
    }
    if (step && /^        /.test(line)) {
      step.text += "\n" + line.slice(8);
    }
  }
  return jobs;
}

const workflow = parseWorkflow(readFileSync(workflowPath, "utf8"));

function stepsOf(jobId) {
  const job = workflow[jobId];
  assert.ok(job, `job ${jobId} is missing`);
  return job.steps;
}

function findStep(steps, needle) {
  const step = steps.find((s) => s.text.includes(needle));
  assert.ok(step, `no step contains ${JSON.stringify(needle)}`);
  return step.text;
}

test("the test job runs lint, fixtures and the checksum check from the download folder", () => {
  const steps = stepsOf("test");
  assert.match(steps[0].text, /uses: actions\/checkout@v4/);
  findStep(steps, "npm ci --prefix exporter");
  findStep(steps, "npm run lint --prefix exporter");
  findStep(steps, "node tests/make-fixtures.mjs");
  findStep(steps, "npm test");
  const checksum = findStep(steps, "sha256sum -c ../fixtures-public.sha256");
  assert.match(checksum, /cd tests\/fixtures-public/);
  assert.match(checksum, /--ignore-missing/);
  assert.ok(existsSync(join(here, "fixtures-public.sha256")));
  // Moderate advisories are reported without failing the build.
  assert.match(findStep(steps, "--audit-level=moderate"), /::warning::/);
});

test("the Linux job builds with --linux and verifies the .sor MIME registration", () => {
  const steps = stepsOf("build-linux");
  findStep(steps, "node desktop/build.mjs --linux");
  const mime = findStep(steps, "check_package");
  assert.match(mime, /application\/x-sor/);
  assert.match(mime, /\*\.sor/);
  findStep(steps, "xdg-mime query filetype");
});

test("the Windows CI job builds the launcher and refuses skipped critical tests", () => {
  const steps = stepsOf("build-windows");
  findStep(steps, "npm ci --prefix desktop");
  findStep(steps, "node desktop/build.mjs --package");
  const cli = findStep(steps, "OpenSTV.exe --cli --help");
  assert.match(cli, /if \(\$code -ne 0\)/);
  assert.match(cli, /if \(\$out -notmatch "OpenSTV"\)/);

  const critical = findStep(steps, "tests/launcher.test.mjs tests/desktop-cdp.test.mjs");
  assert.match(critical, /OPENSTV_CDP/);
  assert.match(critical, /skipped 0/);
  assert.match(critical, /if \(\$LASTEXITCODE -ne 0\)/);
  assert.ok(existsSync(join(here, "desktop-cdp.test.mjs")), "the CDP smoke test exists");
  assert.ok(existsSync(join(here, "launcher.test.mjs")), "the launcher test exists");
});

test("V.3: the Windows job passes metacharacters through the launcher", () => {
  const steps = stepsOf("build-windows");
  const text = findStep(steps, "a & b | c > d < e ^ f % g h i");
  assert.match(text, /\$cable = 'a & b \| c > d < e \^ f % g h i'/);
  // The string is used as a real argument to transform and read back by inspect.
  assert.match(text, /--cli transform .*--cable \$cable/);
  assert.match(text, /--cli inspect/);
  assert.match(text, /-notlike "\*\$cable\*"/);
});
