/** Shared explicit camera gestures for both viewers.
 * Only canvas input is intercepted. Outside UI remains fully scrollable.
 */
import * as THREE from "three";

export const MOUSE_GESTURES = Object.freeze({
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN,
});
export const TOUCH_GESTURES = Object.freeze({
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN,
});

type Press = { x: number; y: number; id: number; pointerType: string; moved: boolean };
type Gesture = {
  presses: Map<number, Press>;
  blocked: boolean;
  lastTap?: { id: string; at: number; x: number; y: number };
};
const instances = new WeakMap<HTMLCanvasElement, Gesture>();
export const DRAG_THRESHOLD_PX = 7;

export function bindCanvasNavigation(canvas: HTMLCanvasElement): () => void {
  const state: Gesture = { presses: new Map(), blocked: false };
  instances.set(canvas, state);
  canvas.style.touchAction = "none";
  const menu = (event: MouseEvent) => event.preventDefault();
  const down = (event: PointerEvent) => {
    state.blocked = event.button !== 0 || state.presses.size > 0;
    state.presses.set(event.pointerId, {
      x: event.clientX, y: event.clientY,
      id: event.pointerId, pointerType: event.pointerType, moved: false,
    });
  };
  const move = (event: PointerEvent) => {
    const press = state.presses.get(event.pointerId);
    if (!press) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD_PX) {
      press.moved = true;
      state.blocked = true;
    }
  };
  const up = (event: PointerEvent) => {
    const press = state.presses.get(event.pointerId);
    if (press?.moved) state.blocked = true;
    state.presses.delete(event.pointerId);
  };
  const cancel = () => { state.blocked = true; state.presses.clear(); };
  canvas.addEventListener("contextmenu", menu);
  canvas.addEventListener("pointerdown", down, { capture: true });
  canvas.addEventListener("pointermove", move, { capture: true });
  canvas.addEventListener("pointerup", up, { capture: true });
  canvas.addEventListener("pointercancel", cancel);
  return () => {
    canvas.removeEventListener("contextmenu", menu);
    canvas.removeEventListener("pointerdown", down, true);
    canvas.removeEventListener("pointermove", move, true);
    canvas.removeEventListener("pointerup", up, true);
    canvas.removeEventListener("pointercancel", cancel);
    canvas.style.touchAction = "";
    instances.delete(canvas);
  };
}

export function clickAllowed(canvas: HTMLCanvasElement): boolean {
  const state = instances.get(canvas);
  return !state || (!state.blocked && state.presses.size === 0);
}

/** Native mouse double-click or double tap on one unchanged scientific body. */
export function activateBody(
  canvas: HTMLCanvasElement, id: string, event: { clientX: number; clientY: number },
): "select" | "focus" | "ignore" {
  if (!clickAllowed(canvas)) return "ignore";
  const state = instances.get(canvas);
  if (!state) return "select";
  const now = performance.now();
  const last = state.lastTap;
  state.lastTap = { id, at: now, x: event.clientX, y: event.clientY };
  return last && last.id === id && now - last.at < 370 &&
    Math.hypot(event.clientX - last.x, event.clientY - last.y) < 22
    ? "focus" : "select";
}
