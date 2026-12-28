import test from "node:test";
import assert from "node:assert/strict";
import {
  faucetURL,
  journeyModel,
  frameSteps,
  frameIllustration,
} from "../src/journey.mjs";
test("faucet prefill sends only a valid public address to the fixed official host", () => {
  const address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const url = new URL(faucetURL(address));
  assert.equal(url.origin, "https://faucet.hegota-devnet-0.ethpandaops.io");
  assert.deepEqual([...url.searchParams], [["address", address]]);
  for (const bad of [
    "https://example.com",
    address + "?key=secret",
    "ghost identity",
    null,
  ])
    assert.throws(() => faucetURL(bad));
});
const funding = "0x0000000000000000000000000000000000001111",
  a = "0x0000000000000000000000000000000000002222",
  b = "0x0000000000000000000000000000000000003333";
const wallet = {
  address: funding,
  mode: 1,
  outputs: [
    { address: a, envelope: {} },
    { address: b, envelope: {} },
  ],
  history: [],
};
test("unfunded and unchecked accounts never become completed payments by browsing", () => {
  const m = journeyModel(wallet);
  assert.equal(m.fundingBalance, null);
  assert.equal(m.receivingBalance, null);
  assert.equal(m.badges[0], "Balance not checked");
  assert.equal(m.badges[4], "No stealth payment submitted");
  assert.equal(m.badges[5], "No stealth receipt yet");
  assert.equal(journeyModel(null).output, null);
});
test("ordinary funding is distinguished from stealth payment evidence and from faucet claims", () => {
  const w = {
    ...wallet,
    history: [{ kind: "transaction", from: funding, to: a, state: "included" }],
  };
  const m = journeyModel(w, { [funding]: "100", [a]: "7" });
  assert.equal(m.badges[0], "Funding balance observed");
  assert.equal(m.badges[2], "Receiving balance observed");
  assert.equal(m.spend, undefined);
  assert.equal(m.badges[5], "No stealth receipt yet");
  assert.ok(!m.badges.join(" ").includes("claimed"));
});
test("unknown, submitted and included stealth outcomes are scoped to the selected receiving account", () => {
  const h = { kind: "stealth", from: a, to: b, state: "unknown" };
  let w = { ...wallet, history: [h] };
  assert.equal(journeyModel(w, {}, a).badges[4], "Outcome unknown");
  assert.equal(
    journeyModel(w, {}, b).badges[4],
    "No stealth payment submitted",
  );
  h.state = "submitted";
  assert.equal(journeyModel(w, {}, a).badges[4], "Submitted; check receipt");
  h.state = "included";
  assert.equal(
    journeyModel(w, {}, a).badges[5],
    "Verified inclusion; not finality",
  );
  h.state = "failed";
  assert.equal(
    journeyModel(w, {}, a).badges[5],
    "Receipt shows a failed payment",
  );
});
test("actual frame display omits deployment when absent and never exports proof bytes", () => {
  const f = frameSteps({
    frames: [
      { mode: 3, data: "private proof bytes" },
      { mode: 1 },
      { mode: 2 },
    ],
  });
  assert.equal(f.length, 3);
  assert.deepEqual(
    f.map((s) => s.kind),
    ["proof", "verify", "execute"],
  );
  assert.ok(!JSON.stringify(f).includes("private proof bytes"));
  assert.equal(frameIllustration(2).length, 5);
  assert.ok(frameIllustration(1).find((s) => s.kind === "create").conditional);
});
