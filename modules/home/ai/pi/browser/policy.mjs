/**
 * Origin policy for the sandboxed browser.
 *
 * Lives in the container so the host wrapper cannot widen it by accident. A
 * browser session is a disposable profile: approving an origin only lasts until
 * the browser is closed.
 */

/** Normalise an HTTP(S) URL to the origin the model is allowed to act on. */
export function origin(raw) {
  const url = new URL(String(raw));
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only HTTP(S) pages are permitted");
  }
  if (url.username || url.password) {
    throw new Error("Credentials in URLs are forbidden");
  }
  return url.origin.toLowerCase();
}

export class Gate {
  constructor() {
    this.paused = false;
    this.generation = 0;
    this.approved = new Set();
  }

  /** Revoke every in-flight command and approval. */
  stop() {
    this.paused = true;
    this.generation += 1;
  }

  check(generation) {
    if (this.paused || generation !== this.generation) {
      throw new Error("Browser stopped; manual Resume required");
    }
  }

  permits(url) {
    try {
      return this.approved.has(origin(url));
    } catch {
      return false;
    }
  }

  approve(site) {
    this.approved.add(site);
  }
}
