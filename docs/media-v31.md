# V3.1 图片与附件

## 首次启用

1. 在 Cloudflare 的 **R2 Object Storage → Create bucket** 创建桶，例如 `lujia-blog-media`。使用默认标准存储即可。保持 **Public Development URL (r2.dev)** 禁用，不绑定自定义域名。浏览器通过 Worker 上传和读取文件，桶无需 CORS 规则。
2. 在 **D1 SQL Database → blog-auth-v21 → Console** 中分别运行 [media-schema.sql](../worker/media-schema.sql) 里的两条 SQL。第一条创建 `author_media`，第二条为文件列表创建索引。这是可重复执行的增量迁移。现有 `AUTH_DB` 继续存放会话和草稿。
3. 在 **Workers & Pages → blog-api → Bindings → Add binding → R2 bucket** 中，变量名填写 `MEDIA_BUCKET`，选择刚创建的桶，保存到 **Production**。保留现有的 `AUTH_DB`、OAuth 和 GitHub App 配置。无需新增密钥、环境变量或 GitHub 权限。
4. 等 GitHub Pages 部署完成。打开 [公开引用索引](https://liu-lujia.github.io/media-index.json)，首次应看到版本号 1 和一个 references 对象。从 [Pages 下载完整 Worker](https://liu-lujia.github.io/downloads/blog-worker.mjs)，在 **blog-api → Edit code** 中用这个文件的全部内容替换当前模块，点击 **Deploy**。单独复制仓库中的入口文件会缺少编辑器资源。
5. 从博客 `/admin/` 登录，进入新草稿，在正文中放置光标，打开 Markdown 工具栏的「附件」并选择一张图片。在预览中检查图片，再用未登录窗口访问 Markdown 中的公开图片地址，此时应为 404。发布这篇文章并等状态变为「已上线」后，刷新文章并用未登录窗口重新查看图片。首次更新可能需要等待 Pages 边缘缓存刷新。此时在文件库点击「引用」应看到文章路径，「删除」应提示文件仍在使用。

## 编辑和引用

在正文中粘贴图片或拖入文件。电脑上将鼠标移到 Markdown 工具栏的「附件」可选择「文件」或「文件库」。手机上点「附件」还可选择「相册」和「拍照」。文件库支持插入、检查引用和删除。浏览器可以导入微信提供的图片文件或内嵌图片数据。如果微信只提供本机路径、受保护链接或占位符，可在微信里打开原图复制，或另存到本机再选择。支持 JPEG、PNG、WebP、GIF 图片，以及 PDF、ZIP 和 UTF-8 纯文本附件。附件插入为下载链接。HEIC 照片请先转为 JPEG。

每个原文件最多 32 MiB，上传最多 10 MiB。浏览器支持时，对超过 800 KiB 的 JPEG、PNG 尝试等比缩小至长边 2560 像素、转为 WebP，仅采用更小的结果。GIF 和 WebP 保留原文件。文件库中保留显示名，R2 对象使用独立随机 ID。上传后可以撤回插入操作，或从文件库重新引用同一文件。

## 私有文件与删除

R2 中的原文件始终私有。编辑器在作者会话内预览。每次构建，Pages 根据已上线的文章、关于页和欢迎栏生成公开引用索引。公开地址只有在该版本引用了对应文件时才能读取，部署失败的草稿维持私有。移除已上线文章的最后一个引用后，公共缓存可能短时继续显示旧图。

删除前会检查当前正文、D1 中的其他私有草稿和 Pages 上线版本。无法查询线上引用时会暂停删除。从文件库删除采用软删除，原文件继续占用 R2 空间。这让另一标签页的未保存编辑、正在部署的提交和历史版本恢复都能继续引用原图。请勿配置自动清空整个桶的生命周期规则。

[R2 Worker 绑定说明](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/) · [Cloudflare D1 操作说明](https://developers.cloudflare.com/d1/get-started/)
