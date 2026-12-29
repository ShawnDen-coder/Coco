const SCROLLING_ATTR = "data-coco-scrolling";
const IDLE_HIDE_MS = 750;

/**
 * Reveals scrollbars only while an element is actively scrolling, keeping
 * scrollbars completely hidden at rest (including on container hover).
 */
export function installScrollbarPresence(targetDocument: Document = document): () => void {
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

  const onScroll = (event: Event) => {
    const rawTarget = event.target;
    const element =
      rawTarget === targetDocument ? targetDocument.documentElement : (rawTarget as Element | null);
    if (!element || typeof element.setAttribute !== "function") return;

    element.setAttribute(SCROLLING_ATTR, "true");
    const existing = timers.get(element);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      element.removeAttribute(SCROLLING_ATTR);
      timers.delete(element);
    }, IDLE_HIDE_MS);
    timers.set(element, timer);
  };

  targetDocument.addEventListener("scroll", onScroll, { capture: true, passive: true });

  return () => {
    targetDocument.removeEventListener("scroll", onScroll, { capture: true });
    for (const el of targetDocument.querySelectorAll(`[${SCROLLING_ATTR}]`)) {
      el.removeAttribute(SCROLLING_ATTR);
    }
    targetDocument.documentElement.removeAttribute(SCROLLING_ATTR);
  };
}
