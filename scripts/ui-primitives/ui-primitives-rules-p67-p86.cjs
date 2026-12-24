#!/usr/bin/env node
/**
 * ui-primitives-rules-p67-p86.cjs —— P67~P86 规则表入口（拆分后保留稳定导出）。
 */
const a = require("./ui-primitives-rules-p67-p86a.cjs");
const b = require("./ui-primitives-rules-p67-p86b.cjs");

module.exports = { ...a, ...b };
