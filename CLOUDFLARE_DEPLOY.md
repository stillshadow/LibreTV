# 影阁私人站点部署

网站通过 Cloudflare Workers Builds 发布，生产分支为 `main`，Worker 名为 `libretv-stillshadow`，部署命令为 `npm run deploy`。工作台内的观影页和浏览器访问同一站点。日常访问无需管理电脑开机。

## 网站访问与网盘

- 在 Worker Secrets 设置初始站点密码 `PASSWORD`、稳定且随机的 `PROXY_SECRET`、百度网盘应用的 `BAIDU_APP_KEY` 和 `BAIDU_APP_SECRET`。可选的 `HAISOU_API_KEY` 仅用于登录网盘后的资源搜索。不要把这些值写入仓库、日志或交接文件。
- 百度应用的站点回调默认为 `https://tv.stillshadow.com/api/pan/callback`，其他站点请设置 `BAIDU_REDIRECT_URI`。保留原工作台的本地 OAuth 回调。每位使用者验证站点密码后，用自己的百度网盘授权「池边影的影视小站」文件夹。已有第二目录的授权继续只读。
- 绑定 D1 为 `HISTORY_DB`，保持 `YINGGE_ACCESS_D1=1`。首次使用自动建立访问设置表 `yingge_access` 和个人进度表 `yingge_history`。不要改变 `PROXY_SECRET`，它参与百度账号索引和会话保护。改站点密码不会改变个人历史的索引。
- 旧版公共片单、共享历史、代理、发布和通用影片搜索不再提供服务。旧表保留，网站不会把共享历史导入个人账号。网站仅在当前会话获准的目录内获取播放数据，浏览器仍需支持相应编码。

## 配对站点主人的工作台

1. 在管理电脑的工作台源码目录运行 `npm run cinema:enroll`。工具用 Electron 加密保存本机设备凭据，只打印公钥的 SHA-256 指纹。已有设备会复用原凭据。
2. 在自己的部署配置中指定 `YINGGE_OWNER_ORIGIN` 和 `YINGGE_OWNER_FINGERPRINT`，并在工作台中将站点地址设为相同来源。复制本仓库部署其他站点时务必替换或移除原指纹，尤其不要复用原站点的域名和数据库绑定。未设置指纹时管理接口拒绝访问。
3. 重新部署后，在工作台「影阁 → 管理」设置访客密码、让旧登录失效或查看服务状态。也可用 `npm run cinema:status` 只读确认是否配对。管理请求由本机签名，不能凭站点密码管理。换管理电脑时按上述步骤重新配对，替换指纹使旧电脑失去管理权限。

工作台设置新密码后，D1 仅保存带随机盐的密码校验值和版本。新密码取代初始的 `PASSWORD`，重新部署保留修改。改密码与全部退出都会令原有登录失效，已加载到设备的内容和百度官网的登录不受影响。请用独立渠道将站点密码告知熟人。

## 验收

运行 `npm run typecheck`、`npm run lint`、`npm test`、`npm run cf:build` 和 `npm run test:private`。最后一项只连接本机 Worker，用临时 D1 和模拟账号验证隔离、修改密码及撤销登录。真实百度授权、媒体编码和播放仍须用各自账号验证。
