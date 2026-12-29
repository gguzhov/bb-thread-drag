import { zoneAt, type Target } from "./model.ts";

const section = "section[data-sidebar-project-id]";

// Rows belong to their project. In a gap, insert before the next project.
function projectHit(list: HTMLElement, under: Element | null, y: number) {
  if (!under || !list.contains(under)) return null;
  let el = under.closest<HTMLElement>(section);
  if (!el) {
    if (under !== list) return null;
    const sections = Array.from(list.querySelectorAll<HTMLElement>(":scope > " + section));
    if (!sections.length || y < sections[0].getBoundingClientRect().top - 6)
      return null;
    el = sections.find((s) => y <= s.getBoundingClientRect().bottom)
      ?? sections[sections.length - 1];
  }
  const header = el.querySelector(".td-head")?.getBoundingClientRect();
  if (!header) return null;
  return { el, before: y < header.top + header.height / 2 };
}

export function begin(
  event: PointerEvent,
  scroll: HTMLElement,
  drop: (target: Target) => void,
  project?: { name: string },
) {
  const touch = event.pointerType === "touch";
  const origin = event.target instanceof Element ? event.target : null;
  if (
    event.button !== 0 ||
    !event.isPrimary ||
    (touch && !project && !origin?.closest(".td-handle")) ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const list = origin?.closest<HTMLElement>(".td-list");
  const source = project ? origin?.closest<HTMLElement>(section) : null;
  const ac = new AbortController();
  const opts = { signal: ac.signal, capture: true };
  let x = event.clientX,
    y = event.clientY,
    active = false,
    cancelled = false,
    frame = 0,
    hold = 0;
  let hit: HTMLElement | null = null,
    target: Target | null = null,
    ghost: HTMLElement | null = null;
  function clear() {
    if (hit) delete hit.dataset.tdZone;
    hit = null;
    target = null;
  }
  function update() {
    clear();
    const under = document.elementFromPoint(x, y);
    if (project) {
      if (!list || !ghost) return;
      const dest = projectHit(list, under, y);
      let hint = "";
      if (dest && dest.el !== source) {
        hit = dest.el;
        const zone = dest.before ? "before" : "after";
        hit.dataset.tdZone = zone;
        target = { id: hit.dataset.sidebarProjectId!, zone };
        // A long expanded project can put the insertion line off screen.
        if (!dest.before && hit.getBoundingClientRect().bottom > scroll.getBoundingClientRect().bottom)
          hint = "После «" + hit.querySelector<HTMLButtonElement>(".td-name")?.title + "»";
      }
      if (ghost.dataset.hint !== hint) ghost.dataset.hint = hint;
      const left = Math.min(x + 12, window.innerWidth - ghost.offsetWidth - 4);
      ghost.style.left = Math.max(4, left) + "px";
      ghost.style.top = Math.max(4, y - ghost.offsetHeight - 8) + "px";
      return;
    }
    const el = under?.closest<HTMLElement>("[data-td-target]");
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
  function start() {
    clearTimeout(hold);
    active = true;
    scroll.classList.add("td-dragging");
    if (project && source) {
      source.classList.add("td-moving");
      ghost = document.createElement("div");
      ghost.className = "td-project-ghost";
      ghost.textContent = project.name;
      ghost.setAttribute("aria-hidden", "true");
      document.body.append(ghost);
      update();
    }
  }
  function clearPreview() {
    clearTimeout(hold);
    cancelAnimationFrame(frame);
    clear();
    ghost?.remove();
    source?.classList.remove("td-moving");
    scroll.classList.remove("td-dragging");
  }
  function stop() {
    clearPreview();
    ac.abort();
  }
  function block(e: Event) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  if (project) hold = window.setTimeout(start, 300);
  if (touch && project) {
    // Allow normal swipes until the long press has picked up the project.
    window.addEventListener("touchmove", (e) => {
      if (active && e.cancelable) e.preventDefault();
    }, { ...opts, passive: false });
    window.addEventListener("contextmenu", block, opts);
  }
  window.addEventListener(
    "pointermove",
    (e) => {
      if (cancelled || e.pointerId !== event.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!frame && Math.hypot(x - event.clientX, y - event.clientY) < 6) return;
      if (!active) {
        if (project && touch) return stop();
        start();
      }
      if (!frame) tick();
      update();
    },
    opts,
  );
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (active || cancelled) {
        // BB still receives a click when Escape was pressed over the source.
        window.addEventListener("click", block, { once: true, capture: true });
        setTimeout(() => window.removeEventListener("click", block, true), 0);
      }
      if (!cancelled && frame) {
        x = e.clientX;
        y = e.clientY;
        update();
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
      if (e.key === "Escape") {
        cancelled = true;
        clearPreview();
      }
    },
    opts,
  );
  return stop;
}
