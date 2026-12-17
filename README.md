<img width="1053" height="575" alt="image" src="https://github.com/user-attachments/assets/6bfb4543-7018-4e31-b3a2-caa091963081" /># 练习盒 · Practice Box

**[打开免登录演示](https://practice-box-try.empathyyy127.chatgpt.site)** · **[下载 JSON 题库模板](examples/question-bank.json)**

## 1 分钟试用自己的题库

1. 打开演示页，可以直接试刷内置的 6 道原创题；也可以点「下载题库模板」。
2. 用记事本或任意文本编辑器打开 `question-bank.json`，改 `name` 和题目内容，以 UTF-8 保存。
3. 回到演示页点「导入题库 JSON」，选中保存的文件。新题库会单独加入下拉列表，不覆盖示例题库。

模板示范单选、多选、判断和简答自评。选择题按选项顺序用 `"A"` 或 `["A", "C"]` 填答案，判断题用 `"type": "判断"`，简答题用 `"type": "简答"` 加 `modelAnswer`。章节用 `topic`，解析用 `explanation`。导入上限为 256 KB、400 道题。

这条导入路径只用于免登录演示和本机版。导入题目不会上传、不会进入云同步或排行榜。清除该站点的浏览器数据会清掉本机题库及答题记录。请自留原始 JSON。

一个面向个人和小组学习的刷题网站。练习可按题库、章节和题型组织，支持顺序或随机练习、错题、收藏、简答自评、继续上次练习和夜间模式。Cloudflare Pages 版本另外提供独立账号、手动跨设备同步、题库总榜及管理员后台。

本工程自带 6 道原创示例题，可以独立运行。仓库只包含程序、示例内容和测试，不包含其他实例的私有题库、媒体、数据库、用户记录、部署配置或密钥。请使用单独的域名、Pages 项目和数据库。

## 无网时在本机体验

需要 Python 3，无需安装项目依赖。

```sh
python build.py
```

用浏览器打开 `.build/demo.html`。离线页没有账号、排行榜或云同步，练习只存在当前浏览器里；用不同浏览器打开不会带过去。Windows 上如果 Python 启动命令是 `py`，用 `py -3 build.py`。

## 开发与测试

```sh
python build.py
node --check .build/worker.mjs
node tests/public-build.mjs
node tests/demo-import.mjs
node tests/admin-delete.mjs
```

测试需要 Node.js 24+，只用模拟账号和内存数据库。删号测试主动模拟一次存储错误，出现一条错误日志后仍应输出 PASS。页面模板在 `src/`；构建时自动生成 CSP 摘要。示例答案和前后端题库版本同步维护，向自己的实例添加内容时，不要重用已发布的题目标识。

## 单独部署自己的实例

构建脚本输出 `.build/practice-box-pages.zip`。自行创建一个**新的** Cloudflare Pages 项目，绑定独立的 D1 库 `BOX_ACCOUNTS`，为该域名另建 Turnstile。部署后先用测试账号验证注册、登录和同步。服务初次使用时创建所需数据库表。

| 配置 | 用途 |
| --- | --- |
| `BOX_ACCOUNTS` | 独立的 D1 数据库绑定，不用其他实例的库 |
| `BOX_PEPPER` | 独立随机生成的 32 字节密钥，以 64 个十六进制字符表示；现有实例运行中不要直接替换 |
| `BOX_TURNSTILE` | JSON 对象，字段 `hostname`、`sitekey`、`secret`；使用部署域名，不带协议 |
| `BOX_INVITE_SHA256` | 本实例注册邀请码的 SHA-256 十六进制摘要；邀请码本身应为高熵随机字符串 |
| `BOX_ADMIN_USERNAME` | 实例所有者自行选定的管理员用户名 |
| `BOX_ADMIN_BOOTSTRAP_SHA256` | 仅首次注册管理员使用的独立随机邀请码摘要，完成后移除 |
| `BOX_ADMIN_TOTP_SECRET` | 管理员验证器的独立 Base32 密钥，与其他实例分开 |

密钥填在部署平台的机密配置里，不放进仓库。请勿上传 `.build`、数据库导出、私有题库和正式部署包。

## 许可证

本项目的自有代码采用 [MIT License](LICENSE)。Bootstrap CSS 片段保留原 MIT 许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。自行导入的题目和媒体适用各自的授权条款。

