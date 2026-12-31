import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const P = require("../../public/map/popup.js");
const tools = { esc: (t) => String(t).replace(/</g, "&lt;"), ago: () => "1 hour ago" };

test("only what is known gets a row", () => {
  assert.deepStrictEqual(P.rows({ status: "active", advert_count: 0, public_key: "abcdef0123456789" }), [
    ["Status", "active"],
    ["Adverts heard", 0],
    ["Key", "abcdef012345"],
  ]);
});

test("names from the mesh can't add markup", () => {
  assert.ok(!P.html({ name: "<img>", default_scope: "<b>", public_key: "ab" }, tools).match(/<img>|<b>/));
});
