/**
 * Tool surface exposed by the sandboxed browser wrapper.
 *
 * Copied from upstream pi-browser `index.ts` (pinned in `../../browser/default.nix`)
 * for the interaction subset:
 * navigation, observation, input, forms, tabs, screenshots, console, dialogs,
 * mouse and waiting. Evaluation, cookies/web storage, network mocking, routes
 * and file tools are intentionally not exposed (see `../README.md`).
 *
 * The schemas are duplicated here because the upstream entry point registers
 * tools directly against Playwright in the host process; only the container
 * may load that code. Keep names in sync with `browserd.mjs`.
 */
import { Type } from "typebox";

export interface ToolSpec {
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  promptGuidelines?: string[];
}

const APPROVAL_NOTE =
  " A new origin pauses the action until the user approves it.";

export const SPECS: ToolSpec[] = [
  {
    name: "browser_navigate",
    label: "Navigate to URL",
    description: `Navigate to a URL${APPROVAL_NOTE}`,
    parameters: Type.Object({
      url: Type.String({ description: "URL to navigate to" }),
    }),
  },
  {
    name: "browser_navigate_back",
    label: "Go back",
    description: "Go back to the previous page in the history",
    parameters: Type.Object({}),
  },
  {
    name: "browser_reload",
    label: "Reload page",
    description: "Reload the current page",
    parameters: Type.Object({}),
  },
  {
    name: "browser_snapshot",
    label: "Page snapshot",
    description:
      "Capture the accessibility tree of the current page to find element refs for interaction. Do NOT call after every action to confirm results — check the snapshot included in action responses instead. Use selector param to scope to a specific section if the page is large.",
    promptGuidelines: [
      "Call browser_snapshot only when you need to find an element ref to interact with, not to confirm results.",
      "Action tools (browser_click, browser_type, etc.) already include a snapshot in their response — do not call browser_snapshot again afterwards.",
      "If the snapshot is too large, re-call with a selector scoped to the relevant section of the page.",
    ],
    parameters: Type.Object({
      selector: Type.Optional(
        Type.String({ description: "CSS selector for partial snapshot" }),
      ),
    }),
  },
  {
    name: "browser_take_screenshot",
    label: "Take screenshot",
    description:
      "Take a screenshot of the current page. Use browser_snapshot for interactions; use this to visually inspect. The image is returned inline.",
    parameters: Type.Object({
      type: Type.Optional(
        Type.String({ description: "Image format: png or jpeg (default: png)" }),
      ),
      selector: Type.Optional(
        Type.String({ description: "CSS selector of element to screenshot" }),
      ),
      fullPage: Type.Optional(
        Type.Boolean({ description: "Capture the full scrollable page" }),
      ),
    }),
  },
  {
    name: "browser_click",
    label: "Click",
    description: "Click an element on the page",
    parameters: Type.Object({
      ref: Type.Optional(
        Type.String({ description: "Element reference from snapshot" }),
      ),
      selector: Type.Optional(Type.String({ description: "CSS selector" })),
      element: Type.Optional(
        Type.String({ description: "Human-readable element description" }),
      ),
      doubleClick: Type.Optional(
        Type.Boolean({ description: "Double-click instead of single click" }),
      ),
      button: Type.Optional(
        Type.String({ description: "Mouse button: left, right, or middle" }),
      ),
      modifiers: Type.Optional(
        Type.Array(Type.String(), {
          description: "Modifier keys: Alt, Control, Shift, Meta",
        }),
      ),
    }),
  },
  {
    name: "browser_hover",
    label: "Hover",
    description: "Hover over an element on the page",
    parameters: Type.Object({
      ref: Type.Optional(
        Type.String({ description: "Element reference from snapshot" }),
      ),
      selector: Type.Optional(Type.String({ description: "CSS selector" })),
      element: Type.Optional(
        Type.String({ description: "Human-readable element description" }),
      ),
    }),
  },
  {
    name: "browser_select_option",
    label: "Select option",
    description: "Select an option in a dropdown",
    parameters: Type.Object({
      ref: Type.Optional(
        Type.String({ description: "Element reference from snapshot" }),
      ),
      selector: Type.Optional(Type.String({ description: "CSS selector" })),
      element: Type.Optional(
        Type.String({ description: "Human-readable element description" }),
      ),
      values: Type.Array(Type.String(), { description: "Values to select" }),
    }),
  },
  {
    name: "browser_drag",
    label: "Drag",
    description: "Drag and drop between two elements",
    parameters: Type.Object({
      startRef: Type.Optional(
        Type.String({ description: "Source element reference" }),
      ),
      startSelector: Type.Optional(
        Type.String({ description: "Source CSS selector" }),
      ),
      startElement: Type.Optional(
        Type.String({ description: "Source element description" }),
      ),
      endRef: Type.Optional(
        Type.String({ description: "Target element reference" }),
      ),
      endSelector: Type.Optional(
        Type.String({ description: "Target CSS selector" }),
      ),
      endElement: Type.Optional(
        Type.String({ description: "Target element description" }),
      ),
    }),
  },
  {
    name: "browser_type",
    label: "Type text",
    description: "Type text into an editable element",
    parameters: Type.Object({
      ref: Type.Optional(
        Type.String({ description: "Element reference from snapshot" }),
      ),
      selector: Type.Optional(Type.String({ description: "CSS selector" })),
      element: Type.Optional(
        Type.String({ description: "Human-readable element description" }),
      ),
      text: Type.String({ description: "Text to type" }),
      submit: Type.Optional(
        Type.Boolean({ description: "Press Enter after typing" }),
      ),
      slowly: Type.Optional(
        Type.Boolean({ description: "Type one character at a time" }),
      ),
    }),
  },
  {
    name: "browser_press_key",
    label: "Press key",
    description: "Press a key on the keyboard",
    parameters: Type.Object({
      key: Type.String({
        description:
          "Key name such as ArrowLeft, Enter, or a character like a",
      }),
    }),
  },
  {
    name: "browser_fill_form",
    label: "Fill form",
    description: "Fill multiple form fields at once",
    parameters: Type.Object({
      fields: Type.Array(
        Type.Object({
          name: Type.String({ description: "Human-readable field name" }),
          type: Type.String({
            description: "textbox, checkbox, radio, combobox, or slider",
          }),
          ref: Type.Optional(
            Type.String({ description: "Element reference from snapshot" }),
          ),
          selector: Type.Optional(
            Type.String({ description: "CSS selector" }),
          ),
          value: Type.String({ description: "Value to fill" }),
        }),
        { description: "Fields to fill" },
      ),
    }),
  },
  {
    name: "browser_tabs",
    label: "Manage tabs",
    description: "List, create, close, or select browser tabs",
    parameters: Type.Object({
      action: Type.String({ description: "list, new, close, or select" }),
      index: Type.Optional(
        Type.Number({ description: "Tab index for close/select" }),
      ),
    }),
  },
  {
    name: "browser_wait_for",
    label: "Wait for",
    description:
      "Wait for text to appear or disappear, or wait a specified number of seconds",
    parameters: Type.Object({
      time: Type.Optional(Type.Number({ description: "Seconds to wait" })),
      text: Type.Optional(Type.String({ description: "Text to wait to appear" })),
      textGone: Type.Optional(
        Type.String({ description: "Text to wait to disappear" }),
      ),
    }),
  },
  {
    name: "browser_close",
    label: "Close page",
    description: "Close the current browser page",
    parameters: Type.Object({}),
  },
  {
    name: "browser_resize",
    label: "Resize window",
    description: "Resize the browser window",
    parameters: Type.Object({
      width: Type.Number({ description: "Width in pixels" }),
      height: Type.Number({ description: "Height in pixels" }),
    }),
  },
  {
    name: "browser_mouse_move_xy",
    label: "Move mouse",
    description: "Move mouse to an absolute x/y coordinate",
    parameters: Type.Object({
      x: Type.Number({ description: "X coordinate" }),
      y: Type.Number({ description: "Y coordinate" }),
    }),
  },
  {
    name: "browser_mouse_click_xy",
    label: "Click at coordinates",
    description:
      "Click at an absolute x/y coordinate. Prefer browser_click with a ref/selector when possible.",
    parameters: Type.Object({
      x: Type.Number({ description: "X coordinate" }),
      y: Type.Number({ description: "Y coordinate" }),
      button: Type.Optional(
        Type.String({ description: "left, right, or middle" }),
      ),
      clickCount: Type.Optional(
        Type.Number({ description: "Number of clicks" }),
      ),
      delay: Type.Optional(
        Type.Number({ description: "Delay between mousedown and mouseup in ms" }),
      ),
    }),
  },
  {
    name: "browser_mouse_drag_xy",
    label: "Drag between coordinates",
    description: "Drag from one x/y coordinate to another",
    parameters: Type.Object({
      startX: Type.Number({ description: "Start X" }),
      startY: Type.Number({ description: "Start Y" }),
      endX: Type.Number({ description: "End X" }),
      endY: Type.Number({ description: "End Y" }),
    }),
  },
  {
    name: "browser_mouse_down",
    label: "Mouse button down",
    description: "Press and hold a mouse button",
    parameters: Type.Object({
      button: Type.Optional(
        Type.String({ description: "left, right, or middle" }),
      ),
    }),
  },
  {
    name: "browser_mouse_up",
    label: "Mouse button up",
    description: "Release a mouse button",
    parameters: Type.Object({
      button: Type.Optional(
        Type.String({ description: "left, right, or middle" }),
      ),
    }),
  },
  {
    name: "browser_mouse_wheel",
    label: "Scroll",
    description: "Scroll the mouse wheel by deltaX/deltaY pixels",
    parameters: Type.Object({
      deltaX: Type.Optional(
        Type.Number({ description: "Horizontal scroll amount" }),
      ),
      deltaY: Type.Optional(
        Type.Number({ description: "Vertical scroll amount" }),
      ),
    }),
  },
  {
    name: "browser_console_messages",
    label: "Console messages",
    description:
      "Return console messages from the current page. Useful for debugging errors.",
    parameters: Type.Object({
      level: Type.Optional(
        Type.String({
          description:
            "Minimum level to return: error, warning, info, debug (default: info)",
        }),
      ),
    }),
  },
  {
    name: "browser_console_clear",
    label: "Clear console",
    description: "Clear recorded console messages",
    parameters: Type.Object({}),
  },
  {
    name: "browser_handle_dialog",
    label: "Handle dialog",
    description:
      "Accept or dismiss a browser dialog (alert, confirm, prompt)",
    parameters: Type.Object({
      accept: Type.Boolean({
        description: "true to accept, false to dismiss",
      }),
      promptText: Type.Optional(
        Type.String({ description: "Text to enter for prompt dialogs" }),
      ),
    }),
  },
];
