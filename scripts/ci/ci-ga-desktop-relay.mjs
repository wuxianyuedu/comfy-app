#!/usr/bin/env node
/* sequential-await: 逐个串行上传：共享同一个 release_id，且失败即停不并发放大 */
/**
 * `ci-ga-desktop-relay.mjs` —— GA 桌包档收尾把**构建成品**回传到 CNB 侧（ISSUE #3607）。
 *
 * ## 它补的是哪一格
 *
 * `pnpm tauri build`（`package-desktop.yml`）已经在 GA 的 Windows runner 上产出两类成品，
 * 但它们的落点此前只有 GitHub：run artifact（14 天、按 run 翻）+ 滚动 `nightly` Release。
 * 用户是在 **CNB** 这一侧提诉求、拿包的（ISSUE #3607：本地双击 `build-all.ps1` 得 release
 * 壳，希望「这步的产物能在 CNB 侧执行和获取」）。GitHub 对这条链是镜像仓，不是取包地。
 *
 * 本格把同一份成品复制到 CNB 的滚动 `nightly` Release —— 站内、按名字取、每天都指向
 * 最新一份。与 #3437 的日志搬运、#3102 一族的结论回调同一条「GA 写 / CNB 站内读」分工，
 * 载荷从日志/结论换成真正的二进制成品。
 *
 * ## #3607 的「纯壳」那一半（本地 dev server 照用）
 *
 * 诉求原文要的是 `tools/build/build-all.ps1` 产出的**release 壳**本身（连本地 dev
 * server、免去本地编壳）。`pnpm tauri build` 在编出 nsis/msi 之前先编出的
 * `src-tauri/target/release/app.exe` 就是它：启动页已编译期内嵌、不依赖外挂的
 * `static/**`（那层是打包器后才挂上的资源目录）。把这个 app.exe 单独放进项目检出根，
 * 壳推得出项目根 ⇒ `ensure_launch_mode` 判 prebuilt ⇒ 自编排起 `dev-launcher.mjs`
 * （§1.5），页面由本地 dev server 提供 —— 与本地 `build-tauri-release.ps1` 编出来的
 * 是同一种东西。所以本格额外回传一个**单文件** `ComfyAPP-shell.exe`（从盘上真读
 * `target/release/app.exe`，不重编、不打包、不改名 tauri 生成的名字），
 * 与三类完整成品并列；下载后放进 `src-tauri/target/release/app.exe` 即可用
 * `tools/start/start-tauri.ps1` / 根目录快捷方式启动。随纯壳同发一份
 * `ComfyAPP-shell-build-info.json`（构建时间 / commit / run / 大小 / sha256，
 * ISSUE #4056）：取壳侧 `fetch-daily-shell.mjs` 同址取回并展示、对账。
 *
 * ## 为什么用 CNB Release（不是制品库 / Issue 附件）
 *
 *   · Release 附件有**稳定下载 URL**（`/{repo}/-/releases/download/{tag}/{filename}`），
 *     人点开就能拿，正好对位「方便获取」；
 *   · 滚动 tag + `overwrite` = 每天一份最新，不堆历史（与 GA nightly 同形）；
 *   · 制品库（npm / generic / OCI）要客户端、要包格式，安装包是裸 exe/msi/zip，不适配；
 *   · Issue/PR 附件（#3437 那套）随评论「发布」才可读、按 PR 号找，不是成品的长久落点。
 *
 * ## 上传链路（Swagger 逐格坐实，`repo-release:rw`）
 *
 *   1. `GET /{repo}/-/releases/tags/nightly`：拿到滚动 tag 的 `id`；404 ⇒ 第 2 步建。
 *   2. `POST /{repo}/-/releases`（缺席时）：`{tag_name, name, prerelease:true, body,
 *      target_commitish}` ⇒ `id`。`target_commitish` 是服务端硬必填（swagger 的
 *      `PostReleaseForm` 有这个 property 却没标进 `required`，按 schema 抄字段极易漏）：
 *      `nightly` 这个 tag 本不存在，服务端要基于它给 tag 定目标提交 / 自动建 tag，
 *      漏带就是 400 `target_commitish is required`（ISSUE #3611 现场）。缺省取默认分支
 *      `MASTER_REF`（CNB 与镜像仓同名），可由 `CNB_RELEASE_TARGET` 覆盖；**不用
 *      `GITHUB_SHA`** —— 那是镜像仓的 commit，CNB 仓未必有同一个 sha。
 *   3. 对每个文件 `POST /{repo}/-/releases/{id}/asset-upload-url`
 *      `{asset_name, size, overwrite:true}` ⇒ `{upload_url, verify_url}`。
 *   4. `PUT <upload_url>`：二进制正文（`Content-Type: application/octet-stream`、
 *      `Content-Length`），**不带 Authorization**（预签名 URL 自带授权，见 cnb CLI 的 Yy）。
 *      这一跳送的是几十 MB 二进制、跨网，墙钟按 {@link PUT_TIMEOUT_MS}（分钟级）
 *      给，不用 `cnbRequest` 那档 30/60s 的 JSON 请求口径；超时 / 网络类失败按
 *      `isRetryableFetchFailure` 重试（ISSUE #3621 现场：60s 一次 `TimeoutError` 就
 *      整格交账，且 PUT 挂掉会留一个未确认的空资产），认证 / HTTP 类不重试。
 *   5. `POST /{repo}/-/releases/{id}/asset-upload-confirmation/{upload_token}/{asset_path}?ttl=0`：
 *      `upload_token` / `asset_path` 从 `verify_url` 的路径尾段拆（CLI 明示这一口径）。
 *      确认之后附件才正式关联到版本；`ttl=0` = 永久（滚动 tag 自己轮替，不靠 TTL 淘汰）。
 *
 * ## 边界（与 `ci-ga-logs-relay.mjs` 同一口径）
 *
 *   · **不碰构建结论**：workflow 那一步带 `continue-on-error: true`。回传失败只多一行
 *     读数 + 本 step 红，绝不反过来把「桌包打出来了」判成失败，也不改本 run 的 conclusion。
 *   · **前提不全 ⇒ 没判过（2）**，不是绿：缺令牌 / 仓库 / 成品目录 / 一个成品都没有，
 *     都退 2 并逐条点名。「今天没有新包」与「今天没能把包放出去」在日志里逐字不同。
 *   · **令牌不落日志**（硬规则 17）：失败回话体先过 `redact`，令牌形状抹成 `<redacted>`。
 *   · **不猜成品名**：从盘上真读，nsis/msi 按扩展名收、portable zip 按固定落点收，
 *     文件名随 tauri 版本变化不写死。
 *
 * ## 用法（`package-desktop.yml` 的收尾 step）
 *
 * ```text
 * node scripts/ci/ci-ga-desktop-relay.mjs            # 前提全从 env 读
 * node scripts/ci/ci-ga-desktop-relay.mjs --dry-run  # 只打印计划，一条网络都不发
 * ```
 *
 * env：`CNB_RELEASE_TOKEN`（`repo-release:rw`，写 CNB Release；**专用**，不给其它令牌扩权）、
 * `CNB_REPO_SLUG`、`CNB_API_ENDPOINT`（缺省 `https://api.cnb.cool`）、
 * `GITHUB_RUN_ID` / `GITHUB_SHA`（进 Release 描述与文件名，便于追哪一跑）、
 * `DESKTOP_BUNDLE_DIR`（缺省 `src-tauri/target/release/bundle`）、
 * `DESKTOP_PORTABLE`（缺省 `portable/ComfyAPP-portable.zip`）、
 * `DESKTOP_SHELL_EXE`（缺省 `src-tauri/target/release/app.exe`；**纯壳**单文件）、
 * `CNB_RELEASE_TARGET`（缺省默认分支 `master`；建 `nightly` tag 时的 `target_commitish`）。
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { CODE, MASTER_REF } from "./ci-github-mirror-push.mjs";
import {
  ensureRelease,
  RELEASE_TAG,
  SHELL_ASSET_NAME,
  uploadAsset,
} from "./ci-ga-desktop-release.mjs";
import { shellInputsHash, shellInputTargets } from "../launcher-core/shell-inputs.mjs";
import { scriptArgs } from "../lib/cli.mjs";

export {
  ensureRelease,
  parseVerifyUrl,
  putAsset,
  PUT_MAX_ATTEMPTS,
  PUT_TIMEOUT_MS,
  RELEASE_TAG,
  redact,
  SHELL_ASSET_NAME,
  uploadAsset,
} from "./ci-ga-desktop-release.mjs";

/**
 * 纯壳的**构建信息**附件（ISSUE #4056）：与纯壳同一份 nightly 同发。取壳的人按
 * 同一个下载地址取它，就能答出「这份 exe 是什么时候、哪一笔（commit/run）构建的」，
 * 并对到手字节做 sha256 / 大小对账 —— 不再是「拉下来不知道什么时候构建的」。
 */
export const SHELL_BUILD_INFO_ASSET = "ComfyAPP-shell-build-info.json";

/** 安装包扩展名（`pnpm tauri build` 的 bundle 主形，Windows）。 */
const INSTALLER_EXTENSIONS = new Set([".exe", ".msi"]);

/**
 * 收集的单个成品：`assetName` 是上传时的附件名（带形态前缀，避免 nsis/msi 同名撞车），
 * `absPath` / `bytes` 供 PUT 与 `size` 用。`kind: "shell-meta"` 是纯壳的构建信息附件
 * （JSON 小文件，随纯壳同发，见 {@link SHELL_BUILD_INFO_ASSET}）。
 *
 * @typedef {{assetName: string, absPath: string, bytes: number, kind: "installer" | "portable" | "shell" | "shell-meta"}} BundleFile
 */

/**
 * 收前提。任一缺席都攒进 `reasons`（不抛、不静默补默认值）。
 *
 * `token` 专用 `CNB_RELEASE_TOKEN`（`repo-release:rw`）—— 复用 `CNB_ISSUE_TOKEN`
 * （`repo-notes:rw`）会 403，给它扩权又违反最小权限；这枚是新配的、只服务本格。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{ok:true, token:string, repo:string, endpoint:string, runId:string, sha:string, bundleDir:string, portable:string, shellExe:string, targetCommitish:string} | {ok:false, reasons:string[]}}
 */
export function resolveDesktopRelayContext(env) {
  const token = String(env["CNB_RELEASE_TOKEN"] ?? "").trim();
  const repo = String(env["CNB_REPO_SLUG"] ?? "").trim();
  const endpoint = String(env["CNB_API_ENDPOINT"] || "https://api.cnb.cool").replace(/\/+$/u, "");
  const runId = String(env["GITHUB_RUN_ID"] ?? "").trim();
  const sha = String(env["GITHUB_SHA"] ?? "").trim();
  const bundleDir = String(env["DESKTOP_BUNDLE_DIR"] || "src-tauri/target/release/bundle").trim();
  const portable = String(env["DESKTOP_PORTABLE"] || "portable/ComfyAPP-portable.zip").trim();
  const shellExe = String(env["DESKTOP_SHELL_EXE"] || "src-tauri/target/release/app.exe").trim();
  /* 建 nightly tag 的 target_commitish：缺省默认分支，env 可覆盖（不用 GITHUB_SHA，见文件头）。 */
  const targetCommitish = String(env["CNB_RELEASE_TARGET"] ?? "").trim() || MASTER_REF;
  /** @type {string[]} */
  const reasons = [];
  if (!token) {
    reasons.push("`CNB_RELEASE_TOKEN` 缺席（写 CNB Release 要 repo-release:rw）");
  }
  if (!repo) {
    reasons.push("`CNB_REPO_SLUG` 缺席");
  }
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  return {
    bundleDir,
    endpoint,
    ok: true,
    portable,
    repo,
    runId,
    sha,
    shellExe,
    targetCommitish,
    token,
  };
}

/**
 * 从盘上真读两类成品，不硬编码 tauri 生成的文件名。
 *
 * 安装包：递归 `bundleDir`，只收 `.exe` / `.msi`；附件名带 `nsis-` / `msi-` 前缀，
 * 免得两种打包器偶然同名互相覆盖。免安装版：单个固定落点的 zip。
 *
 * @param {{bundleDir: string, portable: string, shellExe?: string}} paths
 * @param {string} cwd 相对落点的解析根
 * @returns {BundleFile[]}
 */
export function collectBundles({ bundleDir, portable, shellExe }, cwd = process.cwd()) {
  /** @type {BundleFile[]} */
  const files = [];
  const root = path.resolve(cwd, bundleDir);
  if (fs.existsSync(root)) {
    /** @param {string} dir @param {string} rel */
    const walk = (dir, rel) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(abs, relPath);
        } else if (INSTALLER_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          const kind = path.basename(rel).toLowerCase();
          const prefix = path.basename(path.dirname(relPath)).toLowerCase() || kind;
          files.push({
            absPath: abs,
            assetName: `${prefix}-${entry.name}`,
            bytes: fs.statSync(abs).size,
            kind: "installer",
          });
        }
      }
    };
    walk(root, "");
  }
  const portableAbs = path.resolve(cwd, portable);
  if (fs.existsSync(portableAbs) && fs.statSync(portableAbs).isFile()) {
    files.push({
      absPath: portableAbs,
      assetName: path.basename(portableAbs),
      bytes: fs.statSync(portableAbs).size,
      kind: "portable",
    });
  }
  /* 纯壳单文件：从盘上真读，不重编、不打包、不猜 tauri 生成名。资产名固定，
   * 与安装版 / 免安装版分列 —— 拿包的人一眼分得出「完整成品」与「只编壳」。 */
  if (shellExe) {
    const shellAbs = path.resolve(cwd, shellExe);
    if (fs.existsSync(shellAbs) && fs.statSync(shellAbs).isFile()) {
      files.push({
        absPath: shellAbs,
        assetName: SHELL_ASSET_NAME,
        bytes: fs.statSync(shellAbs).size,
        kind: "shell",
      });
    }
  }
  return files.sort((a, b) => a.assetName.localeCompare(b.assetName));
}

/**
 * 造纯壳的**构建信息**附件内容（ISSUE #4056）：`built_at` 是回传时刻（与构建同一跳，
 * 差以分钟计），`commit` / `run_id` 来自本跑 env，`sha256` / `size` 从盘上那份 exe
 * **现算** —— 下载侧拿它对账，就知道到手的 exe 是不是清单里那一份。
 * `inputs_hash` 是当前检出的壳输入内容指纹（与本地编壳写戳记同一口径），
 * 取壳侧据此把 nightly 壳的时效判据从 mtime 升级为内容指纹。
 *
 * @param {{absPath: string, bytes: number}} shell 盘上的纯壳（collectBundles 的 shell 项）
 * @param {{runId: string, sha: string, root?: string}} meta 本跑的 run / commit 读数与检出根
 * @returns {{json: string, sha256: string}} 附件正文与 exe 的 sha256（测试对账用）
 */
export function buildShellInfo(shell, meta) {
  const sha256 = createHash("sha256").update(fs.readFileSync(shell.absPath)).digest("hex");
  const root = meta.root ?? process.cwd();
  const payload = {
    asset: SHELL_ASSET_NAME,
    built_at: new Date().toISOString(),
    commit: meta.sha,
    inputs_hash: shellInputsHash(shellInputTargets(root), root),
    run_id: meta.runId,
    sha256,
    size: shell.bytes,
    tag: RELEASE_TAG,
  };
  return { json: `${JSON.stringify(payload, null, 2)}\n`, sha256 };
}

/**
 * 主流程：收前提 → 收成品 → 拿/建 Release → 逐个上传 → 确认。
 *
 * @param {{argv?:string[], env?:Record<string,string|undefined>, fetchImpl?:typeof fetch, log?:(l:string)=>void, cwd?:string, sleep?:(ms:number)=>Promise<void>, maxPutAttempts?:number}} io
 * @returns {Promise<number>} 0 送达 / 1 失败 / 2 没判过
 */
export async function main(io = {}) {
  const env = io.env ?? process.env;
  const argv = io.argv ?? scriptArgs();
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const fetchImpl = io.fetchImpl ?? fetch;
  const cwd = io.cwd ?? process.cwd();
  const dryRun = argv.includes("--dry-run");
  const ctx = resolveDesktopRelayContext(env);
  if (!ctx.ok) {
    for (const r of ctx.reasons) {
      log(`[ga-desktop-relay] 没判过：${r}`);
    }
    return CODE.NO_FACT;
  }
  const files = collectBundles(
    { bundleDir: ctx.bundleDir, portable: ctx.portable, shellExe: ctx.shellExe },
    cwd,
  );
  if (files.length === 0) {
    log(
      `[ga-desktop-relay] 没判过：${ctx.bundleDir} 下没有安装包、也没有 ${ctx.portable}、` +
        `也没有 ${ctx.shellExe}（纯壳）—— 构建那一格没打出产物，或落点改了没同步本脚本`,
    );
    return CODE.NO_FACT;
  }
  log(
    `[ga-desktop-relay] 计划回传 ${String(files.length)} 份成品到 CNB ${ctx.repo} ` +
      `滚动 Release「${RELEASE_TAG}」：${files.map((f) => f.assetName).join(", ")}`,
  );
  if (dryRun) {
    log("[ga-desktop-relay] DRY-RUN：一条网络都不发");
    return CODE.OK;
  }
  const relayCtx = { endpoint: ctx.endpoint, repo: ctx.repo, token: ctx.token };
  /* sleep / maxPutAttempts 只给二进制 PUT 的重试用；用例注入假 sleep 不真等，
   * 主流程其它跳仍走真实 fetch。 */
  const wiring = {
    ctx: relayCtx,
    fetchImpl,
    log,
    maxAttempts: io.maxPutAttempts,
    sleep: io.sleep,
  };
  const release = await ensureRelease(wiring, {
    runId: ctx.runId,
    sha: ctx.sha,
    targetCommitish: ctx.targetCommitish,
  });
  if (!release.ok) {
    log(`[ga-desktop-relay] 回传失败：${release.detail}`);
    return CODE.FAIL;
  }
  for (const file of files) {
    const done = await uploadAsset(wiring, release.id, file);
    if (!done.ok) {
      log(`[ga-desktop-relay] 回传失败：${done.detail}`);
      return CODE.FAIL;
    }
  }
  /* 纯壳的构建信息附件（ISSUE #4056）：随纯壳同发。它失败也按失败交账（本 step
   * continue-on-error，不会拦构建结论），不许「说了要给构建信息却悄悄没给」。 */
  const shellFile = files.find((f) => f.kind === "shell");
  if (shellFile) {
    const info = buildShellInfo(shellFile, { root: cwd, runId: ctx.runId, sha: ctx.sha });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ga-desktop-shell-info-"));
    try {
      const infoPath = path.join(tmpDir, SHELL_BUILD_INFO_ASSET);
      fs.writeFileSync(infoPath, info.json);
      const done = await uploadAsset(wiring, release.id, {
        absPath: infoPath,
        assetName: SHELL_BUILD_INFO_ASSET,
        bytes: Buffer.byteLength(info.json, "utf8"),
        kind: "shell-meta",
      });
      if (!done.ok) {
        log(`[ga-desktop-relay] 回传失败：构建信息附件（${SHELL_BUILD_INFO_ASSET}）${done.detail}`);
        return CODE.FAIL;
      }
    } finally {
      fs.rmSync(tmpDir, { force: true, recursive: true });
    }
  }
  log(
    `[ga-desktop-relay] 已搬到 CNB：${ctx.repo} 的滚动 Release「${RELEASE_TAG}」 · ` +
      `${String(files.length)} 份 · run ${ctx.runId || "noid"} · ` +
      `下载 ${ctx.endpoint}/${ctx.repo}/-/releases/download/${RELEASE_TAG}/<文件名>`,
  );
  if (files.some((f) => f.kind === "shell")) {
    log(
      `[ga-desktop-relay] 纯壳 ${SHELL_ASSET_NAME}：下载后放进项目检出根的 ` +
        "src-tauri/target/release/app.exe（与本地 build-tauri-release.ps1 同一落点），" +
        "双击由壳自编排起本地 dev server —— 不用装完整桌包、不用 npm 包前端。",
    );
  }
  return CODE.OK;
}

/* 直接执行（被 import 做单测时不跑）。 */
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    /** @param {unknown} error */ (error) => {
      console.error(`[ga-desktop-relay] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
