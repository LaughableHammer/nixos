import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const output = mkdtempSync(join(tmpdir(), "pi-browser-controls-test-"));
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync("tsc", [
  fileURLToPath(new URL("../extensions/browser/controls.ts", import.meta.url)),
  "--outDir",
  output,
  "--module",
  "commonjs",
  "--target",
  "ES2022",
  "--noCheck",
]);
const { BrowserControls } = createRequire(import.meta.url)(
  join(output, "controls.js"),
);

function fixture(width = 80) {
  const state = { open: true, stop: true, resume: false };
  const actions = [];
  const controls = new BrowserControls(
    () => state,
    (action) => actions.push(action),
    (text) => text,
  );
  const lines = controls.render(width);
  const mouse = (type, x, y = 0, extra = {}) =>
    controls.handleMouse({
      type,
      x,
      y,
      button: "left",
      shift: false,
      alt: false,
      ctrl: false,
      screenX: x,
      screenY: y,
      width,
      height: lines.length,
      ...extra,
    });
  const click = (x, y = 0) => {
    mouse("press", x, y);
    mouse("release", x, y);
    mouse("click", x, y);
  };
  return { state, actions, controls, lines, mouse, click };
}

test("Open clicks once; Stop fires immediately on press and not again on click", () => {
  const f = fixture();
  assert.deepEqual(f.lines, ["[ Open ] [ STOP ] [ Resume ]"]);
  f.click(2);
  assert.deepEqual(f.actions, ["open"]);
  f.mouse("press", 11);
  assert.deepEqual(f.actions, ["open", "stop"]);
  f.mouse("release", 11);
  f.mouse("click", 11);
  assert.deepEqual(f.actions, ["open", "stop"]);
});

test("Resume is disabled until paused and rechecks state on activation", () => {
  const f = fixture();
  f.click(20);
  assert.deepEqual(f.actions, []);
  f.state.resume = true;
  f.mouse("press", 20);
  f.state.resume = false;
  f.mouse("release", 20);
  f.mouse("click", 20);
  assert.deepEqual(f.actions, []);
  f.state.resume = true;
  f.click(20);
  assert.deepEqual(f.actions, ["resume"]);
});

test("resize wraps hit regions and excludes gaps and clipped buttons", () => {
  const f = fixture(10);
  assert.deepEqual(f.lines, ["[ Open ]", "[ STOP ]", "[ Resume ]"]);
  f.click(2, 1);
  assert.deepEqual(f.actions, ["stop"]);
  f.click(9, 1);
  assert.deepEqual(f.actions, ["stop"]);
  assert.deepEqual(f.controls.render(7), []);
  f.click(2, 1);
  assert.deepEqual(f.actions, ["stop"]);
});

test("drag, modifiers, non-left input and wheel do not activate controls", () => {
  const f = fixture();
  f.mouse("press", 2);
  f.mouse("drag", 3);
  f.mouse("release", 2);
  f.mouse("click", 2);
  for (const extra of [
    { ctrl: true },
    { shift: true },
    { alt: true },
    { button: "right" },
  ]) {
    f.mouse("press", 11, 0, extra);
    f.mouse("click", 11, 0, extra);
  }
  assert.equal(f.mouse("wheel", 11), undefined);
  assert.deepEqual(f.actions, []);
});

test("disposed widgets cannot trigger stale actions", () => {
  const f = fixture();
  f.mouse("press", 2);
  f.controls.dispose();
  f.mouse("release", 2);
  f.mouse("click", 2);
  f.mouse("press", 11);
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.controls.render(80), []);
});
