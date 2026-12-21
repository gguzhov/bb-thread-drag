import { zoneAt, type Target } from "./model.ts";

export function begin(
  event: PointerEvent,
  scroll: HTMLElement,
  drop: (target: Target) => void,
) {
  if (
    event.button !== 0 ||
    (event.pointerType === "touch" &&
      !(
        event.target instanceof Element && event.target.closest(".td-handle")
      )) ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const ac = new AbortController();
  const opts = { signal: ac.signal, capture: true };
  let x = event.clientX,
    y = event.clientY,
    active = false,
    frame = 0;
  let hit: HTMLElement | null = null,
    target: Target | null = null;
  function clear() {
    if (hit) delete hit.dataset.tdZone;
    hit = null;
    target = null;
  }
  function update() {
    clear();
    const el = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-td-target]");
    if (!el || !scroll.contains(el)) return;
    const rect = el.getBoundingClientRect();
    const zone = el.dataset.tdProject
      ? "project"
      : zoneAt((y - rect.top) / rect.height);
    target = { id: el.dataset.tdTarget!, zone };
    hit = el;
    el.dataset.tdZone = zone;
  }
  function tick() {
    const rect = scroll.getBoundingClientRect();
    if (
      x >= rect.left &&
      x <= rect.right &&
      y >= rect.top &&
      y <= rect.bottom
    ) {
      const speed =
        Math.min(0, y - rect.top - 36) + Math.max(0, y - rect.bottom + 36);
      if (speed) {
        scroll.scrollTop += speed / 3;
        update();
      }
    }
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(frame);
    clear();
    ac.abort();
    scroll.classList.remove("td-dragging");
  }
  function block(e: MouseEvent) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId !== event.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < 6) return;
        active = true;
        scroll.classList.add("td-dragging");
        tick();
      }
      update();
    },
    opts,
  );
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (active) {
        x = e.clientX;
        y = e.clientY;
        update();
        window.addEventListener("click", block, { once: true, capture: true });
        setTimeout(() => window.removeEventListener("click", block, true), 0);
        if (target) drop(target);
      }
      stop();
    },
    opts,
  );
  window.addEventListener("pointercancel", stop, opts);
  window.addEventListener("blur", stop, { signal: ac.signal });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") stop();
    },
    opts,
  );
  return stop;
}
