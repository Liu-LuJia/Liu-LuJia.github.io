# Lujia V3.4 访问统计

## 跨设备漏记排查与真机验收

已有 V3.4 环境只替换 blog-api 的完整生产 Worker，不改 D1、绑定或密钥。保留旧版以便回退。浏览器直接打开 /v2/visit 是 GET，403 符合预期，响应头 X-Blog-Stats 应为 visit-delivery-1。

1. 电脑打开作者统计页，点击「近 7 天」，记下刷新时间、今日 PV、UV、设备和目标文章次数。选用一部未登录过作者账号的手机，另开新标签页，直接输入 https://liu-lujia.github.io/#visit-debug 。如果已停留在首页，完整刷新一次。仅修改锚点不会触发新的访问。正常显示「访问诊断 V1」。普通链接不显示诊断。
2. 保持前台，最多等待约 25 秒。此链接走正常统计流程，真实打开一次会计入一次。只有诊断模式会请求 /v2/visit?check=1 并记录 stats_visit_check 及固定结果码。诊断不发送锚点，不新增访客信息。记录时间（UTC+8）及底部文字即可，不要分享浏览器存储、请求正文或网络导出文件。
3. 手机再打开一篇公开文章，在文章网址末尾加 #visit-debug 后完整加载。对比电脑统计页刷新后的数据。无其他访问时，每次完整加载对应 PV +1，文章页也应对应文章 PV +1。全新浏览器第一次访问才预期 UV +1，禁用存储时 UV 仅为估算。点击同一时间范围会重新取数，自定义日期需手动查询。PWA 内正常打开并站内换页也应计数，只切到后台再回来不计新 PV。
4. 若手机未收到响应，用同一浏览器分别在 Wi-Fi 和移动网络测试。还可直接打开 https://blog-api.liulujia.workers.dev/v2/visit 看能否收到 403。能打开博客不保证能连接另一个域名。403 只验证基本可达，不证明跨域 POST 成功。不要关闭隐私保护或绕过网络限制。

| 手机底部或接口结果 | 排查方向 |
| --- | --- |
| 无提示或一直等待脚本初始化 | 确认是完整加载诊断网址。检查是否旧 HTML、脚本未加载、被阻止或浏览器不兼容 |
| 未发送 | 看作者标记、页面可见性、随机数支持。曾登录作者的浏览器即使退出仍可能排除，可用干净浏览器作对照 |
| 未获响应 | 查同一时间 Cloudflare 的 /v2/visit 请求和 stats_visit_check。网络、跨域、拦截和响应丢失均可能，空日志也可能是未开启或采样 |
| 收到 204，未返回写入结果 | 核对生产 Worker 是否更新、跨域响应头是否可读 |
| 已过滤 | 看原因。bot、prefetch、author、limit、invalid、path、catalog 分别表示机器人、预加载、作者、限流、格式、路径、清单。duplicate 表示同一事件已写过，重试不会重复计数 |
| 写入失败 | 查 stats_write_failed 和 AUTH_DB 绑定，不要删除或重建表 |
| 已写入 | page 为全站，article 为全站和文章，pending 为全站已记而文章待核对。若数字不变，核对下方 D1、作者接口及页面刷新时间 |

登录作者账号后检查 /v2/editor/stats?days=7 的 current、device、posts，与统计页及生产 AUTH_DB 只读结果对比。数据库有增量但接口没有时检查日期、绑定和查询，接口有增量但页面未更新时核对刷新和页面错误。日志不保存请求体、原始 IP、UA、访客 ID 或事件 ID。

```sql
SELECT day,kind,label,n FROM stats_counts
WHERE day=date('now','+8 hours') AND kind IN ('pv','device','post')
ORDER BY kind,n DESC;
SELECT count(*) AS uv FROM stats_days WHERE day=date('now','+8 hours');
```

## 上线顺序

1. 先初始化 D1。在 Cloudflare 控制台打开 Workers & Pages → blog-api → Bindings，核对生产环境 AUTH_DB 对应的 D1 数据库（原名 blog-auth-v21）。打开该数据库的 Console。把 worker/stats-schema.sql 内容粘贴执行。如果控制台仅允许单条执行，按分号依次执行。脚本可重复执行，只新建统计表和索引。保留原来的会话、文章、附件表，无需重跑原 schema.sql。无需新增密钥、变量、绑定或购买统计服务。
2. 执行下面的只读查询，应看到 stats_counts、stats_days、stats_gate、stats_unique 四张表。

   ```sql
   SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'stats_%' ORDER BY name;
   ```

3. 再更新 Worker。在 blog-api 记录当前生产版本，留好旧代码。用文本编辑器打开与该版本对应的完整 blog-worker.mjs，复制全文到 Edit code 的入口模块，点击 Deploy。使用交付包内文件或从开发分支执行 npm ci 和 npm run build:worker 生成 public/downloads/blog-worker.mjs。不要单独粘贴 worker/index.mjs。合并前正式网站的下载链接仍为旧版。
4. 登录 [作者管理](https://liu-lujia.github.io/admin/) 查看今日概览，进入[访问统计](https://blog-api.liulujia.workers.dev/v2/stats)。未启用采集前没有历史数据。若显示统计不可用，先核对生产绑定和表，勿删除旧库。
5. 确认准备启用后再合并 dev/blog-v3.4-stats 到 main，等待 Pages 发布成功。仅替换 Worker 无法让旧版静态页上报。若已先合并，记录从 Worker 和表均正常工作后开始，期间缺失的数据无法补回。
6. 在一个未登录的普通浏览器或无痕窗口打开博客首页，再进文章、刷新、返回。到作者后台重新打开统计，核对这几次浏览和同一浏览器去重情况。线上还有其他读者，不能把总数的所有变化都归于本次测试。不要在作者常用窗口清空网站数据。真实测试访问也会被计入。
7. 如需停用，先撤回前台采集脚本，再回滚 Worker。紧急情况下可直接回滚 Worker 停止接收，旧页面的请求会静默失败。保留 D1 表，不要回滚整库，以免丢失作者数据。

## 口径与边界

- UTC+8，按服务器收到访问的时间分日。今日与区间分开。趋势在首次有效访问前留空，之后无记录的日期按零显示，断网和服务异常也可能导致少计。累计不含历史导入。
- PV 为公开页面实际显示次数。预加载、页面片段定位、切标签页、同页搜索、首页年份切换和独立工具 /recite/ 不计。刷新、站内换页和浏览器返回到页面各算一次。已在当前浏览器存在作者登录标记时跳过采集，退出后标记可能保留。作者换用全新浏览器仍可能被算作访客。
- UV 为浏览器本地随机 ID 的去重估计。不同设备、无痕窗口、清除站点数据或禁用持久存储会影响准确性。应用不读取精确位置，不用设备指纹。公开统计上报不带 Cookie，不传查询参数、页内锚点、完整来源地址或文章正文。
- 来源按每次访问的站内、直接或未知、常见域名和其他外站分类。国家或地区取自 Cloudflare 的国家代码，设备由浏览器标识粗分。文章排行按路径统计，改路径后单独计数。只使用公开清单。正常缓存两分钟，刚发布的文章可能短期少计。
- 自定义日期为含首尾在内的最近 365 天。stats_days 保留每日去重摘要，stats_counts 的来源、设备、地区、热门文章保留 365 天。为累计统计，长期保留每日 PV 总数及 stats_unique 中每个随机 ID 的单向摘要，不保存其访问路径历史。stats_gate 使用 10 分钟去重窗口。过期记录在后续有效请求时清理。
- 同一浏览器每滚动 60 秒最多 30 次。单 Worker 实例内再以每分钟换盐的内存摘要限制每个网络地址每分钟 120 次，原始 IP 不写入统计库或应用日志。常见机器人、预加载和重复事件会被过滤。公开端点可以被模拟，统计不适用于审计或计费。Cloudflare 平台自己的网络日志独立于本功能。
- 访问统计仅作者会话可读。若通过 PWA 进入后台，沿用既有 Worker 域名和登录方式，禁止把 Cookie 或授权令牌放进链接。

## 文章统计恢复与生产验收

本次无需改表。保存现有 Worker 版本后，将本次完整 blog-worker.mjs 更新到 blog-api 的 Production，保留绑定。Pages 下载包更新与 Worker 实际部署是两步。

1. 查看 Cloudflare 的生产部署版本和时间。浏览器直接打开 Worker 的 /v2/visit，GET 应为 403。网络面板的响应标头应含 X-Blog-Stats 值 catalog-recovery-1。没有该标记时，先核实是否用了正确版本。
2. 登录后台，记录当日总量及某篇文章原有次数。另开未登录且无作者标记的普通浏览器窗口，在网络面板筛选 /v2/visit，打开该文章一次。核对 POST 的 page 与 /post-titles.json 键完全一致。只核对路径、时间、状态码和下列标头，不分享 HAR、访客标识或 Cookie。真实访问会计入统计。
3. 没有 POST 时检查页面可见性、作者标记和请求拦截。204 时查看 X-Blog-Visit。article 表示已写入文章和基础计数，pending 表示已计入基础数据并暂存待核对，ignored 表示被过滤、重复或限流，page 表示普通页面。503 时查 stats_write_failed 和 D1 绑定。
4. Cloudflare → Workers & Pages → blog-api → Observability → Logs 按时间查 stats_catalog_failed（fetch、timeout、redirect、http、parse、format）、stats_cache_failed、stats_catalog_miss、stats_recovery_failed。未开启或采样缺失时，空日志不能证明没有故障。
5. 在 AUTH_DB 对应的 D1 Console 前后各执行一次只读查询。核对同一天目标文章是否增加一次。若跨午夜则分别查两天。

    SELECT day,kind,CASE WHEN kind='post' THEN label ELSE '' END AS path,SUM(n) AS views
    FROM stats_counts WHERE kind IN ('pv','post','post_wait')
    AND day>=date('now','+8 hours','-6 days')
    GROUP BY day,kind,path ORDER BY day DESC,kind,views DESC;

6. 用已登录窗口看 /v2/editor/stats?days=7 的 posts 和 pending，再刷新 /v2/stats 的近 7 天。数据库有而接口没有时核对日期、前 15 名、数据库绑定。接口有而页面没有时检查显示逻辑。还可用同一浏览器从归档点进另一篇文章，核对该文章只增一次、同一访客不重复计入 UV。

清单异常时最多沿用 24 小时内的已验证公开清单，实例内失败后 30 秒重试。无可用匹配时只暂存按 UTC+8 日期聚合的路径摘要和次数（post_wait），每天最多 512 种，保留最近 7 天，后续有效访问清理过期行。清单恢复后，下一次重新加载清单的有效文章访问或查询有待核对记录的日期区间会尝试原子补计。只补已匹配的文章，不重复增加基础总量。未确认路径不进入排行。故障期间符合路径格式的伪造上报也可能影响基础总量。超限、过期或旧版已丢弃的记录无法恢复。不要清空统计表或还原整库。
