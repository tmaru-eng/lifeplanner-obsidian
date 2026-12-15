// つまみ（⋮⋮）を押して動かすドラッグ。マウスと iPhone の指の両方で動くよう、Pointer Events で書く。
// HTML5 のドラッグ＆ドロップは iOS の Obsidian では動かないため使わない。

export type DropInfo = {
  /** 指を離した位置の落とし先（dropSelector に合う要素）。無ければ null */
  target: HTMLElement | null;
  /** 落とし先の上半分なら "before"、下半分なら "after" */
  half: "before" | "after";
};

export type DragOptions = {
  /** つまみ。ここを押すとドラッグが始まる */
  handle: HTMLElement;
  /** 動かす見た目の元（行やカード） */
  source: HTMLElement;
  /** 落とし先を探すセレクタ */
  dropSelector: string;
  /** その落とし先に落とせるか（落とせないものは強調しない） */
  canDrop?: (target: HTMLElement) => boolean;
  onDrop: (info: DropInfo) => void;
};

const START_DISTANCE = 4;
const EDGE = 60;

export function makeDraggable(options: DragOptions): void {
  const { handle, source } = options;
  handle.addClass("lp-drag-handle");
  handle.setAttr("aria-label", "ドラッグして動かす");

  handle.addEventListener("pointerdown", (down: PointerEvent) => {
    if (down.button !== 0) {
      return;
    }
    down.preventDefault();
    down.stopPropagation();
    const startX = down.clientX;
    const startY = down.clientY;
    let ghost: HTMLElement | null = null;
    let offsetY = 0;
    let offsetX = 0;
    let current: HTMLElement | null = null;
    let half: "before" | "after" = "after";
    let lastY = startY;
    let lastX = startX;
    let scrollTimer: number | null = null;
    const scroller = findScroller(source);

    const findTarget = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      const target = el?.closest<HTMLElement>(options.dropSelector) ?? null;
      if (!target || target === source || source.contains(target)) {
        return null;
      }
      return options.canDrop && !options.canDrop(target) ? null : target;
    };

    const setCurrent = (target: HTMLElement | null, y: number) => {
      if (current && current !== target) {
        current.removeClass("is-drop-target", "is-drop-before", "is-drop-after");
      }
      current = target;
      if (target) {
        const rect = target.getBoundingClientRect();
        half = y < rect.top + rect.height / 2 ? "before" : "after";
        target.addClass("is-drop-target");
        target.toggleClass("is-drop-before", half === "before");
        target.toggleClass("is-drop-after", half === "after");
      }
    };

    const autoScroll = () => {
      if (!scroller || !ghost) {
        return;
      }
      const rect = scroller.getBoundingClientRect();
      let dy = 0;
      if (lastY < rect.top + EDGE) {
        dy = -Math.ceil((rect.top + EDGE - lastY) / 6);
      } else if (lastY > rect.bottom - EDGE) {
        dy = Math.ceil((lastY - (rect.bottom - EDGE)) / 6);
      }
      if (dy !== 0) {
        scroller.scrollTop += dy;
        // 動かずにスクロールした分も、指の下の落とし先を取り直す
        setCurrent(findTarget(lastX, lastY), lastY);
      }
      scrollTimer = window.requestAnimationFrame(autoScroll);
    };

    const move = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) {
        return;
      }
      if (!ghost) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < START_DISTANCE) {
          return;
        }
        const rect = source.getBoundingClientRect();
        offsetX = startX - rect.left;
        offsetY = startY - rect.top;
        ghost = source.cloneNode(true) as HTMLElement;
        ghost.addClass("lp-drag-ghost");
        ghost.style.width = `${rect.width}px`;
        document.body.appendChild(ghost);
        source.addClass("is-dragging");
        document.body.addClass("lp-is-dragging");
        scrollTimer = window.requestAnimationFrame(autoScroll);
      }
      event.preventDefault();
      lastY = event.clientY;
      lastX = event.clientX;
      ghost.style.transform = `translate(${event.clientX - offsetX}px, ${event.clientY - offsetY}px)`;
      setCurrent(findTarget(event.clientX, event.clientY), event.clientY);
    };

    const finish = (event: PointerEvent, cancelled: boolean) => {
      if (event.pointerId !== down.pointerId) {
        return;
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (scrollTimer !== null) {
        window.cancelAnimationFrame(scrollTimer);
      }
      const dragged = ghost !== null;
      ghost?.remove();
      source.removeClass("is-dragging");
      document.body.removeClass("lp-is-dragging");
      const target = current;
      setCurrent(null, 0);
      if (dragged && !cancelled) {
        options.onDrop({ target, half });
      }
    };
    const up = (event: PointerEvent) => finish(event, false);
    const cancel = (event: PointerEvent) => finish(event, true);

    // つまみが描き直しで消えても終われるよう、window で受ける
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  });
}

function findScroller(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el.parentElement;
  while (cur) {
    const style = getComputedStyle(cur);
    if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}
