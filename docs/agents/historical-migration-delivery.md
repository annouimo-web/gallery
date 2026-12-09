# 历史数据迁移交付

从旧 D1 完整读取业务三表的原始行、列定义和表结构，以单条只读 SELECT 取得同一时间点的内容和行数。所用查询见 [legacy-export.sql](../../src/migration/agents/legacy-export.sql)。正式 SQL 导出端点可能暂时占用远端数据库，此次使用一致的 JSON 读取，原始导出保留旧表所有业务列。来源、读取时间和 SHA-256 在私有文件中记录。[Cloudflare D1 查询 API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)

转换保留稳定作品 ID、可复用的进度日志 ID、独立轮次和明确完成事实。旧二元进度及只用于导入的字段留在原始备份。日期使用有证据的旧事件时间，只有可靠日期时使用上海正午。作品在公开目录的位置按最近一段经历的开始日期决定，依次回退到该经历最早的可靠进度、可靠完成日期。这个回退值只用于展示排序。管理总览使用同一经历排序，进度仍按可靠时间及稳定 ID 排列。

## 在隔离环境复现

在 Node.js 24 环境安装依赖。输入取自只读 SQL 返回的单一 `dump` JSON 对象。先在私下核对数据库名、ID、导出时点和行数，将来源记录在 `source` 中。将附件中的个案规则转成独立 JSON。输出目录的父目录必须已存在且位于 Git 工作树外，程序会以私有权限创建新目录。

```sh
npm ci
npm run check
npm test
npm run migrate:historical -- /private/legacy-export.json /private/new-candidate /private/rules.json
npm run restore:local -- /private/new-candidate/snapshot /private/new-d1
```

规则 JSON 可带 `units`（作品 ID 到单位）、`uncertainUnits`（待确认单位的作品 ID）、`homeWorkIds`（经源库业务状态核验的首页顺序）、`dates`（日志 ID 到 `{ at, reason }`）、`compatibleTotals`（作品 ID 到已核实兼容的旧总量）、`keepIncompleteRound`（有明确证据时保留的未完成轮次）及 `confirmations`（含 `workId`、`round`、`progress`、`confirmedAt`、`reason` 的真实人工确认）。时间字段使用带毫秒的 UTC ISO 时间，规则文件和数据一同在私下保存。

转换输出七份标准业务 JSON、逐条旧日志映射和异常报告。报告包含源及规则哈希、每份快照的 SHA-256、行数比较、隔离恢复及两个读入口的结果。对人工确认的进度，另在内存 D1 检查后续记录可成为最新，并撤销该测试记录以核对原快照。退出码 `0` 表示通过隔离核对且无阻断，`2` 表示应查看私下报告后决定，`1` 表示输入或写入输出目录失败。快照内无转换报告、技术修订号和原始日志映射。

## 验收与边界

已使用真实旧库的只读导出及外部规则生成候选，再恢复至新建本地 D1。核对范围包括稳定 ID、作品与轮次、明确完成、有效进度、首页和公开目录。合成测试覆盖旧状态、二元占位、单位变化、未知日期、人工确认后续写入以及私有输出。实际个案、统计和原始引用见单独交付的私有报告。对时间未知或相互矛盾、且现有顺序无法完全表达的历史，保留原始证据并列出差异，等待人工验收。

交付限于 `dev`、只读源库与隔离环境。新生产数据库、旧库、正式备份仓库和域名保持现状。真实数据及候选快照未进入公开构建、Git 或 CI。
