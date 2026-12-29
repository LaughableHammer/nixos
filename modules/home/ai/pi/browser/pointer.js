(() => {
  if (window.top !== window || window[Symbol.for("pi.browser.pointer")]) return;
  window[Symbol.for("pi.browser.pointer")] = true;

  // Closed shadow DOM keeps styling isolated; the overlay never handles input,
  // reads fields, or exposes an automation API to the page or the model.
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host, * { pointer-events: none !important; }
    .pointer { position: fixed; left: 0; top: 0; width: 18px; height: 24px;
      display: none; filter: drop-shadow(0 1px 2px #000b); }
    .ring { position: fixed; width: 28px; height: 28px; margin: -14px;
      border: 3px solid #ffb454; border-radius: 50%; box-sizing: border-box; }
  `;
  const pointer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  pointer.setAttribute("class", "pointer");
  pointer.setAttribute("viewBox", "0 0 18 24");
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrow.setAttribute("d", "M1 1 L1 19 L6 15 L10 23 L14 21 L10 13 L17 13 Z");
  arrow.setAttribute("fill", "#58d8ff");
  arrow.setAttribute("stroke", "#10202a");
  arrow.setAttribute("stroke-width", "1.5");
  pointer.append(arrow);
  shadow.append(style, pointer);

  function mount() {
    if (document.documentElement && !host.isConnected)
      document.documentElement.append(host);
  }
  function move(event) {
    if (!event.isTrusted) return;
    mount();
    pointer.style.display = "block";
    pointer.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
  }
  window.addEventListener("pointermove", move, {
    capture: true,
    passive: true,
  });
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isTrusted) return;
      move(event);
      const ring = document.createElement("div");
      ring.className = "ring";
      ring.style.left = `${event.clientX}px`;
      ring.style.top = `${event.clientY}px`;
      shadow.append(ring);
      ring.animate(
        [
          { transform: "scale(0.4)", opacity: 1 },
          { transform: "scale(1.8)", opacity: 0 },
        ],
        { duration: 550, easing: "ease-out", fill: "forwards" },
      );
      setTimeout(() => ring.remove(), 600);
    },
    { capture: true, passive: true },
  );
  mount();
})();
