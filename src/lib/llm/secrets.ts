// ── LLM 密钥落库加密 ─────────────────────────────────────────────
// 需求：API Key 不以明文写入本地 SQLite（db.sqlite / extraModels JSON）。
// 采用 AES-256-GCM 对称加密。密钥来自本机 data/ 目录下随机生成的密钥文件
// （git-ignored、chmod 600，Next server 与 Workshop MCP 进程共用同一文件
// 保证加解密密通）；文件不可用时回落到环境变量 LLM_SECRET。
// GCM 自带认证标签（tag），同时保证机密性与完整性。
//
// 密文格式 `enc:v1:<iv_b64>:<tag_b64>:<ct_b64>`。明文不落盘，任何读到 DB
// 文件的一方拿到的都是无密钥不可解的密文；校验失败时解密返回 null，调用方
// 按「未配置」处理，绝不抛错把读取流程打断。本模块不依赖 server-only，
// 供 Next server 与纯 Node 的 Workshop MCP 两侧共用。

import { createCipheriv, createDecipheriv, hash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { backoffDelayMs, KEY_FILE_READ } from "~/lib/retry-policy";

const ALGO = "aes-256-gcm";
const PREFIX = "enc:v1:";
const KEY_FILE = join(process.cwd(), "data", "llm-secret.key");
const ENV_VAR = "LLM_SECRET";

// 缓存派生后的主密钥。三处赋值全产 Buffer，"未初始化" 只用 undefined 表达；
// 声明里刻意不留 null——否则 loadOrCreateKey 里 `!== undefined` 之后还剩
// `Buffer | null`，函数返回 Buffer 的契约只能靠非空断言兜住，那是用 `!` 遮
// 类型声明本身写错。
let cachedKey: Buffer | undefined;

function deriveKey(material: string): Buffer {
  // 32 字节主密钥：任意长度的口令/文件内容都先经 SHA-256 归一化到密钥长度。
  return Buffer.from(hash("sha256", material), "hex");
}

/** 密钥文件内容的定长：`randomUUID()` 去连字符后 32 位 + 16 字节 hex 32 位。
 *  自模块创建起写入格式未变过，可作完整性判据。 */
const KEY_FILE_MATERIAL_LENGTH = 64;

function readKeyFileMaterial(): string | null {
  try {
    const raw = readFileSync(KEY_FILE, "utf8").trim();
    /* 完整性校验（ISSUE #3877）：`wx` 独占创建只保证「盘上只有一份」，不保证
     * 对方进程 write→close 已完成；并发首启时可能读到半截内容。用残缺口令
     * 派生的密钥会与对方分叉，且被 `cachedKey` 固化成进程级错误（表现为
     * 「明明配了 key 却解不开」）。不定长的历史内容一律拒绝，交给调用方兜底。 */
    if (raw.length !== KEY_FILE_MATERIAL_LENGTH || !/^[0-9a-f]+$/.test(raw)) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

/** 同步短眠：仅在「密钥文件存在但内容尚不完整」的窄窗口里退避重读用。
 *  等待参数来自 retry-policy 的 `KEY_FILE_READ`；为什么保持同步见 loadOrCreateKey
 *  的循环注释（ISSUE #3956）。 */
function syncSleep(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* catch-ignore: 个别宿主不让在主线程 wait：退化为立即重试，不影响正确性。 */
  }
}

function loadOrCreateKey(): Buffer {
  if (cachedKey !== undefined) {
    return cachedKey;
  }
  // 优先持久化在本机 data/ 的密钥文件：Next server 与 Workshop MCP 进程都从
  // 项目根拉起，读同一文件即用同一密钥，加密 / 解密互通。文件不可用时再退回
  // 环境变量或进程内随机兜底。
  try {
    mkdirSync(join(process.cwd(), "data"), { recursive: true });
    // 文件里放一个随机口令，由它派生 AES 密钥；不直接存密钥字节。
    const fileKey = randomUUID().replaceAll("-", "") + randomBytes(16).toString("hex");
    /* `wx` 独占创建（ISSUE #3836）：Next server 与 Workshop MCP 两进程首启同时
     * 走到这里时，原先「existsSync → writeFileSync」会让双方各写一个随机密钥、
     * 后写覆盖先写 —— 先写进程读走的密钥与盘上的不一致，加解密静默失败（表现
     * 成「明明配了 key 却说未配置」）。独占创建保证只有一份落盘，后到者拿
     * EEXIST 后与对方读同一个文件。 */
    try {
      writeFileSync(KEY_FILE, fileKey, { encoding: "utf8", mode: 0o600, flag: "wx" });
    } catch {
      /* catch-ignore: EEXIST = 对方先建好了：不视为故障，落回下面的统一读取。 */
    }
    /* 回读带完整性校验 + 短退避重试（ISSUE #3877）：自己写入的文件当拍即完整；
     * 只有「对方先建、对方仍在写」的窄窗口会读到残缺内容，重试几拍即可等到
     * 完整口令。穷尽仍不完整就走下方 env/随机兜底（与读失败同路），绝不把
     * 残缺内容固化进 `cachedKey`。 */
    let material: string | null = null;
    /* 重试参数收口在 retry-policy 的 `KEY_FILE_READ`（5 × 25ms，ISSUE #3956）。
     * **刻意保持同步**（syncSleep = Atomics.wait，不是 async sleep）：本函数在
     * `encryptLlmKey` / `decryptLlmKey` 的同步签名里，调用方（`repository-user` 的
     * 行映射、Workshop MCP 的 `workshop/llm`）是同步上下文，async 化会把整条加解密
     * 链传染成 Promise。窗口极窄（仅「对方先建、对方仍在写」的首启竞态），最坏
     * 125ms 且每进程至多一次（`cachedKey` 之后恒命中）—— 同步短眠是权衡后的保留。 */
    for (let attempt = 0; attempt < KEY_FILE_READ.maxAttempts; attempt += 1) {
      material = readKeyFileMaterial();
      if (material !== null) {
        break;
      }
      syncSleep(backoffDelayMs({ ...KEY_FILE_READ, attempt }));
    }
    if (material === null) {
      throw new Error("llm key file content incomplete");
    }
    cachedKey = deriveKey(material);
    return cachedKey;
  } catch {
    const envSecret = process.env[ENV_VAR] ?? process.env[ENV_VAR.toLowerCase()];
    if (envSecret !== undefined && envSecret.trim().length >= 8) {
      cachedKey = deriveKey(envSecret.trim());
      return cachedKey;
    }
    // 只读部署且无 env：用进程内随机密钥兜底（重启后旧密文不可解，但不崩溃）。
    cachedKey = deriveKey(randomBytes(32).toString("hex") + process.pid);
    return cachedKey;
  }
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptLlmKey(plaintext: string | null | undefined): string | null {
  if (plaintext === undefined || plaintext === null || plaintext === "") {
    return null;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, loadOrCreateKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${ct.toString("base64")}`;
}

export function decryptLlmKey(enc: string | null | undefined): string | null {
  if (enc === undefined || enc === null || enc === "") {
    return null;
  }
  if (!isEncrypted(enc)) {
    return enc;
  } // 兼容历史上遗留的明文值
  try {
    const body = enc.slice(PREFIX.length);
    const [ivB64, tagB64, ctB64] = body.split(":");
    if (
      ivB64 === undefined ||
      ivB64 === "" ||
      tagB64 === undefined ||
      tagB64 === "" ||
      ctB64 === undefined ||
      ctB64 === ""
    ) {
      return null;
    }
    const decipher = createDecipheriv(ALGO, loadOrCreateKey(), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const pt = Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]);
    return pt.toString("utf8");
  } catch {
    return null;
  }
}
