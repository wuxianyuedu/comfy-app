/* 打开态胶片的公共 class：全局导航项、项目分组头行与项目行共用。 */

export const OPEN_TAB_GLYPH_CLASS =
  "bg-primary-soft text-primary-strong inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-[width,box-shadow] duration-150 motion-reduce:transition-none group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1/2 group-data-[collapsible=icon]:left-1/2 group-data-[collapsible=icon]:size-6 group-data-[collapsible=icon]:-translate-x-1/2 group-data-[collapsible=icon]:-translate-y-1/2 group-data-[collapsible=icon]:rounded-sm group-hover/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)] group-focus-within/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)] group-hover/menu-column:group-data-[collapsible=icon]:w-[calc(100%-5px)] [&_svg]:size-3.5";

export const OPEN_TAB_ACTIVE_SHADOW_CLASS =
  "group-data-[collapsible=icon]:data-[active]:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]";

export const COLLAPSED_SINGLE_SELECTION_CUE_CLASS =
  "group-data-[collapsible=icon]:data-[active]:shadow-none group-data-[collapsible=icon]:before:opacity-0";
