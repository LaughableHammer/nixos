import type {
  Component,
  TuiMouseEvent,
  TuiMouseEventResult,
} from "@earendil-works/pi-tui";

export type BrowserAction = "open" | "stop" | "resume";
export interface BrowserControlsState {
  open: boolean;
  stop: boolean;
  resume: boolean;
}

interface Hit {
  action: BrowserAction;
  x: number;
  y: number;
  width: number;
}

export class BrowserControls implements Component {
  private hits: Hit[] = [];
  private armed?: BrowserAction;
  private disposed = false;

  constructor(
    private state: () => BrowserControlsState,
    private activate: (action: BrowserAction) => void,
    private style: (
      text: string,
      action: BrowserAction,
      enabled: boolean,
    ) => string,
  ) {}

  render(width: number): string[] {
    this.hits = [];
    if (this.disposed) return [];
    const state = this.state();
    const lines: string[] = [];
    let line = "";
    let column = 0;
    const buttons: [BrowserAction, string][] = [
      ["open", "[ Open ]"],
      ["stop", "[ STOP ]"],
      ["resume", "[ Resume ]"],
    ];
    for (const [action, label] of buttons) {
      if (label.length > width) continue;
      if (column && column + 1 + label.length > width) {
        lines.push(line);
        line = "";
        column = 0;
      }
      if (column) {
        line += " ";
        column++;
      }
      this.hits.push({
        action,
        x: column,
        y: lines.length,
        width: label.length,
      });
      line += this.style(label, action, state[action]);
      column += label.length;
    }
    if (line) lines.push(line);
    return lines;
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (
      this.disposed ||
      event.button !== "left" ||
      event.ctrl ||
      event.alt ||
      event.shift ||
      event.type === "wheel" ||
      event.type === "move"
    )
      return;
    const hit = this.hits.find(
      (h) => h.y === event.y && event.x >= h.x && event.x < h.x + h.width,
    );
    if (!hit) {
      if (event.type === "release" || event.type === "click")
        this.armed = undefined;
      return;
    }
    if (event.type === "press") {
      this.armed = this.state()[hit.action] ? hit.action : undefined;
      // Stop on mouse-down: do not wait for a release while the agent is acting.
      if (this.armed === "stop") {
        this.armed = undefined;
        this.activate("stop");
      }
      return { handled: true, render: false };
    }
    if (event.type === "drag") this.armed = undefined;
    if (event.type === "click") {
      const action = this.armed;
      this.armed = undefined;
      if (action === hit.action && this.state()[action]) this.activate(action);
    }
    return { handled: true, render: false };
  }

  invalidate(): void {}
  dispose(): void {
    this.disposed = true;
    this.hits = [];
    this.armed = undefined;
  }
}
