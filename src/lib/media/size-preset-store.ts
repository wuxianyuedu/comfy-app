"use client";

/* ── 尺寸预设表的持久化与订阅 ──
 *
 * 首行标 `"use client"` 与 `project-canvas/sync-notice.ts` 同款：本模块只跑在
 * 浏览器（读 `localStorage`、经 `/api/size-presets` 读写应用数据），保存失败的
 * 诊断走 `console` —— 那是项目规定的客户端日志口（`LogProvider` 拦截后落进
 * 应用日志面板，规范 07 §7.6），也让「日志实现只有一处」的门禁
 * （`tests/single-logger-channel.test.ts`）能把这里的 console 与**服务端**
 * 的直接 console 区分开（服务端直写会绕开脱敏与 ERROR 镜像）。
 *
 * 用户改过的「比例 × 分辨率」表按场景（图片 / 视频）落在本机应用数据
 * （`data/size-presets.json`，经 `/api/size-presets` 读写，ISSUE #3788），
 * 读取时与项目默认表（入库那份 `src/lib/media/size-preset-defaults.json`，跟代码走；
 * 编译进包的那份快照见 `size-presets.ts` 的 `DEFAULT_SIZE_PRESET_TABLE`，ISSUE #3948）
 * 逐格合并 —— 缺行、缺档、改坏的值一律回退默认，升级新增比例行不需要写迁移。
 *
 * 为什么不是普通 `getItem` + 组件本地 state：同一页面上常常同时挂着好几处
 * 尺寸控件（画布节点 / 库内预览 / 表单），在配置弹窗里改一格必须让**已经挂载**
 * 的那些控件同步换值。这里用「模块级快照 + 订阅」给 `useSyncExternalStore`
 * 用，快照对象在未变更时保持引用不变。
 *
 * 历史形态：这张表此前落浏览器 localStorage（不随机器迁移、清浏览器数据就丢），
 * 现改为应用数据文件；启动时把旧键里还留着的自定义表迁移到应用数据（一次性）。
 *
 * `src/lib/` 里发请求并非新起法（见 `lib/log/log-file-client` 的运行时日志上报），
 * 本模块只做存取与合并，不含 React。 */

import { fireAndForget } from "~/lib/async/async-action";
import { errorMessage } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";
import {
  DEFAULT_SIZE_PRESET_TABLE,
  mergeSizePresetTable,
  type ResolutionTier,
  type SizeDims,
  type SizePresetTable,
  type SizeScene,
} from "./size-presets";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

/** 旧 localStorage 键（迁移源：历史版本把这张表存在浏览器里）。 */
export const SIZE_PRESET_LEGACY_STORAGE_KEY = "comfyapp:size-presets:v1";

/** 本机覆盖在服务端的落点（应用数据文件，经 `/api/size-presets` 读写）。 */
const SIZE_PRESETS_ENDPOINT = "/api/size-presets";

export type Listener = () => void;

/* ── 模块状态：快照 + 订阅者 + 水合进度 ── */
let snapshot: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE;
/** 项目默认那份（跟代码走的那份基线，水合后从服务端取）：「恢复默认」的基准。
 *
 *  为什么要单独存一份：项目默认会随代码改动（改 JSON / 提 PR），而编译进包的
 *  那份快照要等重新构建才更新 —— 拿它当还原基准，用户会看到「还原」把表还原成
 *  **旧**的值。 */
let defaultsSnapshot: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE;
const listeners = new Set<Listener>();
let hydrateStarted = false;
let hydrated = false;
let dirtyWhileHydrating = false;
/** 最近一次落盘失败的原因（#6114）：模块级常驻，关掉弹窗再回来仍然可见。 */
let saveError: string | null = null;

/** 当前生效的尺寸表（引用稳定，可直接喂给 `useSyncExternalStore`）。 */
export function getSizePresetTable(): SizePresetTable {
  return snapshot;
}

/** 当前项目默认那份（还原基准；引用稳定）。 */
export function getSizePresetDefaults(): SizePresetTable {
  return defaultsSnapshot;
}

/** 服务端渲染快照：水合前一律给默认表。 */
export function getSizePresetServerSnapshot(): SizePresetTable {
  return DEFAULT_SIZE_PRESET_TABLE;
}

/** 服务端渲染的项目默认快照：水合前一律给默认表。 */
export function getSizePresetDefaultsServerSnapshot(): SizePresetTable {
  return DEFAULT_SIZE_PRESET_TABLE;
}

export function subscribeSizePresetTable(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function commit(next: SizePresetTable): void {
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
  /* 服务端尚未就绪（首屏水合还没回来）时先把本地改动态记下，水合完成后补传 ——
     否则早于水合的一次改动会用「默认表 + 这一处」把用户已存的覆盖冲掉。 */
  if (hydrated) {
    fireAndForget(
      persist(next).then(() => {
        setSaveError(null);
      }),
      (error) => {
        // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
        console.error("尺寸配置表保存失败", error);
        setSaveError(errorMessage(error, "尺寸配置表保存失败"));
      },
    );
  } else {
    dirtyWhileHydrating = true;
  }
}

function setSaveError(next: string | null): void {
  if (saveError === next) {
    return;
  }
  saveError = next;
  for (const listener of listeners) {
    listener();
  }
}

/** 当前是否有未落盘的失败（与 `getSizePresetTable` 同为订阅快照）。 */
export function getSizePresetSaveError(): string | null {
  return saveError;
}

/** 重试落盘当前快照；成功后清掉错误标记（#6114）。 */
export async function retrySizePresetPersist(): Promise<void> {
  try {
    await persist(snapshot);
    setSaveError(null);
  } catch (error) {
    // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
    console.error("尺寸配置表保存失败", error);
    setSaveError(errorMessage(error, "尺寸配置表保存失败"));
  }
}

async function persist(table: SizePresetTable): Promise<void> {
  /* 失败不就地吞掉：调用方（commit / retry）负责把错误转成可见状态。 */
  const response = await fetchWithTimeout(SIZE_PRESETS_ENDPOINT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(table),
  });
  if (!response.ok) {
    throw new Error(`尺寸配置表保存失败（HTTP ${response.status}）`);
  }
}

/**
 * 启动时从服务端水合尺寸表（ISSUE #3788）：读应用数据里的本机覆盖，并把
 * 旧 localStorage 键里还留着的自定义表一次性迁移过来（旧键随后清除）。
 * 幂等：重复调用只水合一次。
 *
 * 服务端回的是**两层**（`{ defaults, table }`）：项目默认那份（还原基准）与
 * 生效表。本机覆盖是相对项目默认算的，所以合并也要拿那份当基准 —— 拿编译进包的
 * 旧快照当基准会把项目默认刚改过的值顶掉。
 */
async function loadServerPresets(): Promise<{
  serverDefaults: SizePresetTable | null;
  serverTable: SizePresetTable | null;
}> {
  let serverTable: SizePresetTable | null = null;
  let serverDefaults: SizePresetTable | null = null;
  try {
    const response = await fetchWithTimeout(SIZE_PRESETS_ENDPOINT);
    if (response.ok) {
      const raw: unknown = await response.json();
      const payload = isRecord(raw) ? raw : null;
      const defaultsRaw = payload?.["defaults"];
      const tableRaw = payload?.["table"];
      /* 两份都用 `mergeSizePresetTable` 归一（它收 `unknown`、回合法表）：
         服务端回的是**完整表**，归一后缺行缺档都回落到基准，不会带坏形状进来。 */
      serverDefaults = defaultsRaw === undefined ? null : mergeSizePresetTable(defaultsRaw);
      serverTable = tableRaw === undefined ? null : mergeSizePresetTable(tableRaw);
    }
  } catch {
    /* catch-ignore: 服务端读不到（应用服务未起等）：保持默认表，不影响生成。 */
  }
  return { serverDefaults, serverTable };
}

function readLegacySizePresetTable(serverDefaults: SizePresetTable | null): SizePresetTable | null {
  try {
    const raw = window.localStorage.getItem(SIZE_PRESET_LEGACY_STORAGE_KEY);
    if (raw) {
      return mergeSizePresetTable(JSON.parse(raw), serverDefaults ?? undefined);
    }
  } catch {
    /* catch-ignore: 旧存储键损坏按不存在处理，继续默认流程 */
  }
  return null;
}

function clearLegacySizePresetTable(): void {
  try {
    window.localStorage.removeItem(SIZE_PRESET_LEGACY_STORAGE_KEY);
  } catch {
    /* catch-ignore: 清不掉就算了：下次启动还会尝试迁移（幂等）。 */
  }
}

export async function hydrateSizePresetsFromServer(): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined" || hydrateStarted) {
    return;
  }
  hydrateStarted = true;
  const { serverDefaults, serverTable } = await loadServerPresets();
  /* 旧键迁移：浏览器里还留着的自定义表比「服务端没有覆盖」要新 —— 用它压一格。 */
  const legacyTable = readLegacySizePresetTable(serverDefaults);
  const base = serverDefaults ?? DEFAULT_SIZE_PRESET_TABLE;
  const effective =
    legacyTable ?? (serverTable === null ? base : mergeSizePresetTable(serverTable, base));
  /* 水合前若已有本地改动（早于引导水合的极端窗口），以本检出的改动为准合并，
     免得那次改动被水合值悄悄冲掉。 */
  const pending = dirtyWhileHydrating ? snapshot : null;
  const merged =
    pending === null ? effective : mergeSizePresetTable({ ...effective, ...pending }, base);
  defaultsSnapshot = base;
  hydrated = true;
  dirtyWhileHydrating = false;
  commit(merged);
  if (legacyTable !== null) {
    clearLegacySizePresetTable();
  }
}

/** 改一格（场景 + 比例行 + 分辨率档）。 */
export function setSizePresetDims(
  scene: SizeScene,
  ratioLabel: string,
  tier: ResolutionTier,
  size: SizeDims,
): void {
  const row = snapshot[scene][ratioLabel];
  if (!row) {
    return;
  }
  const nextScene: SizePresetTable["image"] = {
    ...snapshot[scene],
    [ratioLabel]: {
      ...row,
      [tier]: { width: size.width, height: size.height },
    },
  };
  commit(scene === "image" ? { ...snapshot, image: nextScene } : { ...snapshot, video: nextScene });
}

/** 把某个场景整表恢复默认（另一个场景不受影响）。
 *
 *  还原到**项目默认**那份（不是编译进包的旧快照）：项目默认能被「保存到项目代码库」
 *  改过，还原的基准必须跟着那份走（ISSUE #3948）。
 */
export function resetSizePresetScene(scene: SizeScene): void {
  const fresh = mergeSizePresetTable(null, defaultsSnapshot);
  commit(
    scene === "image" ? { ...snapshot, image: fresh.image } : { ...snapshot, video: fresh.video },
  );
}
