/**
 * Stop/Resume control for the sandboxed browser.
 *
 * Lives in the container so the host wrapper cannot bypass a stop by accident.
 */

export class Gate {
  constructor() {
    this.paused = false;
    this.generation = 0;
  }

  /** Revoke every in-flight command. */
  stop() {
    this.paused = true;
    this.generation += 1;
  }

  check(generation) {
    if (this.paused || generation !== this.generation) {
      throw new Error("Browser stopped; manual Resume required");
    }
  }
}
