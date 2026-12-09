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

## 历史迁移

最新已确认规则、CLI 和隔离验收记录见 [历史迁移交付](historical-migration-delivery.md)。真实数据和逐条异常另行私下交付。
