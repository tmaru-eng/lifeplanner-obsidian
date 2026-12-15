export const CYCLE_TODAY_VIEW_TYPE = "lifeplanner-cycle-today";
export const CYCLE_WEEK_VIEW_TYPE = "lifeplanner-cycle-week";
export const CYCLE_GOALS_VIEW_TYPE = "lifeplanner-cycle-goals";
export const CYCLE_REVIEW_VIEW_TYPE = "lifeplanner-cycle-review";

export type LifePlannerViewType =
  | typeof CYCLE_TODAY_VIEW_TYPE
  | typeof CYCLE_WEEK_VIEW_TYPE
  | typeof CYCLE_GOALS_VIEW_TYPE
  | typeof CYCLE_REVIEW_VIEW_TYPE;
