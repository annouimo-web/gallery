# GitHub 写入性能实验

实验日期：2026-12-08（北京时间 22:14–22:18 的有效样本）。本记录为已完成的技术实验归档，不是正式服务代码或持续测试设施。

## 问题与方法

陈列室单用户、日常最多写入约 3 次。测试 Cloudflare Worker 到 GitHub 的真实写入延迟，判断是否需要异步写入设施。

在 demo Worker 增设独立临时测试路由，使用仅限 gallery-storage 测试仓库的 PAT Secret。REST Contents API 与 GraphQL createCommitOnBranch 分别测试已知 SHA/HEAD 和先查询版本再写入。使用顺序请求、间隔 1.2 秒、每次改写约 2 KB 的合成单文件，记录浏览器端到端、Worker 内计时、读取和提交耗时。已知版本组第一次准备请求单独计时，随后使用上次返回的版本；准备请求不计入保存样本。失败即停止，不自动重试。

首次尝试因 Worker 未启用 fetch_redirect_error 兼容标志而在发送 GitHub 请求前报错，随后改用 manual 并拒绝重定向。保留该失败样本但不纳入有效 GitHub 写入统计。

- [原测试源码（固定版本）](https://github.com/annouimo-web/gallery-storage/blob/cc63f9e61e08c48ea39f934b270f7b8b1bbdf14a/benchmark/worker.js)
- [实验完成后的仓库快照](https://github.com/annouimo-web/gallery-storage/tree/da9465cbfcb0291b8cb119ac14cd9dc83175edb8)
- 本目录的 worker.js 为实验源码快照；包含原临时口令哈希，不包含 GitHub Token 或口令明文。仅供查阅，不部署、不复用原测试凭证。

## 实测结果

以下数据从用户导出的 JSON 重新计算，单位 ms。P50 为中位数，P95 为最近秩；10 次样本的 P95 等于最大值。读取、提交及浏览器总耗时为分别计量的阶段。

| 方法 | 成功/次数 | 浏览器 P50 | P95 | 最大 | 平均读取 | 平均提交 | 平均浏览器总耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| rest-known | 30/30 | 1909 | 3406 | 6907 | 0 | 1572 | 2239 |
| rest-fresh | 10/10 | 2086 | 3313 | 3313 | 304 | 1453 | 2230 |
| graphql-known | 10/10 | 1958.5 | 2690 | 2690 | 0 | 1547 | 2001 |
| graphql-fresh | 10/10 | 2560 | 6550 | 6550 | 446 | 1703 | 3047 |

60 次有效写入均成功。GraphQL 已知 HEAD 的浏览器 P50 约 1.96 秒；两条直接提交路径中位数仅差约 50 ms。REST 已知 SHA 的一次 6907 ms 样本主要发生在提交阶段（6648 ms）；GraphQL 先查询的一次 6550 ms 样本主要发生在 Worker 计时之外（Worker 2047 ms、提交 1613 ms），具体原因未验证。数据生成的计时均为 0 ms，不代表实际没有 CPU 开销。

原始导出（JSON 文本按文件内容归档，不承诺字节级格式一致）：

- [results/rest-fresh.json](results/rest-fresh.json) — gallery-benchmark-1796739448395.json
- [results/graphql-fresh.json](results/graphql-fresh.json) — gallery-benchmark-1796739539798.json
- [results/graphql-known.json](results/graphql-known.json) — gallery-benchmark-1796739489945.json
- [results/rest-known.json](results/rest-known.json) — gallery-benchmark-1796739388194.json
- [results/initial-compatibility-failure.json](results/initial-compatibility-failure.json) — gallery-benchmark-1796739157663.json

## 实验当时的结论

采用 GraphQL createCommitOnBranch 直接提交，支持多文件原子提交和 expectedHeadOid 版本检查；利用已知 HEAD 减少一次查询。日常操作可乐观更新、显示保存状态，确认 GitHub 成功后才认定保存成功。失败保留修改，超时先确认提交结果，防止重复提交。每天至多几次操作，现有体验已可接受，研究者认为不值得引入 Queues、Workflows 或其他异步设施。

本轮只验证单文件小规模写入，未测试多文件、较大数据、私有正式仓库、并发冲突、长期可用性或缓存。60 次短时连续成功不能证明长期成功率。正式业务代码与数据模型尚未确定，不把本实验的实现当作正式存储模块。

## 后续选型（2026-12-09）

研究者重新明确需求：重视长期历史、独立备份与迁移、误修改保护、差异查看和 AI 高风险修改前审核，不要求 Git 式分支合并或逐次永久历史。直接 GitHub 写入虽已验证可行，但没有必要将数据库的查询、事务及约束能力重新实现。现已改用 D1 为唯一权威数据源，GitHub 仅保存低噪音 JSON 业务快照；通过 Gallery Worker 导出、Admin Worker 的 Access 保护入口与 GitHub Actions 定期或手动备份。高风险修改前确认备份成功。当前要求见[架构总纲](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md)及[协作入口](../../../AGENTS.md)。原实验方法、源码和结果保持不变，新备份及恢复机制尚未实现或验证。

### 备份触发方案的进一步调整（2026-12-09）

为使 AI 集中维护脚本执行前自动备份且确认成功，曾比较 Worker 触发 GitHub Actions 与 Worker 直接备份两种方式。两者都需 GitHub 凭证；直接提交可省去工作流启动、轮询、专用下载入口及 Access Service Token。研究者接受备份约 5–6 秒的等待，因此确定由 Gallery Worker 统一同步备份，定时、手动和维护前触发复用同一能力。此前 Actions 方案不再作为当前要求；D1 仍是唯一权威数据源。原实验仅为小文件写入提供依据，完整快照性能、并发保护、失败处理及恢复尚待验证。
