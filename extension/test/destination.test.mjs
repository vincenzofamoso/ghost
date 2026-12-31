import test from "node:test";
import assert from "node:assert/strict";
import { checkDestination, recentDestinations } from "../src/destination.mjs";

const FUND = "0x1111111111111111111111111111111111111111";
const FRIEND = "0x52908400098527886E0F7030069857D2E4169EE7"; // EIP-55 vector
const wallet = {
  address: FUND,
  outputs: [{ address: "0x2222222222222222222222222222222222222222" }],
  labels: { [FRIEND.toLowerCase()]: "Alice" },
  history: [
    { to: FRIEND },
    { to: "0x3333333333333333333333333333333333333333" },
    { to: FRIEND },
  ],
};

test("rejects malformed and checksum-broken addresses", () => {
  assert.equal(checkDestination("", wallet).level, "empty");
  assert.equal(checkDestination("0x1234", wallet).level, "error");
  assert.equal(checkDestination("vitalik.eth", wallet).level, "error");
  const broken = FRIEND.slice(0, -1) + "e"; // flip the case of the last letter
  assert.equal(checkDestination(broken, wallet).level, "error");
  assert.match(checkDestination(broken, wallet).text, /checksum/);
  // all-lowercase has no checksum to compare and is accepted
  assert.equal(checkDestination(FRIEND.toLowerCase(), wallet).level, "ok");
});

test("names known addresses and refuses sending to self", () => {
  assert.equal(checkDestination(FUND, wallet, FUND).level, "error");
  const r = checkDestination(FRIEND, wallet, FUND);
  assert.equal(r.level, "ok");
  assert.match(r.text, /Alice/);
  assert.match(
    checkDestination("0x2222222222222222222222222222222222222222", wallet).text,
    /receiving account/,
  );
});

test("warns about look-alike (poisoned) addresses", () => {
  const fake = "0x5290" + "0".repeat(32) + "9ee7";
  const r = checkDestination(fake, wallet, FUND);
  assert.equal(r.level, "warn");
  assert.match(r.text, /Alice/);
  assert.match(r.text, /poisoning/);
  assert.equal(checkDestination("0x" + "4".repeat(40), wallet).level, "info");
});

test("recent destinations are unique, newest first and skip the sender", () => {
  const r = recentDestinations(wallet, FUND);
  assert.deepEqual(
    r.map((x) => x.label),
    ["Alice", ""],
  );
  assert.equal(r[0].address, FRIEND);
  assert.equal(recentDestinations({ history: [{ to: FUND }] }, FUND).length, 0);
});
