import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const S = createRequire(import.meta.url)("../../public/options/scopes.js");
const reps = [{ scopes: ["#sco", "#fif"] }, { scopes: ["#sco"] }, { scopes: [] }];
const field = (v) => ({ load: async () => () => v });

test("scopes are busiest first, with covered but unused ones kept and unscoped last", () => {
  assert.deepStrictEqual(S.list(reps, ["#abe", "#sco"]), [{ name: "#sco", count: 2 }, { name: "#fif", count: 1 }, { name: "#abe", count: 0 }, { name: "unscoped", count: 1 }]);
});

test("nothing ticked shows every repeater", () => {
  assert.strictEqual(reps.filter((r) => S.matches(r, new Set())).length, 3);
});

test("a repeater shows if it carries any ticked scope", () => {
  assert.deepStrictEqual(reps.map((r) => S.matches(r, new Set(["#fif", "#abe"]))), [true, false, false]);
  assert.deepStrictEqual(reps.map((r) => S.matches(r, new Set(["unscoped"]))), [false, false, true]);
});

test("coverage added together keeps the strongest, and 0 dB is still coverage", async () => {
  const best = async (...v) => (await S.together(v.map(field)).load({}))(0, 0);
  assert.strictEqual(await best(3, 9, null), 9);
  assert.strictEqual(await best(null, 0), 0);
  assert.strictEqual(await best(null, null), null);
  assert.strictEqual(await best(), null);
});
