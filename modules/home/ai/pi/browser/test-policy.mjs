import assert from "node:assert/strict";
import { test } from "node:test";
import { Gate, origin } from "./policy.mjs";

test("origin normalises default ports, case and trailing path", () => {
  assert.equal(origin("https://Example.COM/path?q=1"), "https://example.com");
  assert.equal(origin("https://example.com:443/a"), "https://example.com");
  assert.equal(origin("http://example.com:8080/a"), "http://example.com:8080");
  assert.equal(origin("http://[::1]:3000/x"), "http://[::1]:3000");
});

test("origin rejects non-web schemes and embedded credentials", () => {
  for (const url of [
    "file:///etc/passwd",
    "data:text/html,hi",
    "javascript:alert(1)",
    "chrome://settings",
    "https://user:pass@example.com/",
  ]) {
    assert.throws(() => origin(url));
  }
});

test("only approved origins are permitted", () => {
  const gate = new Gate();
  assert.equal(gate.permits("https://example.com/"), false);
  gate.approve("https://example.com");
  assert.equal(gate.permits("https://example.com/page"), true);
  assert.equal(gate.permits("http://example.com/"), false);
  assert.equal(gate.permits("https://sub.example.com/"), false);
  assert.equal(gate.permits("file:///etc/passwd"), false);
});

test("stop pauses, invalidates generations and keeps approvals", () => {
  const gate = new Gate();
  const generation = gate.generation;
  gate.approve("https://example.com");
  gate.check(generation);

  gate.stop();
  assert.equal(gate.paused, true);
  assert.notEqual(gate.generation, generation);
  assert.throws(() => gate.check(generation), /manual Resume/);
  assert.throws(() => gate.check(gate.generation), /manual Resume/);
  // Approvals are origin facts, not control grants: manual Resume re-enables.
  assert.equal(gate.permits("https://example.com/"), true);

  gate.paused = false;
  gate.check(gate.generation);
});
