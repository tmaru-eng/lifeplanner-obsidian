import {
  CYCLE_GOALS_VIEW_TYPE,
  CYCLE_REVIEW_VIEW_TYPE,
  CYCLE_TODAY_VIEW_TYPE,
  CYCLE_WEEK_VIEW_TYPE,
  LifePlannerViewType,
} from "./view_types";

// タブは使う頻度の順：今日（毎日）→ 今週・振り返り（毎週）→ 目標（長期。上にミッション）
export const NAV_TABS: ReadonlyArray<{ label: string; viewType: LifePlannerViewType }> = [
  { label: "今日", viewType: CYCLE_TODAY_VIEW_TYPE },
  { label: "今週", viewType: CYCLE_WEEK_VIEW_TYPE },
  { label: "振り返り", viewType: CYCLE_REVIEW_VIEW_TYPE },
  { label: "目標", viewType: CYCLE_GOALS_VIEW_TYPE },
];

export function renderNavigation(
  container: HTMLElement,
  active: LifePlannerViewType,
  onNavigate: (viewType: LifePlannerViewType) => void
): void {
  const nav = container.createEl("div", { cls: "lifeplanner-nav" });
  container.prepend(nav);
  const row = nav.createEl("div", { cls: "lifeplanner-nav-primary", attr: { role: "tablist" } });
  NAV_TABS.forEach((tab) => {
    const isActive = tab.viewType === active;
    const button = row.createEl("button", {
      text: tab.label,
      cls: "lifeplanner-nav-tab-primary",
      attr: { type: "button", role: "tab", "aria-selected": String(isActive) },
    });
    if (isActive) {
      button.classList.add("is-active");
      button.setAttr("aria-current", "page");
    }
    button.addEventListener("click", () => onNavigate(tab.viewType));
  });
}
