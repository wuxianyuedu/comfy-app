/* sequential-await: 二进制 PUT 的重试与退避必须逐次等待，不能并行 */
/**
 * CNB Release 上传链的叶子模块：滚动 nightly 的拿/建、预签名 PUT、上传确认。
 *
 * 由 `ci-ga-desktop-relay.mjs` 导入并 re-export，保持原入口导出面不变。
 * 放在独立文件是为了把回传主脚本压到 500 行以内（R5 推荐规模）。
 */
import fs from "node:fs";

import { cnbRequest } from "./ci-ga-logs-relay.mjs";
import { isRetryableFetchFailure } from "./ci-mirror-failure-report.mjs";
import { RETRY_BACKOFF_MS } from "./ci-mirror-retry-policy.mjs";

/** 滚动 tag：每天都指向最新一份，与 GA nightly 同名同义。 */
export const RELEASE_TAG = "nightly";

/** 二进制 PUT 的单次墙钟上限：分钟级（几十 MB 跨网上传，不是 JSON 请求）。 */
export const PUT_TIMEOUT_MS = 300_000;

/** 二进制 PUT 的尝试上限（首跳 + 2 次重试），退避取公共表前两项。 */
export const PUT_MAX_ATTEMPTS = 3;

/** 纯壳单文件附件的固定名（与完整成品分列，方便按名字取）。 */
export const SHELL_ASSET_NAME = "ComfyAPP-shell.exe";

/**
 * 抹掉回话体里的令牌形状（硬规则 17）：精确值、`ghp_`/`github_pat_` 族、Bearer 尾段。
 * 只用在失败话术，成功的 JSON 由调用方按需取字段、不整包回显。
 *
 * @param {string} text
 * @param {string} token
 * @returns {string}
 */
export function redact(text, token) {
  let out = text;
  if (token) {
    out = out.split(token).join("<redacted>");
  }
  return out
    .replaceAll(/gh[pousr]_[A-Za-z0-9_]{20,}/gu, "<redacted>")
    .replaceAll(/github_pat_[A-Za-z0-9_]{20,}/gu, "<redacted>")
    .replaceAll(/Bearer\s+[A-Za-z0-9._-]{12,}/giu, "Bearer <redacted>");
}

/**
 * 从 `verify_url` 拆 `upload_token` / `asset_path`（CLI 明示：这两个 path 参数从
 * 上传地址接口返回的 `verify_url` 里提取）。`asset_path` 可能含 `/`，保留整段。
 *
 * 兼容绝对 URL 与相对路径；命中不了尾段返回 null（调用方判「没判过」，不猜）。
 *
 * @param {string} verifyUrl
 * @returns {{uploadToken: string, assetPath: string} | null}
 */
export function parseVerifyUrl(verifyUrl) {
  if (typeof verifyUrl !== "string" || verifyUrl === "") {
    return null;
  }
  let pathname = verifyUrl;
  try {
    pathname = new URL(verifyUrl).pathname;
  } catch {
    /* 相对 verify_url：直接当路径用。 */
  }
  const marker = "/asset-upload-confirmation/";
  const at = pathname.indexOf(marker);
  if (at === -1) {
    return null;
  }
  const tail = pathname.slice(at + marker.length);
  const slash = tail.indexOf("/");
  if (slash <= 0 || slash === tail.length - 1) {
    return null;
  }
  return {
    assetPath: decodeURIComponent(tail.slice(slash + 1)),
    uploadToken: decodeURIComponent(tail.slice(0, slash)),
  };
}

/**
 * 把一句话收成对象（失败话术用，脱敏 + 截断）。
 *
 * @param {{ctx:{endpoint:string,repo:string,token:string}, fetchImpl:typeof fetch}} io
 * @param {"GET"|"PATCH"|"POST"|"PUT"} method
 * @param {string} target
 * @param {{json?:unknown}} [body]
 * @returns {Promise<{ok:true, status:number, json:unknown} | {ok:false, status:number, detail:string}>}
 */
async function jsonRequest(io, method, target, body = {}) {
  const res = await cnbRequest({ ctx: io.ctx, fetchImpl: io.fetchImpl }, method, target, body);
  if (!res.ok) {
    return { detail: redact(res.detail, io.ctx.token), ok: false, status: res.status };
  }
  return { json: res.json, ok: true, status: res.status };
}

/**
 * 是不是可按字段取值的对象（type predicate，避免 object → Record 的不安全断言）。
 *
 * @param {unknown} v 任意值
 * @returns {v is Record<string, unknown>} true ⇒ 对象
 */
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 取 release 的 `data` 字段（CNB OpenAPI 的信封：`{status, data}` 或直接对象都认）。
 *
 * @param {unknown} json
 * @returns {Record<string, unknown> | null}
 */
function unwrap(json) {
  if (!isRecord(json)) {
    return null;
  }
  return isRecord(json["data"]) ? json["data"] : json;
}

/**
 * 拿（或建）滚动 `nightly` Release，返回 `release_id`。
 *
 * @param {{ctx:{endpoint:string,repo:string,token:string}, fetchImpl:typeof fetch, log:(l:string)=>void}} io
 * @param {{runId:string, sha:string, targetCommitish:string}} meta
 * @returns {Promise<{ok:true, id:string, created:boolean} | {ok:false, detail:string}>}
 */
export async function ensureRelease(io, meta) {
  const api = `${io.ctx.endpoint}/${io.ctx.repo}`;
  const byTag = await jsonRequest(io, "GET", `${api}/-/releases/tags/${RELEASE_TAG}`);
  if (byTag.ok) {
    const id = String(unwrap(byTag.json)?.["id"] ?? "");
    if (id) {
      return { created: false, id, ok: true };
    }
    return { detail: "按 tag 读到了 Release 但没有 id 字段", ok: false };
  }
  /* 404 = 还没有 nightly，建一份；其余（401/403/5xx/网络）不能当「没有」接着建。 */
  if (byTag.status !== 404) {
    return {
      detail: `按 tag 读 Release 失败（HTTP ${String(byTag.status)}）：${byTag.detail}`,
      ok: false,
    };
  }
  const body = [
    "桌包每日滚动成品（GA 构建 → CNB 站内回传）。",
    `run ${meta.runId || "noid"} · sha ${meta.sha.slice(0, 12) || "noid"}`,
    "安装版 = *-setup.exe / *.msi；免安装版 = *-portable.zip（解压后双击 app.exe 即用）。",
    `纯壳 = ${SHELL_ASSET_NAME}（只编壳、不打包；放进项目检出根的 ` +
      "src-tauri/target/release/app.exe，双击由壳自编排起本地 dev server）。",
  ].join("\n");
  const created = await jsonRequest(io, "POST", `${api}/-/releases`, {
    json: {
      body,
      name: "每日桌面成品（CNB 站内）",
      prerelease: true,
      tag_name: RELEASE_TAG,
      /* 服务端硬必填：nightly tag 不存在，要基于它定目标提交 / 自动建 tag。 */
      target_commitish: meta.targetCommitish,
    },
  });
  if (!created.ok) {
    return {
      detail: `创建 nightly Release 失败（HTTP ${String(created.status)}）：${created.detail}`,
      ok: false,
    };
  }
  const id = String(unwrap(created.json)?.["id"] ?? "");
  if (!id) {
    return { detail: "创建 Release 成功但回话没有 id 字段", ok: false };
  }
  io.log("[ga-desktop-relay] 滚动 nightly Release 已创建");
  return { created: true, id, ok: true };
}

/**
 * 二进制 PUT 到预签名 URL。刻意**不带** Authorization（URL 自带授权），
 * 也不复用 `cnbRequest` —— 那一层只发字符串，二进制要 Buffer 正文。
 *
 * 用 `readFileSync` 的 Buffer 而非 `createReadStream`：成品是有界的，Buffer 让
 * Content-Length 与正文同源、且不带「流谁消费 / 失败时谁 destroy」的生命周期问题。
 * 只读一次、整轮复用同一个 Buffer —— 重试送的是同一份字节，不重新读盘、也不让
 * Content-Length 与正文分家。
 *
 * 只有**网络层失败**（`fetch` 抛异常：超时 / 断流 / DNS）才重试，判据复用
 * `isRetryableFetchFailure`；`res.ok === false` 是 HTTP 应答（401/403/5xx），
 * 一次交账、不重试。重试退避取公共表前两项，`io.sleep` 可注入。
 *
 * @param {{fetchImpl:typeof fetch, log:(l:string)=>void, sleep?:((ms:number)=>Promise<void>) | undefined, maxAttempts?:number | undefined}} io
 * @param {{uploadUrl:string, absPath:string, bytes:number, assetName:string}} job
 * @returns {Promise<{ok:true} | {ok:false, detail:string}>}
 */
export async function putAsset(io, job) {
  const log = io.log;
  const sleep =
    io.sleep ??
    ((ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }));
  const maxAttempts = io.maxAttempts ?? PUT_MAX_ATTEMPTS;
  let body;
  try {
    body = fs.readFileSync(job.absPath);
  } catch (error) {
    return { detail: `PUT 读盘失败：${String(error)}`, ok: false };
  }
  let lastDetail = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await io.fetchImpl(job.uploadUrl, {
        body,
        headers: {
          "Content-Length": String(body.byteLength),
          "Content-Type": "application/octet-stream",
        },
        method: "PUT",
        signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
      });
      if (!res.ok) {
        /* HTTP 应答：认证 / 权限 / 服务端错误一律一次交账，不重发整份二进制。 */
        return { detail: `PUT 失败（HTTP ${String(res.status)}）`, ok: false };
      }
      return { ok: true };
    } catch (error) {
      lastDetail = `PUT 网络层没跑起来：${String(error)}`;
      if (!isRetryableFetchFailure(error) || attempt === maxAttempts) {
        break;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
      const wait = RETRY_BACKOFF_MS[attempt - 1] ?? RETRY_BACKOFF_MS.at(-1) ?? 5000;
      log(
        `[ga-desktop-relay] [${job.assetName}] PUT 第 ${String(attempt)}/${String(maxAttempts)} 次` +
          ` 网络层没通 ⇒ ${String(wait / 1000)}s 后重试（超时 / 断流类重试；HTTP 应答不重试）`,
      );
      await sleep(wait);
    }
  }
  return { detail: lastDetail, ok: false };
}

/**
 * 上传单个成品：取上传地址 → PUT → 确认。三步任一失败即返回失败（不假装送达）。
 *
 * @param {{ctx:{endpoint:string,repo:string,token:string}, fetchImpl:typeof fetch, log:(l:string)=>void, sleep?:((ms:number)=>Promise<void>) | undefined, maxAttempts?:number | undefined}} io
 * @param {string} releaseId
 * @param {{assetName:string, absPath:string, bytes:number, kind:string}} file
 * @returns {Promise<{ok:true, assetName:string, bytes:number} | {ok:false, detail:string}>}
 */
export async function uploadAsset(io, releaseId, file) {
  const api = `${io.ctx.endpoint}/${io.ctx.repo}`;
  const got = await jsonRequest(io, "POST", `${api}/-/releases/${releaseId}/asset-upload-url`, {
    json: { asset_name: file.assetName, overwrite: true, size: file.bytes },
  });
  if (!got.ok) {
    return { detail: `取上传地址失败（HTTP ${String(got.status)}）：${got.detail}`, ok: false };
  }
  const info = unwrap(got.json);
  const uploadUrl = String(info?.["upload_url"] ?? "");
  const parsed = parseVerifyUrl(String(info?.["verify_url"] ?? ""));
  if (!uploadUrl || !parsed) {
    return {
      detail: "上传地址回话缺 upload_url / verify_url（或 verify_url 拆不出 token/path）",
      ok: false,
    };
  }
  const put = await putAsset(io, {
    absPath: file.absPath,
    assetName: file.assetName,
    bytes: file.bytes,
    uploadUrl,
  });
  if (!put.ok) {
    return { detail: `[${file.assetName}] ${put.detail}`, ok: false };
  }
  const confirm = await jsonRequest(
    io,
    "POST",
    `${api}/-/releases/${releaseId}/asset-upload-confirmation/${encodeURIComponent(parsed.uploadToken)}/${parsed.assetPath}?ttl=0`,
  );
  if (!confirm.ok) {
    return {
      detail: `[${file.assetName}] 确认失败（HTTP ${String(confirm.status)}）：${confirm.detail}`,
      ok: false,
    };
  }
  io.log(`[ga-desktop-relay] 已回传 ${file.assetName}（${String(file.bytes)} 字节，${file.kind}）`);
  return { assetName: file.assetName, bytes: file.bytes, ok: true };
}
