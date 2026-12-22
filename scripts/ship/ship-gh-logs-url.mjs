#!/usr/bin/env node
/**
 * GA run 的网页 URL（呈现件与取数件共用，避免循环依赖）。
 *
 * @param {string} repo `owner/repo`
 * @param {number | string} runId run id
 * @returns {string} 人直接点开的 URL
 */
export function ghRunHtmlUrl(repo, runId) {
  return `https://github.com/${repo}/actions/runs/${String(runId)}`;
}
