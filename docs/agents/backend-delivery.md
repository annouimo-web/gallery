# Gallery 后端验收与接入

基线为 `dev` 的 `6d6bbce`。新 Worker 在本地完成构建和隔离运行。旧系统仍由原资源运行，生产接管另行批准。

## 本地验收

使用 Node.js 24。

```sh
npm ci
npm run check
npm test
```

`npm test` 先运行 Wrangler dry-run 构建，再运行领域、Miniflare D1 和实际 Service Binding RPC 测试。GitHub API 通过模拟服务测试，包括手动与 Cron 备份、并发分支更新、已提交但响应丢失、前后备份失败和单独重试。维护测试还覆盖审核后及备份后插入并发写入、D1 完整回滚和无法确认的数据库响应。当前无远程 D1、真实 GitHub 备份凭证或云端 Worker 验收结果。交接时只读核实 `annouimo-web/gallery-storage` 为公开仓库，应用会拒绝该目标。

本次通过 `npm ci --no-audit --no-fund`、`npm run check` 和 `npm test`（24/24）。另外用 `wrangler d1 migrations apply DB --local --persist-to <临时目录>` 验证两份 SQL 迁移，并用下列命令恢复合成快照，确认未知完成日期和历史字符串 ID 原样回读。

本地隔离恢复从指定 Git 提交取出根目录中的七个快照文件。输出路径应尚不存在。命令会建立带迁移的本地 Miniflare D1，并回读比对完整快照。

```sh
npm run restore:local -- /path/to/checked-out-snapshot /path/to/new-local-d1
```

## Website 接入

公开 Worker 配置 `{ "binding": "GALLERY", "service": "gallery", "entrypoint": "GalleryPublic" }`，使用 `env.GALLERY.getCatalog()`。此入口提供作品类型和公开目录摘要。

经 Access 验证身份与授权的 Admin Worker 配置 `{ "binding": "GALLERY_ADMIN", "service": "gallery", "entrypoint": "GalleryAdmin" }`。方法签名见 [worker.ts](../../src/worker.ts)。日常读写按方法返回业务对象或抛出错误，`getWork` 找不到时返回 `null`，`recordProgress` 在进度相同时返回 `null`。维护录入和快照只走管理绑定。

管理端以 `getOverview()` 一致读取管理页面所需的六类业务事实。备份与确认 RPC 的 `backupRepository` 来自 Gallery 当前环境配置。管理端调用 `previewPlan(plan)`，展示 `difference.entities` 的实际对象前后值、`difference.home` 的顺序变化，以及 `reinterpretedProgress` 里数值相同但因单位或经历转移而改变含义的历史进度。响应的 `before` 和 `after` 仅提供差异中相关对象的名称与经历标识。用户确认后，原样调用 `confirmPlan(plan, confirmation)`。签名绑定方案、实际差异、当前快照和数据库修订号。

| 确认结果 | 管理端处理 |
| --- | --- |
| `applied` 或 `unchanged` | 展示已应用及前后备份提交，或提示无需修改 |
| `invalid-plan`、`conflict`、`review-stale` | 展示校验问题、冲突字段或重新预览 |
| `backup-failed` | 本次未写入 D1，展示备份错误 |
| `database-failed` | D1 约束导致整批回滚，展示错误并重新预览 |
| `database-unconfirmed` | 核查当前状态后决定是否重新预览和执行 |
| `applied-verification-failed` | D1 已提交，先核查当前状态及差异，再决定是否手动备份 |
| `applied-backup-failed` | D1 已提交，单独调用 `backupNow()` 重试备份 |

清单正文按 CommonMark 文本节点识别字面标记 `{{work:ID}}`。格式容器中的文本可以引用作品。代码块、行内代码、链接地址、HTML 块和转义的起始花括号不产生引用。Website 可复用 [workReferences](../../src/domain/agents/validation.ts) 或遵循同一规则，保留转义和节点边界，渲染时禁用原始 HTML。快照日期使用 `Date.toISOString()` 形式的 UTC 时间，未知历史时间使用 `null`。

## 后续环境配置

- `wrangler.jsonc` 中 D1 绑定为本地占位。预览、生产应分别使用独立的 Worker、D1 和备份目标，配置各自的 Service Binding 与 Secret。保持无 routes、`workers_dev: false`、`preview_urls: false`。
- 配置 `BACKUP_REPOSITORY`、`BACKUP_BRANCH`。目标应为专用私有仓库，分支须先有初始提交。以仅能访问该仓库且具 Contents 读写权限的 GitHub 凭证作为 `BACKUP_TOKEN`。保持目标私有，避免在备份运行期间变更可见性或重写分支。
- `REVIEW_SECRET` 需要每个环境各自至少 32 字节的随机 Secret。更换密钥使先前审核签名失效。
- Cron 默认每日 UTC 04:00（北京时间 12:00），可改 `triggers.crons`。保留手动备份和独立恢复的验收记录。使用获准的非生产私有仓库验证真实 GitHub 权限、分支保护与写入耗时后，再考虑生产配置。

D1 新迁移为六张业务表添加修订号触发器。维护在 D1 批事务内校验同一修订号，推迟外键检查到提交时，逐行应用差异。唯一名称交换和经历转移使用事务内临时值。GitHub 提交通过 `expectedHeadOid` 比较并更新绑定分支。D1 与 GitHub 分别提交，结果必须按上表处理。Cloudflare 的批事务与延迟外键语义见官方文档。[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [D1 外键](https://developers.cloudflare.com/d1/sql-api/foreign-keys/#defer-foreign-key-constraints) · [Worker RPC](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/)

## 历史迁移待讨论

已只读核对固定提交 `eb2d8862c0d339a9902c7cb9c734740305ec756c` 的旧 schema、日期规则、状态派生和合成夹具。旧夹具包含未接触、进行中、已完成、搁置、重读及单条完成日志。夹具不代表线上数据分布。[旧 schema](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c/migrations) · [旧夹具](https://github.com/annouimo-web/gallery/blob/eb2d8862c0d339a9902c7cb9c734740305ec756c/test/fixtures/seed.sql)

| 旧字段或情况 | 映射和待核查事项 |
| --- | --- |
| `works.id`、`legacy_id`、`deleted_at` | 保留当前稳定的字符串作品 ID。核查数字旧 ID 的对应关系、重复及软删除记录是否纳入。经历可按旧 `work_id` 与 `round` 建立稳定映射，进度优先保留有效的旧日志 ID。 |
| `type`、`total_progress`、`total_snapshot` | 类型名称归并到作品类型。旧表只记录总量，无法仅由数字判定单位或分辨总量 1 是实际计量还是二元占位。特别核查同一作品不同轮次单位不一致、总量变化及超出新范围的记录。 |
| `logs.round`、`seq`、`event`、`status` | 按作品与轮次重建经历事实，以日志顺序区分事实。核查仅有完成事件、状态日志携带进度、推断日志和多段未完成经历。遇到同一作品重叠未完成经历，记录供人工决定。旧搁置、弃读不会成为新状态，首页顺序另行确认。 |
| `logged_at`、`logged_on`、`inferred`、`date_precision`、`sort_rank` | 核实可靠的时间戳与仅知日的记录。仅知日采用当地正午，旧站使用 `Asia/Shanghai`，可靠性未知则保留 `null`。旧展示排序或推断时间不当作日期证据。已知完成事实即使日期未知也保留。 |
| `short_review`、`long_review_url` | 旧短评已确认不导入新业务模型，须留在原始备份。旧长评先清点实际链接和文章，确认 Writing 或其他归档去向。 |

本次只验证新格式的隔离恢复。历史数据转换需要获准的脱敏样本或隔离副本及上述决策。
