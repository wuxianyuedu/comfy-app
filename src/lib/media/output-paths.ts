/* 任务产物（生成的图 / 视频 / 音频）在「磁盘」与「浏览器地址」两个命名空间里的
 * 同一套布局 —— 只在这里定义一次。
 *
 * 为什么单独一处（规范 §12.12：跨文件不许复制实现）：
 * 同一句「project 任务是 `generated/projects/<pid>/<tid>`、其余是 `generated/<tid>`」
 * 此前被三个调用点各自拼一遍 ——
 *   · `executor-finalize` 按它 `mkdir` 落盘，并把 `/api/generated/...` 写进
 *     `TaskImage.localPath`；
 *   · `task.openFolder` 按它算「在文件夹里打开」的目录；
 *   · `task.delete` 按它删目录。
 * 前两处认 `projects/<pid>/<tid>`，第三处只认 `<tid>`，于是**删除项目里的任务
 * 从来没删掉过产物目录**（磁盘单调增长）；同一函数里逐张 `unlink` 的那条路径又
 * 把 `localPath` 解析成 `public/api/generated/...`（多了一段 `api`）而永远
 * ENOENT。两条失败都被 `.catch(() => undefined)` 吞掉，所以既没有日志、也没有
 * 任何数字会动 —— 这正是「分叉靠记忆保持一致」防不住的那类问题。
 *
 * 附带收口的是**越界判据**：`projectId` 由客户端生成、`taskId` 由服务端生成，
 * 落盘侧此前没有任何包含校验，一个形状为 `../../x` 的 projectId 就能把产物写到
 * 产物根之外（而 `/api/generated/[...path]` 的白名单只认根内，写出去就读不到）。
 * `taskOutputDir()` 把「算目录」和「判越界」绑成同一次调用，返回 null 让调用点
 * 自己处置：打开 → FORBIDDEN，删除 → 什么都不删，落盘 → 硬失败。
 *
 * 现在吃这份定义的四处：`executor-finalize`（落盘 + 写 localPath）、
 * `task.openFolder`、`task.delete`、`/api/generated/[...path]`（产物根与根内判据）。
 *
 * **本层同时是「地址 → 磁盘」的唯一映射**（`artifactDiskPath()`）：素材库、工坊媒体源、
 * 首帧、成片合成四处原先各自解析同一个地址，而两份实现**结论相反** ——
 * `firstframe.ts` 剥了 `api/` 段、`compose-steps.ts` 只剥前导斜杠，于是后者把
 * `/api/generated/…` 解析成 `public/api/generated/…`（该目录不存在），
 * 「合成成片」对每一条由执行器产出的镜头都必败（台账 A8 那条 ENOENT 的第二处幸存）。
 * 子层（`materials/`、`films/`、`films/bgm/`）的磁盘位置也都从 `generatedRoot()` 派生，
 * 任何一处再写 `"public", "generated"` 字面量都由
 * `tests/artifact-layout-single-source.test.ts` 拦下。 */
/* §18.4 三选一：走第三类（纯 Node 地基，登记在
 * `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`）。
 * 理由是这一层的消费方本来就跨宿主：Next 侧的 `task.openFolder` / `task.delete`
 * 与执行器宿主的 `executor-finalize` 落盘必须算出同一个目录，而
 * `executor-finalize.ts` 按它自己头部的约定**不保留任何 server-only 侧静态边**
 * （它的入口在纯 Node 宿主里加载，`server-only` 的入口是 throw）—— 给它挂声明
 * 就等于把「布局只有一处定义」重新拆成两份。 */
import fs from "node:fs";
import path from "node:path";

import { resolveGeneratedStorage } from "../../../scripts/launcher-core/storage-root.mjs";
import {
  CAS_ALGORITHM,
  CAS_OBJECTS_SUBDIR,
  LEGACY_ARTIFACT_ROOT_DIRS,
  TASK_MEDIA_TYPES,
  casSha256FromSegments,
  isSha256Hex,
  taskOutputSegments,
} from "./output-layout";
import type { ArtifactTaxonomy } from "./artifact-taxonomy";

/* 形状（目录名 / 子层 / URL 前缀 / 相对段）在 `./output-layout.ts`，本层只做**磁盘解析**。
 * 那边是浏览器安全的（不引 `node:path`），因为界面也得告诉用户东西落在哪儿 ——
 * 之前它只能抄字面量，而抄的那一份不会随搬迁而红。这里再导出一次：
 * 调用点仍然只需要认这一处，别让「有两个地方可以抄」重新长回来。 */
export {
  ARTIFACT_ROOT_DIR,
  ARTIFACT_URL_PREFIX,
  CAS_ALGORITHM,
  CAS_OBJECTS_SUBDIR,
  PROJECTS_SUBDIR,
  artifactUrl,
  artifactDirDisplay,
  casArtifactUrl,
  isSha256Hex,
  taskOutputSegments,
  taskOutputUrl,
} from "./output-layout";

/** 产物根：`<cwd>/generated`，也就是 `/api/generated/[...path]` 服务的那一层。
 *
 * **为什么不在 `public/` 下**（台账 A13 的结构性关法）：`public/**` 由 Next **按静态文件
 * 直接发出**，不经过任何 route handler。产物一旦落在那儿，闸装在 handler 上就等于没装 ——
 * 实测过同一份图 `/generated/<tid>/img_0.png` 回 200 原图、`/api/generated/…` 回 401，
 * 唯一的补法是把前缀 rewrite 进 `/api/…`（`src/proxy.ts`），而那条又依赖
 * `config.matcher` 记得把每个带扩展名的形状列全（漏一个就是「一行代码不动、判据零执行、
 * 零报错」）。根放在 `public/` 之外之后，这条静态通道**不存在**，判据只剩 route 一处。
 *
 * 顺带关掉一条分发卫生账：`build-desktop.mjs` 无 filter 整树拷 `public/**`，
 * 而产物层的顶层名单是**默认拒绝**（`STANDALONE_ALLOWED_TOPLEVEL` /
 * `STATIC_ALLOWED_TOPLEVEL` 里都没有 `generated`）—— 所以这一层不管带着什么都不进包，
 * 也不必为它新增任何放行条目（规范 launch-and-build §7.3）。
 *
 * URL 前缀（`ARTIFACT_URL_PREFIX`）与磁盘根**是两件事**：库里存的正是前者
 * （`TaskImage.localPath` / `Film.localPath`），所以搬根不动 URL，历史行照常读得到。 */
export function generatedRoot(cwd: string = process.cwd()): string {
  /* 存储根优先级与解析规则唯一收在 `scripts/launcher-core/storage-root.mjs`
   * （`COMFYAPP_GENERATED_ROOT` > `<cwd>/data/storage.json` 的 `root` > 默认
   * `<cwd>/generated`；相对路径按 cwd）。启动预检与 Next / 执行器宿主加载同一份
   * 模块，避免编排侧与运行侧各拼一套根。URL 前缀不变，库里存的历史地址照常读得到。 */
  return resolveGeneratedStorage(cwd, process.env).root;
}

/** 只读回退根列表（`data/storage.json` 的 `previousRoots`，已解析为绝对路径）。 */
export function generatedPreviousRoots(cwd: string = process.cwd()): Array<string> {
  return resolveGeneratedStorage(cwd, process.env).previousRoots;
}

/** 历史产物根：`<cwd>/public/generated`。
 *
 * 只被一次性迁移（`artifact-root-migration.server.ts`）与它的判据引用 ——
 * 留在这里而不是让迁移自己拼，是为了「产物布局只有这一处定义」这条判据继续成立
 * （本文件是 `tests/artifact-layout-single-source.test.ts` 唯一放行的出处）。 */
export function legacyGeneratedRoot(cwd: string = process.cwd()): string {
  return path.resolve(cwd, ...LEGACY_ARTIFACT_ROOT_DIRS);
}

/** `abs` 是否「等于产物根」或「落在产物根之下」。
 *  用 `path.sep` 收边界：`abs.startsWith(root)` 这种写法会把同级的
 *  `public/generatedX` 也算进来（前缀相同，并不是子路径）。
 *  第二个参数允许换一格比（素材库拿 `materials/` 当根来判同一件事），
 *  判据仍只有这一处。 */
export function isWithinGeneratedRoot(abs: string, root?: string): boolean {
  if (root !== undefined) {
    return isWithinRoot(abs, root);
  }
  return [generatedRoot(), ...generatedPreviousRoots()].some((candidate) =>
    isWithinRoot(abs, candidate),
  );
}

function isWithinRoot(abs: string, root: string): boolean {
  return abs === root || abs.startsWith(root + path.sep);
}

/** 素材库子层（用户手工丢进盘的文件）。归属判据在 `materials.ts`，位置在这里。 */
export function materialsRoot(root: string = generatedRoot()): string {
  return path.join(root, "materials");
}

/** 内容寻址对象库子层（FR-TM-06）：`generated/objects/sha256/<前两位>/<完整 sha256>`。 */
export function casObjectsRoot(root: string = generatedRoot()): string {
  return path.join(root, CAS_OBJECTS_SUBDIR, CAS_ALGORITHM);
}

/** 一个 CAS 对象的磁盘绝对路径；哈希不是 64 位小写 hex 时返回 null。 */
export function casObjectDiskPath(sha256: string, root: string = generatedRoot()): string | null {
  if (!isSha256Hex(sha256)) {
    return null;
  }
  return path.join(casObjectsRoot(root), sha256.slice(0, 2), sha256);
}

/** 参考素材库子层（姿势 / 服装 / 人像三库）：素材一次性导入，按
 *  `reference-library/<kind>/` 落盘（与资产库 `assets/`、角色库 `character-library/`
 *  同口径，走产物根通道）。此前这一层只有一个组件里的字面量
 *  `"generated/reference-library"`（`revealDataDir` 拿它调 `setting.revealPath`），
 *  布局判据扫到时它不在任何登记里 —— 补成子层根函数，调用点改为从这取。 */
export function referenceLibraryRoot(root: string = generatedRoot()): string {
  return path.join(root, "reference-library");
}

/** 成片与配乐的子层。写侧（`compose-film`）、上传侧（`/api/film/bgm`）与归属判据
 *  （`output-access` 的 `films/bgm` 无主条目）都从这里派生。 */
export function filmsRoot(root: string = generatedRoot()): string {
  return path.join(root, "films");
}

export function filmBgmRoot(root: string = generatedRoot()): string {
  return path.join(filmsRoot(root), "bgm");
}

/** 「地址 → 磁盘绝对路径」的唯一映射。两种形状都吃：写侧的 `/api/generated/…`
 *  与静态直发时代留在老数据里的 `/generated/…`。
 *
 *  返回 `null` 的两种情况由调用点各自处置（口径同 `taskOutputDir()`：判据只写一份、
 *  处置留在调用点）：「这根本不是产物地址」与「解出来的位置在产物根之外」。
 *
 *  剥 `api/` 那一段是这条判据存在的理由：`compose-steps.ts` 曾只剥前导斜杠，
 *  于是执行器写进 `TaskImage.localPath` 的 `/api/generated/…` 被解析成
 *  `public/api/generated/…`（该目录不存在），ffmpeg 每次都报「没有这个文件」，
 *  「合成成片」对每一条镜头必败。
 *
 *  主根 + 只读 `previousRoots`：主根里没有该文件时按顺序回退到 `previousRoots`
 *  查已有文件（换根后历史 `/api/generated/...` 地址仍可读）；新写只使用主根。
 *  文件在主根与回退根都不存在时返回主根路径，保持既有调用方「路径可算」的语义。
 *
 *  百分号编码：地址由请求方/画布数据给，坏编码不是越权，但也不能顺着半截字符串
 *  去读盘 —— 判成「不是产物地址」。`path.resolve` 会把以 `/` 开头的残留段当绝对路径，
 *  那种位置一定在根外，因此同样落到 `null`。 */
function resolveWithinRoots(
  decoded: string,
  root: string,
  previousRoots: ReadonlyArray<string>,
): string | null {
  const normalized = path.normalize(decoded);
  const primary = path.resolve(root, normalized);
  if (!isWithinRoot(primary, root)) {
    return null;
  }
  if (fs.existsSync(primary)) {
    return primary;
  }
  for (const previous of previousRoots) {
    if (previous === root) {
      continue;
    }
    const candidate = path.resolve(previous, normalized);
    if (isWithinRoot(candidate, previous) && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return primary;
}

function resolveCasDiskPath(
  sha256: string,
  root: string,
  previousRoots: ReadonlyArray<string>,
): string | null {
  if (!isSha256Hex(sha256)) {
    return null;
  }
  const relative = [sha256.slice(0, 2), sha256];
  const primaryCas = path.join(casObjectsRoot(root), ...relative);
  if (fs.existsSync(primaryCas)) {
    return primaryCas;
  }
  for (const previous of previousRoots) {
    if (previous === root) {
      continue;
    }
    const candidate = path.join(casObjectsRoot(previous), ...relative);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return primaryCas;
}

export function artifactDiskPath(
  url: string,
  root: string = generatedRoot(),
  previousRoots: ReadonlyArray<string> = generatedPreviousRoots(),
): string | null {
  const matched = /^\/(?:api\/)?generated\/(?<matched>.+)$/.exec(url)?.groups?.["matched"];
  if (matched === undefined) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(matched);
  } catch {
    return null;
  }
  const slashNormalized = decoded.replaceAll("\\", "/");
  if (
    slashNormalized === CAS_OBJECTS_SUBDIR ||
    slashNormalized.startsWith(`${CAS_OBJECTS_SUBDIR}/`)
  ) {
    const sha256 = casSha256FromSegments(slashNormalized.split("/"));
    return sha256 === null ? null : resolveCasDiskPath(sha256, root, previousRoots);
  }
  return resolveWithinRoots(decoded, root, previousRoots);
}

/** 任务产物目录的绝对路径；当 `taskId` / `projectId` 的形状会让结果落到产物根
 *  之外、或**根本就不是一个任务目录**（空串、`.` —— 解析结果就是产物根本身）时
 *  返回 `null`（而不是抛）。
 *
 *  为什么这里比 `isWithinGeneratedRoot()` 还严一档：调用点拿它做的是
 *  `fs.rm(dir, { recursive: true })` 与「在文件夹里打开」，把产物根本身当成
 *  某个任务的目录返回，等于允许「删掉全部产物」或把整个根暴露给用户。
 *  越界的处置方式三个调用点各不相同，所以判据只写一次、处置留在调用点。 */
export function taskOutputDir(
  taxonomy: ArtifactTaxonomy,
  taskId: string,
  root: string = generatedRoot(),
): string | null {
  const segments = taskOutputSegments(taxonomy, taskId);
  /* 逐段判合法，不能只靠「解析后在根内」：三级分类多出两层后，
   * `../../evil` 这样的 taskId 会被上面的目录吃掉两段、解析结果仍在根内，
   * 于是 `fs.rm` 拿到一个不是预期任务的目录 —— 越界闸必须按段收。 */
  if (
    segments.some(
      (seg) =>
        seg === "" ||
        seg === "." ||
        seg === ".." ||
        seg.includes("/") ||
        seg.includes("\\") ||
        path.isAbsolute(seg),
    )
  ) {
    return null;
  }
  const abs = path.resolve(root, ...segments);
  if (abs === root) {
    return null;
  }
  return isWithinGeneratedRoot(abs, root) ? abs : null;
}

/** 按 `taskId` 在三级分类布局里反查产物目录 —— 删除链的兜底（`localPath` 无从反推时用）。
 *
 *  正常路径从库里的地址反推（{@link taskDirFromLocalPath}），但「产物已落盘、终态还没
 *  写库」那一瞬被取消 / 被对侧收口的任务没有 TaskImage 行，反推不到任何东西，目录却
 *  真实留在盘上。taskId 是三级目录的最后一层，所以把「媒体类型 → 模型 → 模式」走一遍
 *  就能找回来。每个候选仍过 `taskOutputDir()` 那一道越界闸，坏形状的 taskId 直接空返回。 */
export function taskOutputDirsByTaskId(
  taskId: string,
  root: string = generatedRoot(),
): Array<string> {
  if (taskId === "" || taskId === "." || taskId === ".." || /[\\/]/.test(taskId)) {
    return [];
  }
  const dirs: Array<string> = [];
  for (const mediaType of TASK_MEDIA_TYPES) {
    for (const modelName of subdirectories(path.join(root, mediaType))) {
      for (const modeCode of subdirectories(path.join(root, mediaType, modelName))) {
        const dir = taskOutputDir({ mediaType, modelName, modeCode }, taskId, root);
        if (dir !== null && isDirectory(dir)) {
          dirs.push(dir);
        }
      }
    }
  }
  return dirs;
}

function subdirectories(dir: string): Array<string> {
  try {
    const names: Array<string> = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        names.push(entry.name);
      }
    }
    return names;
  } catch {
    /* 该层还不存在（没写过这一档媒体 / 模型）：空清单，不是错误。 */
    return [];
  }
}

function isDirectory(abs: string): boolean {
  try {
    return fs.statSync(abs).isDirectory();
  } catch {
    /* 候选路径不在盘上：不算命中。 */
    return false;
  }
}

/** 从已落库的 `localPath` 反推任务产物目录（删任务 / 打开文件夹用）。
 *
 *  比重新按元数据算一档更稳：库里的地址就是写侧当时真正落盘的形状，连迁移前
 *  的旧平铺目录也认得（`/api/generated/<taskId>/img_0.png` → 那一层的父目录）。
 *  解析不出或越界时返回 `null`，由调用点按各自的越界语义处置。 */
export function taskDirFromLocalPath(
  localPath: string | null | undefined,
  root: string = generatedRoot(),
): string | null {
  if (localPath === null || localPath === undefined || localPath === "") {
    return null;
  }
  const file = artifactDiskPath(localPath, root);
  return file === null ? null : path.dirname(file);
}
