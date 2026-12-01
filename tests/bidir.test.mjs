import test from "node:test";
import assert from "node:assert/strict";

import { rankBackCandidates, scoreBackCandidate } from "../exporter/src/bidir.mjs";

const front = {
  path: "C:/traces/cable-fwd.sor",
  cableId: "BN1",
  fiberId: "12",
  wavelengthNm: 1550,
  rangeM: 12000,
  pulseNs: [10],
  timestamp: 1_700_000_000,
};

test("the trace measured from the other end wins", () => {
  const ranked = rankBackCandidates(front, [
    { ...front, path: "C:/traces/cable-rev.sor" },
    { ...front, path: "C:/traces/other.sor", fiberId: "3" },
  ]);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].path, "C:/traces/cable-rev.sor");
  assert.ok(ranked[0].reasons.includes("то же волокно"));
  assert.ok(ranked[0].score >= 40);
});

test("the same file never pairs with itself and weak matches are dropped", () => {
  assert.deepEqual(rankBackCandidates(front, [{ ...front }]), []);
  assert.deepEqual(
    rankBackCandidates(front, [{ path: "C:/traces/random.sor", cableId: "OTHER", fiberId: "99", rangeM: 900 }]),
    [],
  );
});

test("length alone is not enough for automatic pairing", () => {
  const noIds = { ...front, cableId: "", fiberId: "" };
  assert.deepEqual(
    rankBackCandidates(noIds, [{ ...noIds, path: "C:/traces/same-length.sor" }]),
    [],
  );
});

test("a close length and the same wavelength add to the score", () => {
  const same = scoreBackCandidate(front, { ...front, path: "x.sor" });
  const near = scoreBackCandidate(front, { ...front, path: "x.sor", rangeM: 11800 });
  assert.ok(same.score > near.score);
  assert.ok(same.reasons.includes("совпадает длина трассы"));
  assert.ok(near.reasons.includes("близкая длина трассы"));
});
