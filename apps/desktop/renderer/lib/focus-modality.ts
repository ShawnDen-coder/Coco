export type FocusModality = "pointer" | "keyboard";

const MODALITY_ATTR = "data-focus-modality";

/**
 * Tracks whether the user last interacted via pointer or keyboard and publishes
 * `data-focus-modality` on `<html>`. CSS zeroes button focus rings in pointer
 * mode so closing a dialog with Escape never leaves a stray ring behind.
 */
export function installFocusModality(targetDocument: Document = document): () => void {
  const root = targetDocument.documentElement;
  const setModality = (modality: FocusModality) => {
    if (root.getAttribute(MODALITY_ATTR) !== modality) {
      root.setAttribute(MODALITY_ATTR, modality);
    }
  };

  setModality("pointer");

  const onPointerDown = () => setModality("pointer");
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    setModality("keyboard");
  };

  targetDocument.addEventListener("pointerdown", onPointerDown, true);
  targetDocument.addEventListener("keydown", onKeyDown, true);

  return () => {
    targetDocument.removeEventListener("pointerdown", onPointerDown, true);
    targetDocument.removeEventListener("keydown", onKeyDown, true);
    root.removeAttribute(MODALITY_ATTR);
  };
}
