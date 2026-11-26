# 炉石卡牌 & 网易大神卡组资讯推送（GitHub Actions + 飞书 + 微信 + PushPlus）

每天定时拉取两类资讯：① 炉石传说卡牌资讯；② 网易大神的热门卡牌、天梯卡组推荐和卡组代码。用 LLM 筛选打分 + 生成中文摘要，自动推送到飞书群、微信公众号模板消息和 PushPlus。三条通道互相独立，配哪个推哪个。

## 文件结构

```
ai-news-pusher/
├── package.json
├── src/
│   └── index.js              # 主逻辑：拉 RSS → 去重 → LLM 筛选 → 飞书 + 微信 + PushPlus 推送
└── .github/
    └── workflows/
        └── daily-ai-news.yml # GitHub Actions 定时任务
```

## 配置流程

### 第 1 步：建飞书群机器人
1. 飞书群 → 设置 → 群机器人 → 添加机器人 → **自定义机器人**
2. 名字随便起（如「炉石日报」），复制 Webhook 地址（形如 `https://open.feishu.cn/open-apis/bot/v2/hook/xxxx`）

### 第 2 步：准备微信公众号模板消息（可选）

> 模板消息仅**认证服务号**可调用；订阅号、未认证号无法使用。

1. 登录微信公众平台 → 模板消息 → 从模板库选用或新建模板，字段按下面配置（字段名要与代码完全一致）：

```text
标题：{{thing1.DATA}}
分类：{{thing2.DATA}}
时间：{{time3.DATA}}
来源：{{thing4.DATA}}
摘要：{{thing5.DATA}}
```

2. 记下生成的 **模板 ID**。
3. 获取接收者的 OpenID（关注公众号后，在公众号后台「用户管理」里可查）。
4. 若只想验证飞书通道，可跳过本步；不填微信 Secrets 时会自动跳过微信推送。

`thing` 字段最多 20 个字符，代码里会自动截断；完整摘要和卡组代码仍保留在飞书卡片和 PushPlus 里。

### 第 3 步：准备 PushPlus（可选，无需认证服务号）

1. 打开 `https://www.pushplus.plus`，微信扫码登录，在「个人中心」复制 **token**。
2. 关注公众号「pushplus 推送加」并激活消息；不配置渠道时默认发到微信服务号。
3. 想发给别人或群组，再配置 `PUSHPLUS_TO`（好友令牌）或 `PUSHPLUS_TOPIC`（群组编码），两者不要同时填。
4. 推送用 Markdown 模板，完整摘要和卡组代码都能放下，不受公众号 20 字字段限制。

### 第 4 步：把代码推到你自己的 GitHub 仓库
```bash
cd ai-news-pusher
git init
git add .
git commit -m "init"
# 换成你自己的仓库地址
git remote add origin git@github.com:你的账号/ai-news-pusher.git
git push -u origin main
```

### 第 5 步：在 GitHub 仓库里配置 Secrets
打开仓库 → **Settings → Secrets and variables → Actions → New repository secret**，添加：

| Secret 名 | 填什么 | 示例 |
|---|---|---|
| `FEISHU_WEBHOOK` | 第1步复制的 webhook | `https://open.feishu.cn/...` |
| `LLM_API_KEY` | 你的大模型 API key | `xxx` |
| `LLM_BASE_URL` | OpenAI 兼容接口地址（可选，默认 OpenAI） | 豆包填 `https://ark.cn-beijing.volces.com/api/v3` |
| `LLM_MODEL` | 模型名（可选） | 豆包填 `doubao-pro-32k`；DeepSeek 填 `deepseek-chat` |
| `WECHAT_APPID` | 认证服务号 AppID | `wx...` |
| `WECHAT_APPSECRET` | 认证服务号 AppSecret | `xxx` |
| `WECHAT_TEMPLATE_ID` | 第 2 步拿到的模板 ID | `xxx` |
| `WECHAT_OPENIDS` | 接收者 OpenID，多个用英文逗号分隔 | `oABC...,oDEF...` |
| `WECHAT_MAX_PUSH` | 微信每次最多推几条（可选，默认 3） | `3` |
| `PUSHPLUS_TOKEN` | 第 3 步复制的 PushPlus token | `xxx` |
| `PUSHPLUS_CHANNEL` | 发送渠道（可选，默认 `wechat`） | `wechat` / `app` / `webhook` / `mail` |
| `PUSHPLUS_TOPIC` | 群组编码（可选，不填发给自己） | `code` |
| `PUSHPLUS_TO` | 好友令牌（可选，与 `PUSHPLUS_TOPIC` 二选一） | `xxx` |

> 不填 `LLM_API_KEY` 也能跑——会跳过 LLM 筛选，直接把去重后的最新资讯推过来，方便你先验证推送通道。三条通道各自独立：不填微信 Secrets 就跳过公众号模板消息，不填 `PUSHPLUS_TOKEN` 就跳过 PushPlus。

## 本地调试（不依赖 Actions）

```bash
npm install

# 先只测飞书通道（不调 LLM）
export FEISHU_WEBHOOK="https://open.feishu.cn/open-apis/bot/v2/hook/xxxx"
node src/index.js

# 再带上 LLM 完整跑
export LLM_API_KEY="xxx"
export LLM_BASE_URL="https://ark.cn-beijing.volces.com/api/v3"
export LLM_MODEL="doubao-pro-32k"
node src/index.js
```

## 自定义

- **改资讯源**：编辑 `src/index.js` 顶部的 `FEEDS` 数组，加/删 RSS 地址即可。当前数据源分两类：炉石卡牌资讯（炉石官方中文、英文卡牌资讯、Reddit r/hearthstone、Hearthstone Top Decks）和网易大神热门卡牌/卡组代码（Google News 站内检索 `ds.163.com` + 炉石官方网易号 RSSHub 补充）。
- **改推送时间**：编辑 `.github/workflows/daily-ai-news.yml` 里的 `cron`（注意是 UTC 时间，北京时间 = UTC + 8）。当前配置 `0 11,21 * * *` = 北京时间每天 19:00 和次日 05:00；推送卡片里的时间按北京时间显示。
- **改筛选严格度**：调 `SCORE_THRESHOLD`（默认 6，越高筛得越狠）。
- **改关注方向**：编辑 `llmFilter()` 里的 `systemPrompt`，当前关注新卡公布、扩展包、平衡补丁、卡牌调整、环境报告、社区爆料，以及网易大神的热门卡牌、卡组推荐和 `AAE` 开头的卡组代码。

## 常见问题

- **飞书没收到消息**：先看 Actions 运行日志（仓库 → Actions → 点最近一次运行），一般是 webhook 配错或 LLM 返回格式不对。
- **Actions 定时没触发**：GitHub 的 schedule 在新仓库/刚 push 后可能延迟；可以先在 Actions 页面手动点 **Run workflow** 验证。
- **想推到自己私聊而不是群**：用同样的自定义机器人建在你和自己的对话里，webhook 一样用。
- **微信没收到消息**：确认账号是**认证服务号**、模板字段 ID 与代码一致（`thing1`~`thing5`、`time3`）、OpenID 属于该公众号、AppSecret 正确；再看 Actions 日志里的微信 `errcode` / `errmsg`。
- **微信报 47003 参数格式错误**：检查模板字段类型是否匹配——标题/分类/来源/摘要必须是 `thing` 类型，时间必须是 `time` 类型，且内容别超过 20 个字符。
- **微信报 40249 禁止发送营销内容**：模板文案被判定为营销类，改成服务通知类措辞，或只用飞书通道。
- **PushPlus 没收到消息**：先看 Actions 日志里的 `code`；`200` 只代表服务端受理，真正结果去 PushPlus 官网「消息记录」查。再确认 token 正确、已关注并激活公众号「pushplus 推送加」。
