import Parser from 'rss-parser';

// ============================================================
// 配置区：想加/删源直接改这里
// name: 展示名；url: RSS 地址；limit: 每个源取最新几条
// ============================================================
const FEEDS = [
  // 一、炉石卡牌资讯
  { name: '炉石官方中文', url: 'https://news.google.com/rss/search?q=site%3Ahs.blizzard.cn%20%E7%82%89%E7%9F%B3%E4%BC%A0%E8%AF%B4&hl=zh-CN&gl=CN&ceid=CN%3Azh-Hans', limit: 10 },
  { name: '炉石卡牌资讯', url: 'https://news.google.com/rss/search?q=Hearthstone%20card%20reveal%20OR%20expansion%20OR%20patch%20when%3A7d&hl=en-US&gl=US&ceid=US%3Aen', limit: 10 },
  { name: 'Reddit 炉石', url: 'https://www.reddit.com/r/hearthstone/.rss?sort=new&limit=10', limit: 10 },
  { name: 'Hearthstone Top Decks', url: 'https://www.hearthstonetopdecks.com/feed/', limit: 10 },
  // 二、网易大神：热门卡牌 / 卡组代码
  { name: '网易大神·卡组代码', url: 'https://news.google.com/rss/search?q=site%3Ads.163.com%20%E7%82%89%E7%9F%B3%E4%BC%A0%E8%AF%B4%20%E5%8D%A1%E7%BB%84%E4%BB%A3%E7%A0%81&hl=zh-CN&gl=CN&ceid=CN%3Azh-Hans', limit: 10 },
  { name: '网易大神·热门卡牌', url: 'https://news.google.com/rss/search?q=site%3Ads.163.com%20%E7%82%89%E7%9F%B3%E4%BC%A0%E8%AF%B4%20%E7%83%AD%E9%97%A8%E5%8D%A1%E7%89%8C%20OR%20%E5%8D%A1%E7%BB%84%E6%8E%A8%E8%8D%90&hl=zh-CN&gl=CN&ceid=CN%3Azh-Hans', limit: 10 },
  // 补充：炉石传说官方网易号（大神创作者内容常同步到这里）
  { name: '炉石官方网易号', url: 'https://rsshub.app/163/dy/W4228770328062869989', limit: 10 },
];

// 筛选阈值：LLM 打分 >= 这个值才推送
const SCORE_THRESHOLD = 6;
// 最多推送几条（防止飞书卡片太长）
const MAX_PUSH = 8;

// ============================================================
// 1. 拉取所有 RSS
// ============================================================
const parser = new Parser({
  timeout: 15000,
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HearthstoneNewsPusher/1.0)' },
});

async function fetchAllFeeds() {
  const items = [];
  for (const feed of FEEDS) {
    try {
      const f = await parser.parseURL(feed.url);
      (f.items || []).slice(0, feed.limit).forEach((it) => {
        items.push({
          title: (it.title || '').trim(),
          link: (it.link || '').trim(),
          source: feed.name,
        });
      });
      console.log(`[ok] ${feed.name}: ${f.items?.length || 0} 条`);
    } catch (e) {
      console.error(`[fail] ${feed.name}: ${e.message}`);
    }
  }
  return items;
}

// ============================================================
// 2. 去重（按 URL，其次按标题）
// ============================================================
function dedup(items) {
  const seen = new Set();
  return items.filter((it) => {
    const k = (it.link || it.title).trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ============================================================
// 3. 调 LLM 筛选 + 摘要（OpenAI 兼容协议）
// ============================================================
async function llmFilter(items) {
  console.log(`[info] 待筛选 ${items.length} 条`);
  const apiKey = process.env.LLM_API_KEY;
  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.LLM_MODEL || 'gpt-4o-mini';

  if (!apiKey) {
    console.error('[warn] 未配置 LLM_API_KEY，跳过 LLM 筛选，直接推送全部去重后资讯');
    return items.slice(0, MAX_PUSH).map((it) => ({
      title: it.title, link: it.link, source: it.source,
      summary: '', category: '未分类', score: 8,
    }));
  }

  const payload = items.map((it, i) => `${i + 1}. [${it.source}] ${it.title} | ${it.link}`).join('\n');

  const systemPrompt = `你是一名炉石传说卡牌资讯编辑，关注两类内容：
A. 炉石卡牌资讯：新卡公布、扩展包预告、平衡补丁、卡牌调整、环境报告、社区爆料；
B. 网易大神热门内容：当前热门卡牌、天梯卡组推荐，以及帖子里 AAE 开头的卡组代码。
你的任务：从给定资讯列表中筛出以上两类，打分(0-10)，并给一句话中文摘要。
只输出 JSON 数组，不要任何额外解释。每项字段：
{
  "title": "原标题",
  "link": "原链接",
  "source": "原来源",
  "score": 数字,
  "category": "新卡公布|扩展包|平衡补丁|卡牌调整|环境报告|活动奖励|社区爆料|热门卡牌|卡组代码",
  "summary": "一句话中文摘要，不超过50字；若原文含 AAE 开头的卡组代码，必须把完整代码附在摘要末尾，可放宽到 150 字"
}
只保留 score >= ${SCORE_THRESHOLD} 的，最多 ${MAX_PUSH} 条，按 score 从高到低排；两类内容尽量各占一部分，不要全是海外英文资讯。忽略与炉石卡牌无关的内容。`;

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: payload },
      ],
    }),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`LLM 请求失败 ${resp.status}: ${text.slice(0, 300)}`);
  }

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || '[]';

  // 容错：从返回文本里抠出 JSON 数组
  const match = content.match(/\[[\s\S]*\]/);
  if (!match) throw new Error('LLM 返回无法解析为 JSON: ' + content.slice(0, 200));

  const list = JSON.parse(match[0]);
  return list.slice(0, MAX_PUSH);
}

// ============================================================
// 4. 时间 / 字段工具（推送时间统一按北京时间显示）
// ============================================================
function beijingTime() {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function clip(str, max) {
  return String(str || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

// ============================================================
// 5. 推送到飞书群机器人
// ============================================================
async function pushToFeishu(newsList) {
  const webhook = process.env.FEISHU_WEBHOOK;
  if (!webhook) throw new Error('未配置 FEISHU_WEBHOOK');

  const today = beijingTime();
  if (!newsList.length) {
    newsList = [{ title: '今天没有筛到值得看的炉石卡牌 / 网易大神卡组资讯', link: '', source: '', summary: '', category: '', score: 0 }];
  }

  const elements = newsList.flatMap((n, i) => {
    const header = `${i + 1}. 【${n.category || '资讯'}｜${n.source || ''}】${n.title}`;
    const body = n.summary ? `   ${n.summary}` : '';
    const linkLine = n.link ? `   [打开原文](${n.link})` : '';
    return [
      { tag: 'div', text: { tag: 'lark_md', content: [header, body, linkLine].filter(Boolean).join('\n') } },
      { tag: 'hr' },
    ];
  });

  // 去掉最后一条 hr
  if (elements.length && elements[elements.length - 1].tag === 'hr') elements.pop();

  const card = {
    msg_type: 'interactive',
    card: {
      header: {
        title: { tag: 'plain_text', content: `🤖 炉石卡牌 & 网易大神卡组 · ${today}` },
        template: 'blue',
      },
      elements,
    },
  };

  const resp = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(card),
  });

  const result = await resp.json();
  if (result.code !== 0 && result.StatusCode !== 0) {
    throw new Error(`飞书推送失败: ${JSON.stringify(result)}`);
  }
  console.log('[ok] 飞书推送成功，共', newsList.length, '条');
}

// ============================================================
// 6. 推送到微信公众号模板消息（仅认证服务号支持）
// ============================================================
async function getWechatAccessToken(appid, secret) {
  const url = 'https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential' +
    `&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`;
  const resp = await fetch(url);
  const data = await resp.json();
  if (data.errcode) {
    throw new Error(`获取微信 access_token 失败: ${data.errcode} ${data.errmsg}`);
  }
  return data.access_token;
}

async function pushToWeChat(newsList) {
  const appid = process.env.WECHAT_APPID;
  const secret = process.env.WECHAT_APPSECRET;
  const templateId = process.env.WECHAT_TEMPLATE_ID;
  const openids = (process.env.WECHAT_OPENIDS || '').split(/[,，\s]+/).filter(Boolean);

  if (!appid || !secret || !templateId || !openids.length) {
    console.warn('[warn] 微信配置不完整（WECHAT_APPID / WECHAT_APPSECRET / WECHAT_TEMPLATE_ID / WECHAT_OPENIDS），跳过微信推送');
    return;
  }

  // 模板字段较短，微信每条最多推 3 条摘要；完整内容看飞书卡片或原文
  const max = Math.max(1, Number(process.env.WECHAT_MAX_PUSH || 3));
  const items = newsList.length
    ? newsList.slice(0, max)
    : [{ title: '今天没有筛到值得看的炉石卡牌 / 网易大神卡组资讯', link: '', source: '', summary: '', category: '' }];

  const token = await getWechatAccessToken(appid, secret);
  const now = beijingTime();
  let sent = 0;

  for (const openid of openids) {
    for (let i = 0; i < items.length; i += 1) {
      const n = items[i];
      const body = {
        touser: openid,
        template_id: templateId,
        client_msg_id: `hs-${now.replace(/[-: ]/g, '')}-${i}`,
        data: {
          thing1: { value: clip(n.title, 20) },
          thing2: { value: clip(n.category || '资讯', 20) },
          time3: { value: now },
          thing4: { value: clip(n.source || '未知来源', 20) },
          thing5: { value: clip(n.summary || n.title || '暂无摘要', 20) },
        },
      };
      if (n.link) body.url = n.link;

      const resp = await fetch(`https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await resp.json();
      if (result.errcode && result.errcode !== 0) {
        throw new Error(`微信模板消息推送失败: ${result.errcode} ${result.errmsg}`);
      }
      sent += 1;
    }
  }
  console.log(`[ok] 微信模板消息推送成功，共 ${sent} 条`);
}

// ============================================================
// 7. 推送到 PushPlus（Markdown 全文，默认走微信服务号渠道）
// ============================================================
async function pushToPushPlus(newsList) {
  const token = process.env.PUSHPLUS_TOKEN;
  if (!token) {
    console.warn('[warn] 未配置 PUSHPLUS_TOKEN，跳过 PushPlus 推送');
    return;
  }

  const channel = process.env.PUSHPLUS_CHANNEL || 'wechat';
  const topic = process.env.PUSHPLUS_TOPIC || '';
  const to = process.env.PUSHPLUS_TO || '';
  const now = beijingTime();

  const list = newsList.length ? newsList : [{
    title: '今天没有筛到值得看的炉石卡牌 / 网易大神卡组资讯',
    link: '', source: '', summary: '', category: '',
  }];

  const content = [
    `### 炉石卡牌 & 网易大神卡组 · ${now}`,
    '',
    ...list.flatMap((n, i) => [
      `**${i + 1}. ${n.title}**`,
      `- 分类：${n.category || '资讯'} ｜ 来源：${n.source || '未知来源'}`,
      `- 摘要：${n.summary || '暂无摘要'}`,
      n.link ? `- [打开原文](${n.link})` : '',
      '',
    ]),
  ].join('\n').trim();

  const body = {
    token,
    title: `炉石卡牌 & 网易大神卡组 · ${now}`,
    content,
    template: 'markdown',
    channel,
  };
  // topic（群组）与 to（好友）不可同时传，群组优先
  if (topic && to) console.warn('[warn] PUSHPLUS_TOPIC 与 PUSHPLUS_TO 同时配置，按群组发送');
  if (topic) body.topic = topic;
  else if (to) body.to = to;

  const resp = await fetch('https://www.pushplus.plus/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await resp.json();
  if (result.code !== 200) {
    throw new Error(`PushPlus 推送失败: ${result.code} ${result.msg}`);
  }
  console.log(`[ok] PushPlus 推送已受理，流水号 ${result.data || '-'}`);
}

// ============================================================
// main
// ============================================================
async function main() {
  console.log('=== 开始执行炉石卡牌 + 网易大神卡组资讯推送 ===');
  const raw = await fetchAllFeeds();
  console.log(`[info] 共拉取 ${raw.length} 条`);

  const clean = dedup(raw);
  console.log(`[info] 去重后 ${clean.length} 条`);

  const picked = await llmFilter(clean);
  console.log(`[info] LLM 筛出 ${picked.length} 条`);

  const errors = [];
  try {
    await pushToFeishu(picked);
  } catch (e) {
    errors.push(`飞书: ${e.message}`);
  }
  try {
    await pushToWeChat(picked);
  } catch (e) {
    errors.push(`微信: ${e.message}`);
  }
  try {
    await pushToPushPlus(picked);
  } catch (e) {
    errors.push(`PushPlus: ${e.message}`);
  }
  if (errors.length) throw new Error(errors.join('; '));
  console.log('=== 完成 ===');
}

main().catch((e) => {
  console.error('[fatal]', e);
  process.exit(1);
});
