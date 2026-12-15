export function enableTapToBlur(container: HTMLElement): void {
  container.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    if (target.closest("input, textarea, select, button, a, .lifeplanner-no-blur")) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && container.contains(active)) {
      active.blur();
    }
  });
}
