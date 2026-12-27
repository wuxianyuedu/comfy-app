// ── Workshop 前端项目草稿的服务端同步契约 ────────────────────────
// 工坊界面编辑内容默认只落在浏览器 localStorage，易随清缓存 / 隐私模式 /
// webview 存储重置而丢失。此模块定义「前端草稿 ↔ 服务端镜像」共用的线上结构
// 与纯校验函数，同时被客户端 hook 与服务端 route/repository 引用，保证两侧
// 只对齐一份契约（风格对齐 api-channel-shared.ts —— 纯函数、客户端可安全 import）。
import { asRecord } from "~/lib/is-record";
import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import { isProjectType } from "~/lib/workshop/types";
import type { Character, ProjectMeta, Scene, Shot } from "~/lib/workshop/types";
/**
 * 本地 ↔ 服务端草稿的可读差异摘要（ISSUE #5530）：只比用户能判断的几大块，
 * 不把逐字符 diff 倒给用户。纯函数、零 IO，两端都可直接用。
 */
export function describeDraftDifference(
  local: WorkshopDraftDto | null,
  server: WorkshopDraftDto | null,
): Array<string> {
  if (local === null || server === null) {
    return ["有一侧没有草稿内容"];
  }
  const rows: Array<string> = [];
  /* 剧本不同：先报字数，再报是否真的不同。 */
  if (local.scriptMarkdown !== server.scriptMarkdown) {
    rows.push(
      `剧本：不同（本机 ${local.scriptMarkdown.length} 字 / 服务端 ${server.scriptMarkdown.length} 字）`,
    );
  }
  /* 区块对比：稳定序列化比对——条数一样但内容被改过也要报出来。 */
  const sections: Array<[label: string, unit: string, a: Array<unknown>, b: Array<unknown>]> = [
    ["角色卡", "张", local.characters, server.characters],
    ["场景分镜", "条", local.scenes, server.scenes],
    ["镜头", "条", local.shots, server.shots],
  ];
  for (const [label, unit, a, b] of sections) {
    if (stableJson(a) === stableJson(b)) {
      continue;
    }
    if (a.length === b.length) {
      rows.push(`${label}：内容不同`);
    } else {
      rows.push(`${label}：本机 ${a.length}${unit} / 服务端 ${b.length}${unit}`);
    }
  }
  const localImages = local.shots.filter((s) => !!s.imageUrl).length;
  const serverImages = server.shots.filter((s) => !!s.imageUrl).length;
  if (localImages !== serverImages) {
    rows.push(`已出图镜头：本机 ${localImages} 张 / 服务端 ${serverImages} 张`);
  }
  return rows.length > 0 ? rows : ["两侧内容一致，可能只是保存时间不同，无需采纳"];
}

/** 键序无关的稳定序列化，用于内容级比对（ISSUE #5530）。 */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

/** 与 use-workshop-pipeline 中 localStorage WorkshopDraft 对齐的线上结构。 */
export type WorkshopDraftDto = {
  characters: Array<Character>;
  meta: ProjectMeta;
  scenes: Array<Scene>;
  scriptMarkdown: string;
  shots: Array<Shot>;
  /** 最近一次写入的时刻（epoch ms，#4023）：本地 ↔ 服务端双写的版本对账用。
   *  服务端镜像由 `workshopDraft.updatedAt` 行列（drizzle `$onUpdate`）供给，
   *  本地由自动保存写入时盖章。缺省（旧数据）= 不参与对账、保持既有本地优先。 */
  updatedAt?: number | undefined;
};

/** 未知值 → 草稿线上结构：逐字段校验类型，损坏字段回退空值（不抛）。
 *
 * 三类**元素**是刻意原样留着的（只判「是不是数组」这一层）：这条路径读的是用户自己的
 * 草稿，认不出就丢掉等于静默删数据。代价是类型在这里被叫停，所以「哪些元素形状
 * 不认识」由 `~/lib/workshop/draft-integrity` 的 `auditDraftElements` 在读的那一侧
 * 判出来（服务端镜像与浏览器缓存两扇门共用一份判据），界面上的出口在
 * `~/components/workshop/DraftIntegrityHint`（台账 F13″）。
 * 新增第三种元素或给现有元素加**必填**字段时，判据表要同步 —— 漏判的那一类会
 * 继续静默流到 prompt 拼装与 React key 那里。 */
export function parseDraftDto(raw: unknown): WorkshopDraftDto {
  const obj = asRecord(raw) ?? {};
  const meta = asRecord(obj["meta"]) ?? {};
  return {
    meta: {
      title: typeof meta["title"] === "string" ? meta["title"] : "",
      type: isProjectType(meta["type"]) ? meta["type"] : "short_video",
      tone: typeof meta["tone"] === "string" ? meta["tone"] : "",
      logline: typeof meta["logline"] === "string" ? meta["logline"] : "",
      output: normalizeFilmOutputSpec(meta["output"]),
      scriptMarkdown:
        typeof meta["scriptMarkdown"] === "string" ? meta["scriptMarkdown"] : undefined,
    },
    scriptMarkdown: typeof obj["scriptMarkdown"] === "string" ? obj["scriptMarkdown"] : "",
    scenes: isSceneList(obj["scenes"]) ? obj["scenes"] : [],
    characters: isCharacterList(obj["characters"]) ? obj["characters"] : [],
    shots: isShotList(obj["shots"]) ? obj["shots"] : [],
    updatedAt:
      typeof obj["updatedAt"] === "number" && Number.isFinite(obj["updatedAt"])
        ? obj["updatedAt"]
        : undefined,
  };
}

/** 草稿是否“有实质内容”（用于决定挂载时是否值得用服务端覆盖本地空草稿）。 */
export function draftHasContent(draft: WorkshopDraftDto): boolean {
  return (
    !!draft.scriptMarkdown ||
    draft.scenes.length > 0 ||
    draft.characters.length > 0 ||
    draft.shots.length > 0
  );
}

/* 三类元素只确认「是数组」这一层运行期判据（条目形状由写入端保证；
 *  形状问题由 `~/lib/workshop/draft-integrity` 在读侧判，与 canvas-store 同口径）。 */
function isSceneList(v: unknown): v is Array<Scene> {
  return Array.isArray(v);
}

function isCharacterList(v: unknown): v is Array<Character> {
  return Array.isArray(v);
}

function isShotList(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}
