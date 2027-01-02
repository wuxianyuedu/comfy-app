// 恢复本机应用数据时 `app-settings.json` 的机器本地键合并。
//
// 从 `app-data-backup.mjs` 拆出只为守住 R5 推荐规模 / 增长棘轮（§12.6）：这一份只管
// 「把备份里的设置正文按目标机当前的机器本地键优先合并」，与备份 / 恢复主流程各自变化。
// 由 `app-data-backup.mjs` 再导出常量保持既有 import 路径不变（单向依赖，不成环）。

/**
 * `app-settings.json` 里只属于当前机器的键：指向本机安装路径的设置项。
 *
 * 键名来自 `src/lib/app-settings/index.ts` 的 `AppSettings`（纯 TS 模块，`.mjs` 引不到），
 * 两边同名漂了就靠 `tests/app-data-backup.test.ts` 的那条对账用例拦下。
 */
export const MACHINE_LOCAL_SETTING_KEYS = ["blenderPath", "comfyCliPython", "comfyuiPath"];

/**
 * 把备份里的 `app-settings.json` 正文按「目标机当前的机器本地键优先」合并后写回。
 *
 * 恢复回来的设置里 `comfyuiPath` / `comfyCliPython` / `blenderPath` 指向的是**备份那台机器**
 * 的安装路径：照抄进去，目标机从此找不到 ComfyUI、出图必失败，而界面上看不出原因。
 * 所以：先摘掉备份里的这几个键，再叠上目标机当前文件里的同名键（没有就留空，走默认值）。
 * 备份正文不是合法对象时退回原样拷贝（此时没有可合并的字段，不猜）。
 *
 * @param {string} backupText 备份件正文
 * @param {Record<string, unknown> | null} currentSettings 目标机当前的设置对象
 * @returns {string}
 */
export function mergeLocalSettingKeys(backupText, currentSettings) {
  let backup;
  try {
    backup = JSON.parse(backupText);
  } catch {
    /* catch-ignore: 备份件不是合法 JSON ⇒ 原样拷回，不猜它的形状 */
    return backupText;
  }
  if (typeof backup !== "object" || backup === null || Array.isArray(backup)) {
    return backupText;
  }
  const source = /** @type {Record<string, unknown>} */ (backup);
  const localKeys = new Set(MACHINE_LOCAL_SETTING_KEYS);
  /** @type {Record<string, unknown>} */
  const merged = {};
  for (const [key, value] of Object.entries(source)) {
    if (!localKeys.has(key)) {
      merged[key] = value;
    }
  }
  let changed = MACHINE_LOCAL_SETTING_KEYS.some((key) => source[key] !== undefined);
  for (const key of MACHINE_LOCAL_SETTING_KEYS) {
    const target = currentSettings === null ? undefined : currentSettings[key];
    if (target === undefined) {
      continue;
    }
    merged[key] = target;
    if (target !== source[key]) {
      changed = true;
    }
  }
  /* 没有任何机器本地键要换 ⇒ 原样拷回（不为了重排格式动这份文件）。 */
  return changed ? `${JSON.stringify(merged, null, 2)}\n` : backupText;
}
