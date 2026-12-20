import fs from "node:fs";
import path from "node:path";
import { resolveGitDir } from "../lib/git-dir.mjs";

/**
 * 读 `HEAD` 得当前分支与 commit，**不 spawn git**。
 *
 * 进程崩在 git 起不来 / 慢的时候，这条元信息恰恰最该有；而为它去 spawn 一个
 * 子进程，会把「写启动日志」变成可能挂住的路径。`.git/HEAD` 是纯文本：
 * `ref: refs/heads/<branch>` 或裸 commit（detached HEAD）。
 * @param {string} root
 * @returns {{ branch: string | null, commit: string | null }}
 */
export function readGitHead(root) {
  // 本仓检出在哪：走权威解析（认链接工作树里 `.git` 是个文件的情形），不硬拼
  // 检出子目录（硬拼在 worktree 上指向那个文件、HEAD 永远读不到）。
  const gitDir = resolveGitDir(root);
  if (!gitDir) {
    return { branch: null, commit: null };
  }
  try {
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (!head.startsWith("ref:")) {
      return { branch: null, commit: head || null };
    }
    const ref = head.slice(4).trim();
    const branch = ref.replace(/^refs\/heads\//, "");
    try {
      const commit = fs.readFileSync(path.join(gitDir, ref), "utf8").trim();
      return { branch, commit: commit || null };
    } catch {
      return { branch, commit: null };
    }
  } catch {
    return { branch: null, commit: null };
  }
}

/** 中央目录条目。 */
/**
 * @param {{ nameBytes: Buffer, crc: number, compressSize: number, uncompressedSize: number, method: number, offset: number }} p
 * @returns {Buffer}
 */
export function centralHeader({ nameBytes, crc, compressSize, uncompressedSize, method, offset }) {
  const b = Buffer.alloc(46 + nameBytes.length);
  b.writeUInt32LE(0x02_01_4b_50, 0);
  b.writeUInt16LE(20, 4); // version made by
  b.writeUInt16LE(20, 6); // version needed
  b.writeUInt16LE(0x08_00, 8);
  b.writeUInt16LE(method, 10);
  b.writeUInt16LE(0, 12);
  b.writeUInt16LE(0x21, 14);
  b.writeUInt32LE(crc >>> 0, 16);
  b.writeUInt32LE(compressSize, 20);
  b.writeUInt32LE(uncompressedSize, 24);
  b.writeUInt16LE(nameBytes.length, 28);
  b.writeUInt16LE(0, 30); // extra
  b.writeUInt16LE(0, 32); // comment
  b.writeUInt16LE(0, 34); // disk
  b.writeUInt16LE(0, 36); // internal attrs
  b.writeUInt32LE(0, 38); // external attrs
  b.writeUInt32LE(offset, 42);
  nameBytes.copy(b, 46);
  return b;
}

/** 整个目录的字节数（递归，不跟符号链接）。 */
/**
 * @param {string} dir
 * @returns {number}
 */
export function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += dirSize(p);
    } else if (entry.isFile()) {
      try {
        total += fs.statSync(p).size;
      } catch {
        /* 竞态下文件消失：算 0 */
      }
    }
  }
  return total;
}

/** 本地文件头（30 字节固定段 + 文件名）。
 *  **compressSize 与 uncompressedSize 是两个字段**：store 模式下两者恰好相等，
 *  只写一个会让带压缩的路径露馅（解压端直接报 Bad CRC-32）。 */
/**
 * @param {{ nameBytes: Buffer, crc: number, compressSize: number, uncompressedSize: number, method: number }} p
 * @returns {{ header: Buffer, size: number }}
 */
export function localHeader({ nameBytes, crc, compressSize, uncompressedSize, method }) {
  const size = 30 + nameBytes.length;
  const b = Buffer.alloc(size);
  b.writeUInt32LE(0x04_03_4b_50, 0);
  b.writeUInt16LE(20, 4); // version needed
  b.writeUInt16LE(0x08_00, 6); // flags: UTF-8 文件名
  b.writeUInt16LE(method, 8);
  b.writeUInt16LE(0, 10); // mod time（不定：跨平台时区差异会让包不可复现）
  b.writeUInt16LE(0x21, 12); // mod date（1980-01-01，zip 纪元）
  b.writeUInt32LE(crc >>> 0, 14);
  b.writeUInt32LE(compressSize, 18);
  b.writeUInt32LE(uncompressedSize, 22);
  b.writeUInt16LE(nameBytes.length, 26);
  b.writeUInt16LE(0, 28); // extra len
  nameBytes.copy(b, 30);
  return { header: b, size };
}

/** 递归列出目录下所有文件（相对路径，字典序）。 */
/**
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function collectFiles(dir, prefix = "") {
  const out = [];
  for (const entry of fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? path.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) {
      out.push(...collectFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}
