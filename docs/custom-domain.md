# liulujia.com 域名切换

目标主页 https://liulujia.com，www 自动转主页，后端 https://api.liulujia.com。保留原 D1、R2、OAuth App 与 GitHub App，不重建数据。

## 切换前准备

1. 用户已把 NS 交给 Cloudflare，绑定 blog-api 的 api.liulujia.com，并用平板国内网络看到 configuration 响应，说明当时新域名能连接。
2. 保存当前生产 Worker 版本。当前分支是迁移准备包，前台未合并前仍用旧地址。先替换 blog-api 完整 Worker，可保留 BLOG_URL=https://liu-lujia.github.io。新版显式兼容两个 API 主机，登录回调绑定本次请求的 API 主机，来源仍只接受 BLOG_URL。旧主机不要关闭，旧 OAuth 回调暂不修改。新 API 的 /v2/visit GET 应为 403，X-Blog-Stats 为 visit-delivery-1。
3. 导出旧博客同源的诵而记数据，并验证导出文件。换域名后浏览器 localStorage 不共享，本地数据、主题、随机访客 ID、作者标记和 PWA 安装不会自动转移。不要清除旧域数据。重新安装新域名 PWA。后台私有草稿和附件仍留在原 D1/R2；新域名需重新登录。累计统计保留，但原访客首次在新域名访问可能成为新 UV。

## GitHub 与 DNS

1. GitHub 个人账号 Settings → Pages → Add a domain 添加 liulujia.com。将实际提供的 TXT 主机名和值加入 Cloudflare DNS，仅 DNS。回 GitHub 验证，保留 TXT。
2. 仓库 Settings → Pages → Custom domain 填 liulujia.com 并保存。当前 Actions 部署模式需要控制台设置，自带 public/CNAME 不替代该设置。域名登记后再添加 DNS，避免未认领的域名指向 Pages。
3. Cloudflare DNS 添加 A，名称均为 @，分别为 185.199.108.153、185.199.109.153、185.199.110.153、185.199.111.153。代理先用「仅 DNS」，TTL 自动。添加 CNAME，名称 www，目标 liu-lujia.github.io，代理「仅 DNS」。保留已有 api Worker 自定义域与 TXT，勿增加通配符记录。
4. 等 Pages 检查和证书成功，开启 Enforce HTTPS。新域名必须有有效证书，不通过浏览器忽略证书错误。www 和旧 github.io 的重定向最终检查路径和参数。

## 正式切换

前端、后端与 OAuth 一起切换，中间可能有短暂登录不可用。代码检查通过后，先准备配置，再合并前端。

1. GitHub Settings → Developer settings → OAuth Apps → 原博客 OAuth App，将 Homepage URL 设 https://liulujia.com，将 Authorization callback URL 改 https://api.liulujia.com/auth/callback。保留原 Client ID 与 Secret。
2. Cloudflare blog-api Production 把 BLOG_URL 改为 https://liulujia.com。部署新 Worker。GITHUB_OWNER、其他 Secret、AUTH_DB、MEDIA_BUCKET、GitHub App 仓库授权不变。
3. 合并迁移分支并跟进 GitHub Pages 工作流。此后重新从 https://liulujia.com/admin/ 登录。在新主机登录发新的 Host-only Cookie，原主机 Cookie 不复制或放入 URL。
4. 在国内实际电脑、手机、平板核对主页、文章、图片、RSS、访问统计和 OAuth；新域 PWA 安装后核对编辑、保存、发布。用真实测试文章或由作者确认的内容检查正式写入，不把模拟仓库成功视为真实发布成功。
5. 从干净浏览器访问 https://liulujia.com/#visit-debug 及文章诊断页，应出现已写入。作者页刷新今日与文章排行。原统计数据保留。

## 兼容与回退

- 已发布图片地址改为 api.liulujia.com。渲染、RSS、公开索引、草稿引用检查同时识别旧/新附件 URL；私有预览走当前编辑器同源，仍需登录。
- 保留旧 workers.dev 供旧附件链接访问，国内仍可能不可达。公开页面和新编辑器使用新主机。
- GitHub Pages 绑定根域会影响同仓 /recite/，切换前务必完成本地数据导出。若需要回到旧站导出，先联系维护者安排临时读取方式，不通过上传私人数据恢复。
- 回退时恢复前端对应版本和 GitHub Pages 原域设置，将 BLOG_URL 与 OAuth 回调恢复旧值。不要回滚整库或清空草稿、会话与统计。

## 官方依据

- https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site
- https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages
- https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
