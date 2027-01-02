import { type NextRequest, NextResponse } from "next/server";

import { rejectUnguardedSideEffectRead } from "~/server/lib/read-side-effect-guard";
import { cacheJson } from "~/lib/server-cache";
import {
  RECOMPILE_ROOTS,
  RESTART_ROOTS,
  compareGroup,
  scanGroup,
  type GroupFingerprints,
} from "~/lib/shell/update-check-scan.server";

/* 运行期「本地更新」检测：桌面壳开着时前端源码 src/ 由 dev server HMR 热更、无需打扰，但有一批「改完当前窗口不生效、得重启」的文件 —— Rust 源码 / tauri.conf.json /
 * splash.html 需重编壳再重启，.env / pnpm 配置 / package.json / lockfile 需重启 dev server（startup-hotreload.md §2 第 2 列）。本路由被前端轮询：首次请求时扫描成基线
 *（模块级单例，近似 dev server 启动时刻），之后每次 GET 与当前扫描比对，回报「哪一组、具体哪些文件」在运行期被改过，前端据此弹安静的应用内提示。
 * 扫描与比对（含内容指纹判脏）在 `~/lib/shell/update-check-scan.server`：判据可被用例真跑。 */

const REPO_ROOT = process.cwd();

/** 指纹缓存的窗口（毫秒）：扫描成本随 `src-tauri/` 的规模增长，同一窗口内多次
 *  请求（多开页签 / 手动「立即检测」与轮询撞在一起）只扫一次、其余共享同一次扫描。
 *  窗口取得比轮询间隔（30s）短一个量级 —— 用户改完文件点「立即检测」等不到 3s 就
 *  看到新结论，而 3s 之内的并发请求不再各自扫一遍全仓。 */
const SCAN_CACHE_MS = 3000;

/** 指纹缓存的键（常量：缓存的是「此刻这棵树的指纹」，与基线无关 —— 基线在下方
 *  模块级单例里，两个东西的生命周期不同，不能混成一个键）。 */
const SCAN_CACHE_KEY = "update-check:scan";

/**
 * 模块级基线：首次被请求时定格为「当前文件状态」，此后任何一次改动都相对
 * 它判定（近似 dev server 启动时刻的快照，dev server 重启后基线自然重置）。
 */
let baseline: {
  recompile: GroupFingerprints;
  restart: GroupFingerprints;
} | null = null;

/** 真正扫描一次全仓指纹。 */
async function scanGroups(): Promise<{ recompile: GroupFingerprints; restart: GroupFingerprints }> {
  const [restart, recompile] = await Promise.all([
    scanGroup(RESTART_ROOTS, REPO_ROOT),
    scanGroup(RECOMPILE_ROOTS, REPO_ROOT),
  ]);
  return { recompile, restart };
}

/** 扫一次全仓指纹（默认经 3s 缓存 + 单飞）；`fresh` 为显式手动检测绕过缓存，
 *  但仍在同一道限流闸内（见 GET 开头的守卫）。 */
async function scanNow(
  fresh = false,
): Promise<{ recompile: GroupFingerprints; restart: GroupFingerprints }> {
  if (fresh) {
    return await scanGroups();
  }
  return await cacheJson(SCAN_CACHE_KEY, SCAN_CACHE_MS, scanGroups);
}

export async function GET(req: NextRequest) {
  /* 本端点刻意不挂鉴权（本机单用户形态下 `requireRequestUser` 本来也只回落到演示用户，
   * 不构成边界，见 PRODUCTION-GAPS 的「`/api/update-check` 无鉴权」那条定性）。但它的
   * GET 有重副作用（扫全仓指纹），所以那道防跨站 / 压测的闸照挂。 */

  /* 这道闸（跨站 / 非回环 → 限流）：本端点的 GET 每次要对 RESTART_ROOTS /
   * RECOMPILE_ROOTS 做文件指纹扫描（成本随仓库规模增长）。无 Origin 的 `<img>` /
   * 导航形态绕得过写端点那套同源判据，所以这里另走重副作用读端点的闸
   * （10s / 30 次：前端 30s 一拍的轮询 + 手动「立即检测」，预算只挡压测不挡界面）。 */
  const blocked = rejectUnguardedSideEffectRead(req, "update-check", 30);
  if (blocked !== null) {
    return blocked;
  }

  const currentBaseline = baseline;
  const current = await scanNow(req.nextUrl.searchParams.get("fresh") === "1");
  const restart = compareGroup(current.restart, currentBaseline?.restart);
  const recompile = compareGroup(current.recompile, currentBaseline?.recompile);
  const groups = [
    {
      key: "restart",
      label: "重启生效",
      hint: "需重启应用（dev server）才生效",
      dirty: restart.dirty,
      files: restart.files,
    },
    {
      key: "recompile",
      label: "重编壳生效",
      hint: "需重编壳后重启才生效（cargo build --release --features custom-protocol）",
      dirty: recompile.dirty,
      files: recompile.files,
    },
  ];

  // 尚未有基线时（首次请求）先定格基线，本次不当作「检测到更新」。
  if (!currentBaseline) {
    baseline = {
      recompile: current.recompile,
      restart: current.restart,
    };
  }

  const dirty = groups.some((g) => g.dirty);
  return NextResponse.json({
    ok: true,
    /** 基线是否已建立（首轮请求前为 false，前端据此跳过空轮询提示） */
    armed: !!currentBaseline,
    dirty,
    groups,
  });
}
