role=${GA_ROLE:-}
sha=${GA_CALLBACK_SHA:-}
pr=${GA_PR_NUMBER:-}
cnb_sha=${CNB_COMMIT:-}
short=$(printf '%s' "$sha" | cut -c1-8)
cnb_short=$(printf '%s' "$cnb_sha" | cut -c1-8)
merge_sha=${CNB_PULL_REQUEST_MERGE_SHA:-}
merge_short=$(printf '%s' "$merge_sha" | cut -c1-8)
# 六态（）：前三种「两边都有 sha、比得出来」，后三种「比不了」——
# 而「比不了」的三种指向不同的下一步，不能合成一个 unbound：
#   no-sha / unbound      ⇒ 派发侧没带 sha，去核 GA 收尾 job 的读数；
#   merge-env-absent      ⇒ 平台形态，这一档不注入 CNB_PULL_REQUEST_*；
#   other-sha / bound     ⇒ 两边都有值，比出来的结论（后者才是正主）。
if [ -z "$sha" ] && [ -z "$merge_sha" ]; then
target=no-sha
elif [ -z "$sha" ]; then
target=unbound
elif [ -z "$merge_sha" ]; then
target=merge-env-absent
elif [ "$sha" = "$merge_sha" ]; then
target=bound
else
target=other-sha
fi
match=match
if [ -n "$sha" ] && [ -n "$cnb_sha" ] && [ "$sha" != "$cnb_sha" ]; then
match=mismatch
fi
# 同源校验的另一半（）：本 build 属于哪张 PR。`sha_check` 分不开
# 「 的回调」与「 接到  的回调」—— 回调绑的 sha 就是它
# 自己那条 build 的 sha，本来就 match；能分开的只有 PR 号。
cnb_pr=${CNB_PULL_REQUEST_IID:-}
pr_match=match
if [ -n "$pr" ] && [ -n "$cnb_pr" ] && [ "$pr" != "$cnb_pr" ]; then
pr_match=mismatch
fi
echo "[ga-verdict] callback sha=$sha (short=$short) pr=$pr role=$role"
echo "[ga-verdict] callback cnb_commit=$cnb_sha (short=$cnb_short) sha_check=$match"
echo "[ga-verdict] callback merge_sha=$merge_sha (short=$merge_short) pr=$pr target_pr=$pr target_check=$target"
echo "[ga-verdict] callback cnb_pr=$cnb_pr pr_check=$pr_match"
# 回调自报的身份（ISSUE ）：这一行是回读格在「没有构建历史读权」
# 时唯一拿得到的归属证据。三环归属都要 `repo-cnb-history:r`，而 PR 档令牌
# 拿不到（）、那枚读权在 PR 事件上也没有开关可改（）—— 但**本
# build 自己的日志**走的是 `repo-cnb-trigger:r`（派发那一跳用的那枚）。
# 平台不许我们写 status 的 `description`（实测回读到的仍是本 build 自己的
# 终态摘要 `success [4.7s]`），所以身份只能从日志这一侧念出来。
# ⚠️ 自报行**一行一条、`sha=` 在前**（ISSUE  现场）：`echo` 内建不解释
# `\n`，旧写法原样打出一行字面量（`[ga-verdict] <short>\npr=<号> sha=<sha>`），
# 而回读格那条正则要 `sha=<40位>` 与 `pr=` 在**同一行**且 `sha=` 在前 ⇒
# 自报身份恒认不出，PR 档（三环归属 403）下这一格恒退 2。
echo "[ga-verdict] callback self sha=$sha pr=$pr"
# `merge-env-absent` 的处置（ISSUE ）：只念状态名会停在「比不了」——
# 这一档是平台形态（`api_trigger*` 不注入 CNB_PULL_REQUEST_*），而本 build
# 的绑定 sha 就是派发时写进去的预合并 sha，本身就是权威归属键。
# 与 `scripts/ci/ci-ga-verdict-judge.mjs` 的同名分支逐行同形。
if [ "$target" = "merge-env-absent" ]; then
echo "[ga-verdict] target disposition: merge-env-absent -> bound sha is authoritative, readout enumerates callbacks by GA_CALLBACK_SHA (no action here)"
fi
if [ "$role" != "callback" ]; then
echo "[ga-verdict] role is not callback, inconclusive (not a pass)"
exit 2
fi
# 不同源 ⇒ 没结论（2），不是红：那条结论不是本跑判了什么，折红等于拿
# 别人的失败拦本 PR 的合，折绿则是更坏的放行。点名「收到的是哪一笔」，
# 让「等下一个正确回调」成为可判的下一步。
other=""
if [ "$match" = "mismatch" ]; then
other="sha($short != $cnb_short)"
fi
if [ "$pr_match" = "mismatch" ]; then
other="${other:+$other }pr($pr != $cnb_pr)"
fi
if [ -n "$other" ]; then
echo "[ga-verdict] callback not of this run: $other -> inconclusive (not a pass), wait for this run's callback"
exit 2
fi
v=$(printf '%s' "${GA_VERDICT:-}" | tr '[:upper:]' '[:lower:]')
case "$v" in
success | neutral | skipped)
echo "[ga-verdict] callback conclusion=$v sha=$short -> success"
exit 0
;;
# 被后来的一跑取代 / 取消：折 2（没判过），不冒充判据红。
# 与 `scripts/ci/ci-ga-verdict-judge.mjs` 的 `unknown | cancelled` 分支同形。
unknown | cancelled)
echo "[ga-verdict] callback conclusion=$v sha=$short -> inconclusive (superseded/cancelled, not a red assertion)"
exit 2
;;
*)
echo "[ga-verdict] callback conclusion=$v sha=$short -> failure"
exit 1
;;
esac
