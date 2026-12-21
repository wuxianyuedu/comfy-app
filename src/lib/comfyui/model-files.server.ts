/**
 * `model-files.server.ts` — 模型行 → 磁盘文件的定位（#5817 模型详情侧栏）。
 *
 * 模型库的权威清单来自 ComfyUI 的 `GET /api/models/<folder>`（只有文件名，没有路径 /
 * 体积）。本模块把「目录名 + 文件名」还原成磁盘上的绝对路径，并 stat 出体积；
 * 路径解析按 ComfyUI 的真实发现顺序走：
 *
 *   1. `<comfyuiPath>/models/<folder>/<fileName>`（标准布局 / 桌面实例的嵌套 ComfyUI）；
 *   2. 桌面实例声明的共享目录（`resolveDesktopStoragePaths` 的 `modelDir` / `sharedModelDirs`）；
 *   3. 非桌面形态回退 `extra_model_paths.yaml`（base 目录与实例根两处候选）。
 *
 * 文件不存在不是错误：共享目录被移走、模型外部删除都会走到这里 —— 调用方把
 * 「找不到」显示成详情里的「—」，而不是让整个列表查询失败（硬规则 4 的失败出口
 * 在 UI 层，不由一次 stat 决定）。
 *
 * §18.4 第二类（`.server.ts`）：只有服务端路由能用，客户端不引。
 */
import fs from "node:fs";
import path from "node:path";

import { parseExtraModelPathsYaml } from "./desktop-storage-paths";
import { resolveDesktopStoragePaths } from "./desktop-storage-paths.server";

/** 一条模型文件在磁盘上的事实（列表 / 详情只读这三项）。 */
export type ModelFileLocation = {
  /** 文件绝对路径（找不到时为 null，由调用方决定怎么显示）。 */
  filePath: string | null;
  /** 文件体积（字节；找不到时为 null）。 */
  fileSize: number | null;
  /** 文件所在目录（「打开所在目录」动作的落点；找不到时同样为 null）。 */
  folderPath: string | null;
};

/** 空定位（列表行找不到文件时的统一形状）。 */
export const EMPTY_MODEL_FILE: ModelFileLocation = {
  filePath: null,
  folderPath: null,
  fileSize: null,
};

/**
 * 「这个路径能被交给文件管理器吗」的探针（#5817）：存在 **且** 在某个模型根之内。
 *
 * 不能复用设置页 `revealPath` 的 `projectScopedProbe` —— 那个把范围限在**检出目录**
 * （模型在 ComfyUI 安装目录，天然在外），直接用会让「打开目录 / 定位文件」两个按钮
 * 在任何正常安装上都失败。这里把白名单换成**本模型库解析出的模型根**：越出根
 * （含通过符号链接跳出）一律拒，与 `revealPath` 同一条「默认拒绝」的方向。
 */
export function modelScopedProbe(roots: ReadonlyArray<string>): (candidate: string) => boolean {
  const realRoots: Array<string> = [];
  for (const root of roots) {
    try {
      realRoots.push(fs.realpathSync(path.resolve(root)));
    } catch {
      /* catch-ignore: 根不存在：不参与白名单（模型文件也不可能在它下面通过 realpath）。 */
    }
  }
  return (candidate) => {
    if (realRoots.length === 0) {
      return false;
    }
    let real: string;
    try {
      real = fs.realpathSync(path.resolve(candidate));
    } catch {
      return false;
    }
    return realRoots.some((root) => {
      const rel = path.relative(root, real);
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
  };
}

export type StatProbe = (candidate: string) => Promise<{ isFile: boolean; size: number } | null>;

/** 默认探针：文件存在且是普通文件才回尺寸；任何异常都按「没有」处理。 */
const diskStat: StatProbe = async (candidate) => {
  try {
    const stat = await fs.promises.stat(candidate);
    return { isFile: stat.isFile(), size: stat.size };
  } catch {
    return null;
  }
};

/** 路径是否严格落在 root 之内（防止 DB 里带 `..` 的文件名越界探测）。 */
function isWithinRoot(root: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * 一个 ComfyUI 根可能对应的**模型根目录**列表（每个根下按 `<folder>/<fileName>`
 * 找；目录本身就叫模型类型时再试 `<fileName>`，见 `findModelFile`）。
 */
export async function resolveModelFileRoots(comfyuiPath: string): Promise<Array<string>> {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const root = (comfyuiPath ?? "").trim();
  if (root === "") {
    return [];
  }
  /* Comfy Desktop 的实例根与源码根差一层 `ComfyUI`：main.py 在谁那儿就以谁为 base。 */
  const baseDir = fs.existsSync(path.join(root, "main.py"))
    ? root
    : fs.existsSync(path.join(root, "ComfyUI", "main.py"))
      ? path.join(root, "ComfyUI")
      : root;
  const roots = new Set<string>([path.join(baseDir, "models")]);

  /* 桌面实例：共享模型目录由 Comfy Desktop 的启动参数 / 元数据声明，自己解析
   * yaml 拿不到新版的 `--extra-model-paths-config`，统一交给既有出口。 */
  const desktop = await resolveDesktopStoragePaths(root);
  if (desktop !== null) {
    roots.add(desktop.modelDir.path);
    for (const dir of desktop.sharedModelDirs) {
      roots.add(dir.path);
    }
    return [...roots];
  }

  /* 非桌面形态：读 base 目录与实例根两处 extra_model_paths.yaml；读不到按没有。 */
  for (const candidate of [
    path.join(baseDir, "extra_model_paths.yaml"),
    path.join(root, "extra_model_paths.yaml"),
  ]) {
    let text: string;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 候选文件逐个尝试，顺序有意义
      text = await fs.promises.readFile(candidate, "utf8");
    } catch {
      continue;
    }
    const parsed = parseExtraModelPathsYaml(text);
    for (const entry of parsed.entries) {
      for (const item of entry.paths) {
        roots.add(path.resolve(entry.basePath, item));
      }
    }
  }
  return [...roots];
}

/**
 * 在一个 ComfyUI 根里定位 `<folder>/<fileName>`。
 *
 * 每个根试两个候选：`<root>/<folder>/<fileName>`（根是 `models/`）与
 * `<root>/<fileName>`（根本身已经是某个模型类型目录，如 `models/loras`）。
 * 后者只在根的最后一段等于 folder 时才试 —— 否则 `<models>/<fileName>` 这种
 * 「文件直接躺在模型根下」的误命中会让详情指到一个不属于该目录的文件。
 */
export async function findModelFile(
  roots: ReadonlyArray<string>,
  folder: string | null,
  fileName: string,
  probe: StatProbe = diskStat,
): Promise<ModelFileLocation> {
  const type = (folder ?? "").trim();
  if (fileName.trim() === "") {
    return EMPTY_MODEL_FILE;
  }
  for (const root of roots) {
    const candidates = [path.join(root, type, fileName)];
    if (type !== "" && path.basename(root) === type) {
      candidates.push(path.join(root, fileName));
    }
    for (const candidate of candidates) {
      if (!isWithinRoot(root, candidate)) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 候选逐个探测，命中即停
      const stat = await probe(candidate);
      if (stat?.isFile) {
        return {
          filePath: candidate,
          folderPath: path.dirname(candidate),
          fileSize: stat.size,
        };
      }
    }
  }
  return EMPTY_MODEL_FILE;
}

/**
 * 给模型列表行补上磁盘定位（路径 / 体积）。根目录只解析一次；文件不存在时
 * 该行三项全 null。`resolveRoots` / `probe` 是测试注入点（不碰真实磁盘 / 真桌面实例）。
 */
export async function enrichModelFiles<T extends { fileName: string; folder: string | null }>(
  rows: ReadonlyArray<T>,
  comfyuiPath: string,
  deps: { probe?: StatProbe; resolveRoots?: (comfyuiPath: string) => Promise<Array<string>> } = {},
): Promise<Array<T & ModelFileLocation>> {
  const resolveRoots = deps.resolveRoots ?? resolveModelFileRoots;
  const roots = await resolveRoots(comfyuiPath);
  if (roots.length === 0) {
    return rows.map((row) => ({ ...row, ...EMPTY_MODEL_FILE }));
  }
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      ...(await findModelFile(roots, row.folder, row.fileName, deps.probe)),
    })),
  );
}
