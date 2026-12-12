// ── seed「控件后行为」四态：唯一词表（纯函数层）───────────────────────
// ComfyUI 的 `control_after_generate` 是 seed 类控件后面的那一格「生成后怎么走」：
// 固定 / 递增 / 递减 / 随机。这套词表在仓库里原本散在三处（`ui/seed-mode-button`
// 的选项、画布 `helpers` 的 random→randomize 折算、契约口的默认值），各写一份必然
// 漂移 —— 这里收成唯一出处：类型、合法值、校验、前端词表 → ComfyUI 词表的折算。
//
// 两套词表只差一项：前端用「random」（与 `SEED_MODES` 的选项一致、UI 也显示中文），
// ComfyUI 的 `control_after_generate` 取值是「randomize」；其余三个（fixed /
// increment / decrement）逐字相同。下发前一律经 `toComfySeedMode` 折算。

/** seed 控件后行为的四态（前端词表）。 */
export type SeedMode = "decrement" | "fixed" | "increment" | "random";

/** 四态的稳定清单（校验、遍历用；顺序即 ComfyUI 面板的选项序）。 */
export const SEED_MODE_VALUES: ReadonlyArray<SeedMode> = [
  "fixed",
  "increment",
  "decrement",
  "random",
];

/** 未显式配置时的默认四态：`random`（→ ComfyUI `randomize`）。与 ComfyUI KSampler
 *  seed 控件出厂的 control_after_generate 一致 —— 「每次运行换一张新种子」是生成
 *  类模式对 seed 的通行预期，契约把它固化成可读、可改的一格。 */
export const DEFAULT_SEED_MODE: SeedMode = "random";

/** 一个未知值是不是合法的 seed 四态。 */
export function isSeedMode(value: unknown): value is SeedMode {
  return typeof value === "string" && (SEED_MODE_VALUES as ReadonlyArray<string>).includes(value);
}

/** 前端四态 → ComfyUI `control_after_generate` 取值（只有 random 改名 randomize）。 */
export function toComfySeedMode(mode: SeedMode): string {
  return mode === "random" ? "randomize" : mode;
}

/** ComfyUI `control_after_generate` 取值 → 前端四态（`toComfySeedMode` 的逆，
 *  randomize 改回 random）。非四态的未知值（如空 / 别的字符串）返回 `undefined`，
 *  调用方据此判「本次没有显式落这一格」，不臆造。运行记录要回读「实际生效的四态」
 *  时，从下发到 seed 节点的 control_after_generate 值反解走这里（ISSUE #6602）。 */
export function fromComfySeedMode(value: unknown): SeedMode | undefined {
  if (value === "randomize") {
    return "random";
  }
  return isSeedMode(value) ? value : undefined;
}
