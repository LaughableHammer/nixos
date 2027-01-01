import assert from "node:assert/strict";
import { test } from "node:test";
import { Gate } from "./policy.mjs";

test("stop pauses and invalidates the generation", () => {
  const gate = new Gate();
  const generation = gate.generation;
  gate.check(generation);

  gate.stop();
  assert.equal(gate.paused, true);
  assert.notEqual(gate.generation, generation);
  assert.throws(() => gate.check(generation), /manual Resume/);
  assert.throws(() => gate.check(gate.generation), /manual Resume/);

  gate.paused = false;
  gate.check(gate.generation);
});
