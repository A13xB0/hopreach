import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const { running } = createRequire(import.meta.url)("../../public/map/progress.js");
const at = "2026-12-31T12:00:00Z", now = Date.parse(at) + 60_000;

test("a run counts only while it is moving", () => {
  assert.ok(running({ stage: "computing", updated_at: at }, now));
  assert.ok(!running({ stage: "computing", updated_at: at }, now + 3_600_000));
  assert.ok(!running({ stage: "done", updated_at: at }, now) && !running(null, now));
});
