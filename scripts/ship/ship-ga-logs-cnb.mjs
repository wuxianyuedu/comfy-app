#!/usr/bin/env node
/**
 * `ship-ga-logs-cnb.mjs` —— 本地从 **CNB 站内**读回 GA 判红日志正文（ISSUE #3437）。
 *
 * ## 为什么单独一层
 *
 * `ci-ga-logs-relay.mjs` 是 GA 侧的写者：判红时把失败 job 日志脱敏 + gzip + base64
 * 写成 CNB 附件，并发一条带 `GA_LOG_RELAY_V1` marker 的 PR 评论发布它。本模块是本地
 * 读者：按 PR 号扫评论列表认 marker、从附件读回 base64、decode + gunzip 还原正文。
 *
 * 整条链全在 `api.cnb.cool` 站内（`cnb` CLI 自动带登录态 / 平台注入 `CNB_TOKEN`），
 * **本地一台都不碰 github.com** —— 这正是本单要解的那一格。`pnpm ship --gh-logs`
 * 优先走这里；CNB 侧缺席（旧 PR 没跑过 relay / 评论被清 / 平台读不到）才退回
 * `ship-gh-logs.mjs` 的原 GitHub 链路（快速回退完整留盘）。
 *
 * ## 为什么走 `cnb` CLI 而不是裸 fetch
 *
 * `ship` 本来就依赖 `cnb`（`probeCnb` / `cnbJson` 全族），CLI 自己解析 `~/.cnb/token`
 * 与平台注入的 `CNB_TOKEN`，开发机上不必再配一遍令牌。`assets get-files` 的 `-v`
 * 输出是平台 JSON 信封，`data` 是附件正文（纯文本 base64），逐字读回不受二进制损坏。
 *
 * ## 附件路径的两种代际形状（手工复现时最容易踩的一格，ISSUE #6434）
 *
 * 评论里那条链的 `/-/files/` 尾段有**两套读法**，差别只在第一段：
 *
 *   · `<uid>/<uuid>/<文件名>` —— `cnb assets get-files --filePath <这段>` 认的形状
 *     （上传应答 `assets.path` 的尾段，也就是本模块写进评论的那个相对链）；
 *   · `<issues|pulls>/<数字 ID>/<key>/<文件名>` —— `cnb pulls get-files` /
 *     `cnb issues get-files` 认的形状（评论链落库后由平台补出来的那一种）。
 *
 * 两者对同一份附件都成立，喂错一条就是 `404 / errcode 5`。本模块两种都试着读
 * （见 `assetPathCandidates`），所以手工复现时**两条都可以**，不必先猜是哪一代。
 *
 * ## 边界
 *
 *   · **取不到 ≠ 判红**：任何一步没读到都只回 `null`，由调用方退回 GitHub 链路，
 *     不改三态、不改退码。本模块永不抛异常。
 *   · **只认最新一条 marker 评论**：列表按 `-created` 新到旧；marker 里带 run/sha/pr
 *     身份读数，本地把它们念出来，不用跳 GA 页面。
 *   · **不写平台**：纯只读。
 */
import { gunzipSync } from "node:zlib";

import { parseRelayComment, RELAY_MARKER } from "../ci/ci-ga-logs-relay.mjs";
import { cnbJson } from "./ship-exec.mjs";

/**
 * 一条 relay marker 的身份读数（`parseRelayComment` 的输出形状）。
 *
 * @typedef {Object} RelayMeta
 * @property {string} run GA run id
 * @property {string} sha 这笔 relay 属于哪一笔提交（预合并 sha）
 * @property {string} headSha 源分支头（marker `head_sha=`；老 marker 缺席为空串）
 * @property {string} pr PR 号
 * @property {number} jobs 搬进来的 job 数
 * @property {number} bytes 正文原始字节数
 * @property {string} assetPath `/-/files/` 之后那一段
 * @property {string} scope `failed` / `all`
 */

/** 评论列表一次取多少条：relay 每次判红留一条，几十笔足够覆盖活跃 PR。
 * 列表是旧→新且不支持 sort，取满一页再倒着扫第一条 marker。 */
export const COMMENT_PAGE_SIZE = 50;

/**
 * 从一条评论的正文里抽出附件路径（`/-/files/<tail>`）。
 *
 * 平台把相对链回读时可能补成绝对 URL，两种形状都认；`parseRelayComment` 已经做过
 * 这一跳，这里只是把它暴露给「只想拿路径」的调用方 / 单测。
 *
 * @param {string} body 评论正文
 * @returns {{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string} | null}
 */
export function readRelayMarker(body) {
  return parseRelayComment(body);
}

/**
 * 列出这张 PR 的**全部** relay marker（旧→新，与平台列表同序）。
 *
 * 为什么不再只认「最新一条」（ISSUE #5890）：PR 上会累积多条 relay 评论，每条属于
 * **它自己那一跑的 sha**。只取最新一条时，读到的是「最近一次有谁搬过日志」而不是
 * 「当前 HEAD 那一跑有没有日志」—— 现场就是这样被读成「旧 sha 的日志冒充当前失败」：
 * HEAD 换了、relay 还没跟上，命中的仍是上一笔 sha 的附件。
 *
 * 于是这里一次把列表读完（一页 50 条够活跃 PR 用几轮），由调用方按 sha 挑；
 * 挑不出来时**当场把「列表里到底有哪些 sha」念出来**，那个读数本身就是答案：
 * 「当前 HEAD 的 run 一条都还没搬」与「搬了但读不回」是两件事。
 *
 * @param {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {number} number PR 号
 * @returns {{hits:Array<{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string}>, read:boolean}}
 *   `hits` 旧→新（空数组 = 列表读到了但没有 marker）；`read=false` = 列表根本没读到
 */
export function listRelayComments(run, slug, number) {
  const res = cnbJson(run, [
    "pulls",
    "list-comments",
    "--repo",
    slug,
    "--number",
    String(number),
    "--page-size",
    String(COMMENT_PAGE_SIZE),
    "-v",
  ]);
  const list = res?.json && Array.isArray(res.json.data) ? res.json.data : null;
  if (!list) {
    return { hits: [], read: false };
  }
  /** @type {RelayMeta[]} */
  const hits = [];
  for (const c of list) {
    if (!c || typeof c !== "object") {
      continue;
    }
    const hit = readRelayMarker(String(c.body ?? ""));
    if (hit) {
      hits.push(hit);
    }
  }
  return { hits, read: true };
}

/**
 * 按 PR 号列出评论，认出**最新**一条 relay marker。
 *
 * 保留这一口是因为「按需搬运有没有新落地」判的是**最新一条**（比基线新 ⇒ 这一跑写完
 * 了），那与「当前 HEAD 有没有日志」是两件事。要「与某个 sha 对应」的那份取数走
 * {@link pickRelayForSha} / {@link listRelayComments}。
 *
 * @param {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {number} number PR 号
 * @returns {{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string} | null}
 */
export function findRelayComment(run, slug, number) {
  const { hits } = listRelayComments(run, slug, number);
  return hits.length === 0 ? null : (hits.at(-1) ?? null);
}

/**
 * 把 sha 归一成「怎么比都不误判」的形状，认不出（空串 / 非十六进制 / 太短不足以区分）
 * 时回 null —— 那时调用方回落到「最新一条」并**明说**没有 sha 判据。
 *
 * 认得出才比：拿一个认不出的串去比，要么恒不命中（把「日志在」念成「没有」），
 * 要么恒命中（把旧 sha 冒充当前），两种都是静默失效。
 *
 * @param {unknown} raw 任意 sha 读数（缺省分支 / 短 sha 都收）
 * @returns {string | null} 小写 sha；认不出时 null
 */
export function normalizeSha(raw) {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  /* 7 个十六进制是 git 短 sha 的下限，再短就不足以区分两笔提交。 */
  return /^[0-9a-f]{7,40}$/u.test(s) ? s : null;
}

/**
 * 从旧→新的 marker 列表里挑出**属于这一笔 sha** 的那条（同 sha 取最新）。
 *
 * 比的是前缀：marker 里存的是 relay 收到的那一笔 sha（`CNB_PULL_REQUEST_MERGE_SHA`），
 * 命令行给的可能是短 sha，也可能更长 —— 两边取「较短的那个长度」比前缀即可。
 *
 * `shas`（列表里出现过的 sha）**两个身份都收**（`sha=` 与 `head_sha=`）：这一格是
 * `sha-mismatch` 时读者唯一能看的东西 —— 只列 `sha=` 时，「第二身份写在了另一个 sha 上」
 * 这种形态在三行读数里一个字都露不出来（那正是补写第二身份那一改空转了一轮的原因）。
 *
 * @param {RelayMeta[]} hits 旧→新的 marker 列表
 * @param {string} sha 目标 sha（已归一）
 * @returns {{match:RelayMeta|null, shas:string[]}} 命中的 marker；以及列表里出现过的 sha（去重，新→旧）
 */
export function pickRelayForSha(hits, sha) {
  const target = sha.toLowerCase();
  /** @type {string[]} */
  const seen = [];
  /* 新→旧扫一遍（倒序拷贝：这一格只吃「新到旧」这个序，不写索引访问也就没有
   * 「可能 undefined」那条守卫要加）。两个身份都收：`sha=` 与 `head_sha=`。 */
  for (const hit of [...hits].reverse()) {
    for (const candidate of [hit.sha, hit.headSha]) {
      const s = candidate.toLowerCase();
      if (s !== "" && !seen.includes(s)) {
        seen.push(s);
      }
    }
  }
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    const hit = hits[i];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!hit) {
      continue;
    }
    /* 双身份认领：marker 的 `sha=` 绑预合并 sha，`head_sha=` 绑源分支头（自动档补写，
     * 老marker 缺席为空串）。本地认领口径是源分支头 —— 任一字段命中即认领，
     * 两个都按既有的前缀匹配口径（短 sha 也认）。 */
    for (const candidate of [hit.sha, hit.headSha]) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值），与上面 sha 同一豁免
      const s = (candidate ?? "").toLowerCase();
      if (s === "") {
        continue;
      }
      const n = Math.min(s.length, target.length);
      if (s.slice(0, n) === target.slice(0, n)) {
        return { match: hit, shas: seen };
      }
    }
  }
  return { match: null, shas: seen };
}

/**
 * 把一次 `assets get-files` 的应答翻成**一行缺因**（ISSUE #6439）。
 *
 * 为什么这一格非有不可：`--gh-logs` 过去在这一步静默 `null`，屏幕只剩
 * 「取不到」，读者分不出是「附件坏了」「平台 500」还是「本工作区没有这一族的读权限」。
 * 这一格只**念原因**，一个判据都不动（三态 / 退码 / 是否退回 GitHub 链路照旧）。
 *
 * 回 `null` 表示这一份**读到了**（此时不该有缺因）；否则回一句人读得懂的话。
 *
 * @param {{json: any, code: number, raw: string, stderr: string} | null} res `cnbJson` 的回话
 * @returns {string | null} 一行缺因；读到了时 null
 */
export function describeAttachmentMiss(res) {
  if (!res) {
    return "`cnb assets get-files` 没有回出可解析的 JSON（命令缺失，或这一跳没起来）";
  }
  const envelopeStatus = res.json?.status;
  const errcode = res.json?.errcode ?? res.json?.data?.errcode;
  const message =
    res.json?.data?.message ?? res.json?.message ?? res.json?.errmsg ?? res.json?.data?.errmsg;
  const said = [
    errcode === undefined ? "" : `errcode ${String(errcode)}`,
    String(message ?? "").trim(),
  ]
    .filter((x) => x !== "")
    .join(" · ");
  /* 平台把故障回在信封的 `data` 里（`{data:{message}}`），所以「`data` 不是字符串」
   * 与「整个信封没 `data`」是同一件事的两种形状，两处都要把那句平台原话带上。 */
  const data = "data" in res.json ? res.json.data : undefined;
  if (typeof data !== "string") {
    const bits = [`status ${String(envelopeStatus ?? res.code)}`];
    if (said !== "") {
      bits.push(said);
    }
    const shape =
      data === undefined
        ? "没回正文"
        : `的 \`data\` 不是文本（读到 ${data === null ? "null" : typeof data}）`;
    return `\`cnb assets get-files\`${shape}（${bits.join(" · ")}）`;
  }
  return null;
}

/** 平台附件路径的两种代际形状（ISSUE #6434）。
 *
 * 同一份附件有两套读法，差别只在**路径的第一段**：
 *   · `<issues|pulls>/<数字 ID>/<key>/<文件名>` —— `cnb pulls get-files` /
 *     `cnb issues get-files` 认的形态（评论里那条链落库后的形状就是它）；
 *   · `<uid>/<uuid>/<文件名>` —— `cnb assets get-files` 认的形态（上传应答
 *     `assets.path` 的尾段，也就是 relay 写进评论的那个相对链）。
 *
 * 过去读者只试后者（`assetPath` 逐字来自评论里的 `/-/files/<tail>`，看似自洽），
 * 可选评人手工复现时按评论链去喂 `cnb pulls get-files` 是更自然的一步，而那条路在
 * 相对链形状上会 404。于是「按文档手工取」与「脚本里能取」两套形状并存、谁也说不清
 * 另一套（ISSUE #6434 的现场：试错两次才猜到）。
 *
 * 这一族**只多给一个候选、不改顺序判据**：先按链里那一段逐字试，没读到再按「去掉首段」
 * 试一次；两次都读不回才回缺因，且缺因里把两种形状并列念出来。
 */
const ASSET_PATH_ALT_MIN_SEGMENTS = 3;

/**
 * 平台附件路径的候选形状（逐字那一段排第一，去掉首段的形状排第二）。
 *
 * 去掉首段只在「至少三段」时才做：`<uid>/<uuid>/<文件名>` 本身就是三段，去掉首段会
 * 变成两段，那是另一份文件的路径、不是本附件的别名。
 *
 * @param {string} assetPath `/-/files/` 之后那一段
 * @returns {string[]} 候选（可能只有一个：形状认不出时不吃这一跳）
 */
export function assetPathCandidates(assetPath) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const raw = String(assetPath ?? "").replace(/^\/+/u, "");
  if (raw === "") {
    return [];
  }
  const segs = raw.split("/");
  if (segs.length < ASSET_PATH_ALT_MIN_SEGMENTS + 1) {
    return [raw];
  }
  const alt = segs.slice(1).join("/");
  return alt === "" || alt === raw ? [raw] : [raw, alt];
}

/**
 * 读回一条附件正文（纯文本 base64），**顺带回一句缺因**。
 *
 * @param {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} assetPath `/-/files/` 之后那一段
 * @returns {{text:string|null, why:string|null}} 正文；读不到时 `why` 说明为什么
 */
export function fetchRelayAttachment(run, slug, assetPath) {
  const candidates = assetPathCandidates(assetPath);
  if (candidates.length === 0) {
    return { text: null, why: "评论里的附件链是空的（`/-/files/` 之后什么都没有）" };
  }
  /** @type {string[]} */
  const misses = [];
  for (const path of candidates) {
    const res = cnbJson(run, ["assets", "get-files", "--repo", slug, "--filePath", path, "-v"]);
    const why = describeAttachmentMiss(res);
    /* `why === null` 只可能在 `res` 有 `data` 字符串时成立（见 `describeAttachmentMiss`），
     * 这里再答一次「不是字符串就回缺因」是为了让类型收窄有出处，不是第二套判据。 */
    const text = res?.json?.data;
    if (why === null && typeof text === "string") {
      return { text, why: null };
    }
    misses.push(why ?? "`cnb assets get-files` 没回正文");
  }
  /* 两种形状都没读到：缺因里**并列念出两种形状**（ISSUE #6434）—— 试错两次才猜到
   * 的那件事，下一个人不必再猜一遍。判定一字不动：仍然是「这一份没读到」。 */
  const extra =
    candidates.length > 1
      ? `；两种附件路径形状（\`<issues|pulls>/<数字 ID>/<key>/<文件名>\` 与 \`<uid>/<uuid>/<文件名>\`）都试过`
      : "";
  return { text: null, why: `${misses.join("；")}${extra}` };
}

/**
 * 只要正文那一口（`fetchRelayAttachment` 的薄封装）。
 *
 * 保留这一口是因为「读不回来」与「为什么读不回来」在两个层次上被问：只想拿正文的
 * 调用方不该被迫接一个它不用的原因字符串，而 `--gh-logs` 的读数层必须拿到原因。
 *
 * @param {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} assetPath `/-/files/` 之后那一段
 * @returns {string | null} 正文；读不到时 null
 */
export function readRelayAttachment(run, slug, assetPath) {
  return fetchRelayAttachment(run, slug, assetPath).text;
}

/**
 * base64 → gzip → 正文。任何一步坏掉都回 null（不抛、不假装读到了）。
 *
 * @param {string} b64 base64 文本
 * @param {(b:Buffer)=>Buffer} [gunzip] 可注入（单测）
 * @returns {string | null} 还原后的日志正文
 */
export function decodeRelayPayload(b64, gunzip = gunzipSync) {
  try {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const cleaned = String(b64 ?? "").replaceAll(/\s/gu, "");
    if (cleaned === "") {
      return null;
    }
    const out = gunzip(Buffer.from(cleaned, "base64"));
    return Buffer.from(out).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * 一次完整读回：挑 marker → 读附件 → 解码。
 *
 * 默认仍是「最新一条 marker」（#3437 / #3667 的原行为，按需搬运那条链靠它）。给
 * `sha` 时只认**属于这一笔提交**的那条（ISSUE #5890）：HEAD 换了而 relay 还没跟上时，
 * 「最新一条」是上一笔 sha 的日志，拿它去归因当前失败会把两件事混成一个结论。
 *
 * 挑不到时回 `null`，并把**列表里有哪些 sha** 一起带回来（`shas` / `read` 两格）——
 * 那个读数本身就是答案：「这一笔的 run 一条都还没搬」与「搬了但附件读不回」不是同一件事，
 * 调用方要能分别念出来。
 *
 * @param {{run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult, slug:string, number:number, sha?:string|null}} io
 * @returns {{meta:{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string}, text:string} | null}
 *   读到正文时给它 + 身份读数；任一跳没读到回 null
 */
export function readRelayLogs(io) {
  const meta = pickRelayMeta(io);
  if (!meta) {
    return null;
  }
  const b64 = readRelayAttachment(io.run, io.slug, meta.assetPath);
  if (!b64) {
    return null;
  }
  const text = decodeRelayPayload(b64);
  if (!text) {
    return null;
  }
  return { meta, text };
}

/**
 * 只挑 marker、不读附件（「这一笔到底有没有 relay」的那一面）。
 *
 * 与 {@link readRelayLogs} 拆开是因为调用方要区分三件事：**没有 marker**（该发起搬运 /
 * 该退回 GitHub）/ **有 marker 但 sha 不是这一笔**（如实说「当前 HEAD 无可用日志」）/
 * **有 marker 且附件读不回**（读失败）。合成一个 null 时这三种长得一样。
 *
 * @param {{run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult, slug:string, number:number, sha?:string|null}} io
 * @returns {{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string} | null}
 */
export function pickRelayMeta(io) {
  const { hits } = listRelayComments(io.run, io.slug, io.number);
  if (hits.length === 0) {
    return null;
  }
  const want = normalizeSha(io.sha);
  if (want === null) {
    return hits.at(-1) ?? null;
  }
  return pickRelayForSha(hits, want).match ?? null;
}

/**
 * 「当前 HEAD 那一跑在 CNB 侧有没有日志」的一次完整答话（ISSUE #5890）。
 *
 * 与 {@link readRelayLogs} 的差别只在**能否回答「为什么没有」**：这一口把列表里出现过
 * 的 sha 一起带出来，于是「当前 HEAD 的 GA run 还没把日志搬进来」可以念成一句确定的
 * 事实（附上列表里现有的 sha），而不是退化成链路末尾那个含糊的「退回 GitHub」。
 *
 * @param {{run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult, slug:string, number:number, sha?:string|null}} io
 * @returns {{
 *   listed: boolean,
 *   shas: string[],
 *   meta: {run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string} | null,
 *   text: string | null,
 *   failed: "none" | "no-marker" | "sha-mismatch" | "attachment" | "payload",
 *   why: string | null,
 * }}
 *   `failed` 的词表就是「没读到」的四种真相：`none` 才是读到了；`no-marker` 连一条 relay
 *   都没有；`sha-mismatch` 有 relay 但没有这一笔的；`attachment` / `payload` 是读失败。
 *   `why` 是「读失败」时的**一行缺因**（ISSUE #6439）：`attachment` 之下带平台的
 *   status / errcode / message，`payload` 之下说明 base64 / gzip 哪一跳坏掉。
 */
export function resolveRelayLogs(io) {
  const { hits, read } = listRelayComments(io.run, io.slug, io.number);
  const want = normalizeSha(io.sha);
  const seen = pickRelayForSha(hits, want ?? "").shas;
  if (hits.length === 0) {
    return { failed: "no-marker", listed: read, meta: null, shas: seen, text: null, why: null };
  }
  if (want === null) {
    /* 没有 sha 判据时按「最新一条」读（#3437 原行为），这时不判 mismatch。 */
    const meta = hits.at(-1) ?? null;
    if (!meta) {
      return { failed: "no-marker", listed: read, meta: null, shas: seen, text: null, why: null };
    }
    return readOne(io, meta, seen, true);
  }
  const { match } = pickRelayForSha(hits, want);
  if (!match) {
    return { failed: "sha-mismatch", listed: read, meta: null, shas: seen, text: null, why: null };
  }
  return readOne(io, match, seen, true);
}

/**
 * 读一条 marker 的附件并解码（`resolveRelayLogs` 的内层）。
 *
 * @param {{run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult, slug:string}} io
 * @param {{run:string,sha:string,headSha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope:string}} meta marker
 * @param {string[]} shas 列表里出现过的 sha（新→旧）
 * @param {boolean} listed 评论列表读到了没有
 * @returns {{listed:boolean, shas:string[], meta:any, text:string|null, failed:"none"|"attachment"|"payload", why:string|null}}
 */
function readOne(io, meta, shas, listed) {
  const got = fetchRelayAttachment(io.run, io.slug, meta.assetPath);
  if (got.text === null) {
    return { failed: "attachment", listed, meta, shas, text: null, why: got.why };
  }
  const text = decodeRelayPayload(got.text);
  if (!text) {
    return {
      failed: "payload",
      listed,
      meta,
      shas,
      text: null,
      why: "附件正文读回了，但 base64 → gzip → 正文这一跳坏了（附件不是本链路的 .b64 形状）",
    };
  }
  return { failed: "none", listed, meta, shas, text, why: null };
}

/** marker 字符串再导出一份，给调用方拼「CNB 侧缺席」的诊断行用。 */
export { RELAY_MARKER };
