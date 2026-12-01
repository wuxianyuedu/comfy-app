#!/usr/bin/env node
/**
 * sha-shape.mjs —— git 对象名「形状判定 + 短形式」的单一定义点（ISSUE #5427）。
 *
 * 这两件事被三处各写了一份（`scripts/ci/ci-run-tool.mjs` 的 `headShaOf` 与树读数、
 * `scripts/ci/ci-mirror-recipe.mjs` 的 `SHA_RE` / `shortSha`，加上新来的
 * `ci-tree-readout.mjs` 也要用），而它们全是**读数**的谓语：拿一个不像 sha 的值去
 * 做「不相等」判断，得出的结论比没有结论更坏（`github.sha` 在 `repository_dispatch`
 * 上落的是默认分支 HEAD、payload 缺席时是空串，见 #3980）。形状的口径从此只有这一份。
 *
 * ⚠️ 只收**读侧**的纯函数：**写侧**（生成 sha / 校验待推送对象）各有各的语境，不往这里搬
 * —— 抽共用的门槛是「同一件事被抄了第二遍」，不是「名字里都有 sha」。
 *
 * @module scripts/lib/sha-shape — 读数用的 sha 形状与短形式
 */

/** 40 位十六进制（git 的完整对象名）。 */
const SHA_RE = /^[0-9a-f]{40}$/i;

/** 读数的短形式长度：树读数那一栏取 12 位（与 #3041 起的历史读数一致，别改）。 */
export const SHORT_LEN = 12;

/** CI 配方的短形式长度：取 8 位（与 CNB 侧镜像日志的 `HEAD xxxxxxxx` 对齐，别改）。 */
export const RECIPE_SHORT_LEN = 8;

/**
 * 是不是一个完整的 git 对象名（40 位十六进制）。
 *
 * @param {unknown} value 任意值（环境变量 / payload 字段）
 * @returns {boolean}
 */
export function isFullSha(value) {
  return typeof value === "string" && SHA_RE.test(value.trim());
}

/**
 * 短形式的本体：sha 截到 `len` 位（转小写）；其余非空**原样**返回；空 / 非字符串回「缺席」。
 *
 * 非 sha 原样返回是刻意的：读数里出现一个不是 sha 的值，读者要能一眼看见它本来的样子
 * —— 截断一个 `master` 只会把它变成「master 之外的另一个东西」。
 *
 * @param {unknown} value sha 原值
 * @param {number} len 截断到多少位（只对真 sha 生效）
 * @returns {string}
 */
export function shortString(value, len) {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "") {
    return "缺席";
  }
  return SHA_RE.test(s) ? s.slice(0, len).toLowerCase() : s;
}

/**
 * 读数的短形式（12 位，树读数用）。
 *
 * @param {unknown} value sha 原值
 * @returns {string}
 */
export function shortSha(value) {
  return shortString(value, SHORT_LEN);
}
