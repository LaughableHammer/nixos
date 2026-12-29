import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const script = readFileSync(new URL("./pointer.js", import.meta.url), "utf8");
function fixture(subframe = false) {
  const listeners = new Map();
  const timers = [];
  function node(tag) {
    return {
      tag,
      style: {},
      attrs: {},
      children: [],
      animations: [],
      isConnected: false,
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      append(...nodes) {
        this.children.push(...nodes);
        for (const n of nodes) n.isConnected = true;
      },
      attachShadow(options) {
        this.shadowOptions = options;
        return (this.shadow = node("shadow"));
      },
      animate(frames, options) {
        this.animations.push({ frames, options });
      },
      remove() {
        this.removed = true;
      },
    };
  }
  const root = node("html");
  const window = {
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  window.top = subframe ? {} : window;
  const context = vm.createContext({
    window,
    document: {
      documentElement: root,
      createElement: node,
      createElementNS: (_, tag) => node(tag),
    },
    setTimeout: (fn) => timers.push(fn),
  });
  vm.runInContext(script, context);
  return { root, listeners, timers, context };
}

test("visual overlay is isolated, input-transparent, and installed only once", () => {
  const f = fixture();
  const host = f.root.children[0];
  assert.equal(host.attrs["aria-hidden"], "true");
  assert.equal(host.shadowOptions.mode, "closed");
  assert.match(host.style.cssText, /pointer-events:none!important/);
  assert.match(
    host.shadow.children[0].textContent,
    /pointer-events: none !important/,
  );
  vm.runInContext(script, f.context);
  assert.equal(f.root.children.length, 1);
  assert.deepEqual([...f.listeners.keys()], ["pointermove", "pointerdown"]);
});

test("trusted movement places pointer and trusted presses create temporary rings", () => {
  const f = fixture();
  const shadow = f.root.children[0].shadow;
  const pointer = shadow.children[1];
  f.listeners.get("pointermove")({
    isTrusted: true,
    clientX: 100,
    clientY: 200,
  });
  assert.equal(pointer.style.transform, "translate(100px, 200px)");
  f.listeners.get("pointerdown")({
    isTrusted: true,
    clientX: 120,
    clientY: 220,
  });
  const ring = shadow.children[2];
  assert.equal(ring.style.left, "120px");
  assert.equal(ring.animations[0].options.duration, 550);
  f.timers[0]();
  assert.equal(ring.removed, true);
});

test("page-dispatched events do not produce pointer movement or click rings", () => {
  const f = fixture();
  const shadow = f.root.children[0].shadow;
  const fake = { isTrusted: false, clientX: 20, clientY: 30 };
  f.listeners.get("pointermove")(fake);
  f.listeners.get("pointerdown")(fake);
  assert.equal(shadow.children[1].style.transform, undefined);
  assert.equal(shadow.children.length, 2);
});

test("subframes do not install duplicate overlays", () => {
  const f = fixture(true);
  assert.equal(f.root.children.length, 0);
  assert.equal(f.listeners.size, 0);
});
