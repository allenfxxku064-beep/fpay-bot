// F 娱乐场 · Telegram 表情游戏机器人（@fpay_wallet_game_bot）— Cloudflare Worker 版
// 由机器人调用 sendDice 发出 Telegram 官方动画表情，结果由 Telegram 决定，机器人按点数结算。点数玩法，无真钱。
// 需要：Secret「BOT_TOKEN」、D1 绑定「DB」。部署后打开 /setup 一次即可连上 Telegram。

const WEBAPP_URL_DEFAULT = "https://allenfxxku064-beep.github.io/fpay-bot/";
const START_POINTS = 120, DAILY_POINTS = 500, DEFAULT_BET = 10, MIN_BET = 1, MAX_BET = 5000;
const ANIM_WAIT = { dice: 3300, dart: 3000, basket: 4200, football: 4200, bowling: 3800, slot: 2300 };
const GAMES = {
  dice: ["🎲", "骰子"], dart: ["🎯", "飞镖"], basket: ["🏀", "篮球"],
  football: ["⚽", "足球"], bowling: ["🎳", "保龄球"], slot: ["🎰", "发财老虎机"],
};
const DICE_OPTS = { "大": "big", "小": "small", "单": "odd", "双": "even", big: "big", small: "small", odd: "odd", even: "even" };
const SLOT_SYM = ["BAR", "🍇", "🍋", "7️⃣"];

const RULES =
  "<b>📍 点哪里玩</b>\n" +
  "• 打 /games → 出现按钮，<b>点一下就开局</b>（每把 10 点）\n" +
  "• 在输入框打 <b>/</b> → 跳出全部指令，点一下就送出\n" +
  "• 左下角「<b>F 娱乐场</b>」按钮 → 打开小程序，玩牌桌、轮盘等 26 款游戏\n" +
  "• 开奖回复下方有「🔁 再来一把」「✖2 加倍」可直接点\n\n" +
  "<b>🎮 游戏指令</b>（最后的数字 = 下注点数，可改；不写默认 10）\n" +
  "🎲 <code>/dice 大 10</code> — 押 大/小/单/双，中 ×1.95\n" +
  "🎲 <code>/dice 6 10</code> — 押点数 1–6，中 ×5.8\n" +
  "🎯 <code>/dart 10</code> — 正中红心 ×4，靠近 ×1.7\n" +
  "🏀 <code>/basket 10</code> — 投进 ×2.35\n" +
  "⚽ <code>/football 10</code> — 进球 ×1.55\n" +
  "🎳 <code>/bowling 10</code> — 全中 ×4，剩一瓶 ×1.7\n" +
  "🎰 <code>/slot 10</code> — 777 ×20，三连 ×9，两个 7 ×1.5\n\n" +
  "<b>🧾 其他指令</b>\n" +
  "/daily 每天领 500 点 · /points 查点数 · /top 排行榜 · /help 本说明\n\n" +
  "倍数含本金。结果由 Telegram 官方动画决定；自己发的 🎲 不算数。";

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // Asia/Taipei

async function secretFor(token) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("fpay-webhook:" + token));
  return [...new Uint8Array(h)].slice(0, 20).map(b => b.toString(16).padStart(2, "0")).join("");
}

function judge(game, opt, v) {
  if (game === "dice") {
    if (/^[1-6]$/.test(opt)) return v === +opt ? [5.8, `开 ${v} 点，押中！`] : [0, `开 ${v} 点，没押中 ${opt} 点`];
    const hit = { big: v >= 4, small: v <= 3, odd: v % 2 === 1, even: v % 2 === 0 }[opt];
    const tag = (v >= 4 ? "大" : "小") + (v % 2 ? "单" : "双");
    return hit ? [1.95, `开 ${v} 点（${tag}），赢了！`] : [0, `开 ${v} 点（${tag}），这把没中`];
  }
  if (game === "dart") return v === 6 ? [4, "🎯 正中红心！"] : v === 5 ? [1.7, "离红心只差一点，小赚"] : [0, v === 1 ? "脱靶了" : "没中红心"];
  if (game === "basket") return v >= 4 ? [2.35, "🏀 空心入网！"] : [0, "打铁了"];
  if (game === "football") return v >= 3 ? [1.55, "⚽ 球进了！"] : [0, "被扑出去了"];
  if (game === "bowling") return v === 6 ? [4, "🎳 全中 Strike！"] : v === 5 ? [1.7, "只剩一瓶，小赚"] : [0, v === 1 ? "洗沟了" : "没打全中"];
  if (game === "slot") {
    const r = [(v - 1) % 4, Math.floor((v - 1) / 4) % 4, Math.floor((v - 1) / 16) % 4];
    const face = r.map(i => SLOT_SYM[i]).join(" ");
    if (v === 64) return [20, `${face}\n💰 发发发！横财到手！`];
    if (r[0] === r[1] && r[1] === r[2]) return [9, `${face}\n🧧 三连发财！`];
    if (r.filter(x => x === 3).length === 2) return [1.5, `${face}\n双 7 小赚一笔`];
    return [0, `${face}\n差一点就发财，下一把必发！`];
  }
  return [0, ""];
}
const optLabel = o => ({ big: "大", small: "小", odd: "单", even: "双" })[o] || `${o} 点`;

function againKb(game, opt, bet) {
  return { inline_keyboard: [[
    { text: "🔁 再来一把", callback_data: `p|${game}|${opt}|${bet}` },
    { text: "✖2 加倍", callback_data: `p|${game}|${opt}|${Math.min(MAX_BET, bet * 2)}` },
  ]] };
}
function menuKb(isPrivate, webapp) {
  const rows = [
    [{ text: "🎲 大", callback_data: "p|dice|big|10" }, { text: "🎲 小", callback_data: "p|dice|small|10" }, { text: "🎰 发财", callback_data: "p|slot|-|10" }],
    [{ text: "🎯", callback_data: "p|dart|-|10" }, { text: "🏀", callback_data: "p|basket|-|10" }, { text: "⚽", callback_data: "p|football|-|10" }, { text: "🎳", callback_data: "p|bowling|-|10" }],
    [{ text: "🎁 每日领 500 点", callback_data: "daily" }],
  ];
  if (isPrivate) rows.push([{ text: "🎃 打开 F 娱乐场", web_app: { url: webapp } }]);
  return { inline_keyboard: rows };
}

function findToken(env) {
  if (env.BOT_TOKEN && String(env.BOT_TOKEN).trim()) return String(env.BOT_TOKEN).trim();
  for (const v of Object.values(env)) if (typeof v === "string" && /^\d{6,12}:[A-Za-z0-9_-]{30,}$/.test(v.trim())) return v.trim();
  return "";
}

class Bot {
  constructor(env) { this.env = env; this.db = env.DB; this.token = findToken(env); this.webapp = env.WEBAPP_URL || WEBAPP_URL_DEFAULT; }
  async api(method, body) {
    const r = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return r.json();
  }
  send(chat_id, text, extra = {}) { return this.api("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra }); }

  async user(u) {
    const name = [u.first_name, u.last_name].filter(Boolean).join(" ") || String(u.id);
    let row = await this.db.prepare("SELECT points,last_daily,busy_until FROM users WHERE uid=?").bind(u.id).first();
    if (!row) {
      await this.db.prepare("INSERT INTO users(uid,name,points) VALUES(?,?,?)").bind(u.id, name, START_POINTS).run();
      row = { points: START_POINTS, last_daily: null, busy_until: 0 };
    } else {
      await this.db.prepare("UPDATE users SET name=? WHERE uid=?").bind(name, u.id).run();
    }
    return { ...row, name };
  }
  async add(uid, delta) {
    const r = await this.db.prepare("UPDATE users SET points=points+? WHERE uid=? RETURNING points").bind(delta, uid).first();
    return r ? r.points : 0;
  }

  async play(chat_id, u, game, opt, bet, replyTo) {
    const info = await this.user(u);
    const rp = replyTo ? { reply_to_message_id: replyTo, allow_sending_without_reply: true } : {};
    const reply = (t, ex = {}) => this.send(chat_id, t, { ...rp, ...ex });
    const now = Date.now();
    if ((info.busy_until || 0) > now) return reply("上一把还在开奖，稍等一下～");
    if (!(bet >= MIN_BET && bet <= MAX_BET)) return reply(`下注范围 ${MIN_BET}–${MAX_BET} 点`);
    if (info.points < bet) return reply(`点数不足：你有 ${info.points} 点，这把要 ${bet} 点。/daily 可领每日点数`);
    // 上锁并扣注（原子：余额足够、没有进行中的局才扣）
    const lock = await this.db.prepare("UPDATE users SET points=points-?, busy_until=? WHERE uid=? AND points>=? AND busy_until<=? RETURNING points")
      .bind(bet, now + 15000, u.id, bet, now).first();
    if (!lock) return reply("上一把还在开奖，稍等一下～");
    try {
      const [emoji, title] = GAMES[game];
      const m = await this.api("sendDice", { chat_id, emoji, ...rp });
      if (!m.ok) { await this.add(u.id, bet); return; }
      const v = m.result.dice.value;
      const [mult, text] = judge(game, opt, v);
      const payout = Math.round(bet * mult);
      await sleep(ANIM_WAIT[game]); // 等动画播完再公布
      const bal = await this.add(u.id, payout);
      await this.db.prepare("INSERT INTO plays(uid,game,opt,bet,value,payout,ts) VALUES(?,?,?,?,?,?,?)")
        .bind(u.id, game, opt, bet, v, payout, new Date().toISOString()).run();
      const net = payout - bet;
      const line = net > 0 ? `赢 <b>+${net}</b> 点 🎉` : net === 0 ? "保本" : `输 ${-net} 点`;
      await this.send(chat_id,
        `<b>${title}</b> · ${esc(info.name)} 下注 ${bet}${game === "dice" ? "（" + optLabel(opt) + "）" : ""}\n${text}\n${line} · 余额 <b>${bal}</b> 点`,
        { reply_to_message_id: m.result.message_id, allow_sending_without_reply: true, reply_markup: againKb(game, opt, bet) });
    } finally {
      await this.db.prepare("UPDATE users SET busy_until=0 WHERE uid=?").bind(u.id).run();
    }
  }

  async daily(chat_id, u) {
    const info = await this.user(u);
    let text;
    if (info.last_daily === today()) text = "今天已经领过了，明天再来 🎁";
    else {
      await this.db.prepare("UPDATE users SET last_daily=? WHERE uid=?").bind(today(), u.id).run();
      text = `🎁 领到 ${DAILY_POINTS} 点！余额 <b>${await this.add(u.id, DAILY_POINTS)}</b> 点`;
    }
    return this.send(chat_id, `${esc(u.first_name)}：${text}`);
  }

  async onMessage(msg) {
    const chat = msg.chat, u = msg.from;
    if (!u || u.is_bot) return;
    const isPrivate = chat.type === "private";
    if (msg.dice && !msg.via_bot) return this.send(chat.id, "自己发的表情不算数哦，用 /dice /slot 等指令让机器人掷才结算 🎲", { reply_to_message_id: msg.message_id });
    const text = (msg.text || "").trim();
    if (!text.startsWith("/")) return;
    const parts = text.split(/\s+/);
    const cmd = parts[0].slice(1).split("@")[0].toLowerCase();
    const args = parts.slice(1);
    const parseBet = s => s === undefined ? DEFAULT_BET : (/^\d+$/.test(s) ? parseInt(s, 10) : null);

    if (cmd === "start") {
      if (args[0]) { // 从小程序跳回来：/start dart_10、/start dice_big_10
        const p = args[0].split("_");
        if (GAMES[p[0]]) {
          const game = p[0];
          let opt = game === "dice" && p.length > 2 ? p[1] : "-";
          if (game === "dice") opt = DICE_OPTS[opt] || (/^[1-6]$/.test(opt) ? opt : "big");
          const bet = (p.length > 1 && /^\d+$/.test(p[p.length - 1])) ? parseInt(p[p.length - 1], 10) : DEFAULT_BET;
          return this.play(chat.id, u, game, opt, bet, null);
        }
      }
      const info = await this.user(u);
      const welcome =
        `🎃 欢迎来到 <b>F 娱乐场</b>，${esc(u.first_name)}！\n` +
        `你现在有 <b>${info.points}</b> 点（新玩家送 ${START_POINTS} 点，全部点数玩法，无真钱）。\n\n` +
        "<b>🎮 三步开玩</b>\n" +
        "1️⃣ 打 /daily 每天领 500 点\n" +
        "2️⃣ 点下面的按钮，或打指令开局，例如 <code>/dice 大 10</code>\n" +
        "3️⃣ 由 <b>Telegram 官方</b>掷出表情，动画停下后自动结算\n\n" +
        "想玩牌桌、轮盘、捕鱼、幸运飞机等 26 款游戏，点「🎃 打开 F 娱乐场」。\n" +
        "──────────\n";
      return this.send(chat.id, welcome + RULES, { reply_markup: menuKb(isPrivate, this.webapp) });
    }
    if (cmd === "help") return this.send(chat.id, RULES);
    if (cmd === "games") return this.send(chat.id, "选一个玩（每把 10 点，指令可自定金额）：", { reply_markup: menuKb(isPrivate, this.webapp) });
    if (cmd === "points") { const i = await this.user(u); return this.send(chat.id, `${esc(u.first_name)}，你有 <b>${i.points}</b> 点`); }
    if (cmd === "daily") return this.daily(chat.id, u);
    if (cmd === "top") {
      const { results } = await this.db.prepare("SELECT name,points FROM users ORDER BY points DESC LIMIT 10").all();
      const medal = ["🥇", "🥈", "🥉", "4.", "5.", "6.", "7.", "8.", "9.", "10."];
      const t = results.map((r, i) => `${medal[i]} ${esc(r.name)} — ${r.points} 点`).join("\n") || "还没有人上榜";
      return this.send(chat.id, "<b>发财排行榜</b>\n" + t);
    }
    if (GAMES[cmd]) {
      let opt = "-", bet;
      if (cmd === "dice") {
        const first = args[0] ?? "大";
        if (DICE_OPTS[first]) opt = DICE_OPTS[first];
        else if (/^[1-6]$/.test(first)) opt = first;
        else return this.send(chat.id, "用法：/dice 大 100（大/小/单/双 或 1–6）");
        bet = parseBet(args[1]);
      } else bet = parseBet(args[0]);
      if (bet === null) return this.send(chat.id, "金额要写整数，例如 /slot 50");
      return this.play(chat.id, u, cmd, opt, bet, msg.message_id);
    }
  }

  async onCallback(q) {
    await this.api("answerCallbackQuery", { callback_query_id: q.id });
    const chat_id = q.message?.chat?.id; if (!chat_id) return;
    if (q.data === "daily") return this.daily(chat_id, q.from);
    const [k, game, opt, bet] = (q.data || "").split("|");
    if (k === "p" && GAMES[game]) return this.play(chat_id, q.from, game, opt, parseInt(bet, 10), null);
  }
}

async function ensureTables(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS users(uid INTEGER PRIMARY KEY, name TEXT, points INTEGER NOT NULL, last_daily TEXT, busy_until INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS plays(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, game TEXT, opt TEXT, bet INTEGER, value INTEGER, payout INTEGER, ts TEXT)"),
  ]);
}

const page = (title, body) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
  `<body style="font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;line-height:1.7;background:#120A1C;color:#F6EBDD">` +
  `<h2 style="color:#FF8A1F">${title}</h2>${body}</body>`, { headers: { "content-type": "text/html; charset=utf-8" } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    env = { ...env, BOT_TOKEN: findToken(env) };
    if (!env.BOT_TOKEN) return page("还差一步：填入 BOT_TOKEN",
      "<p>到 Cloudflare 后台 → Workers → <b>fpay-game-bot</b> → Settings → Variables and Secrets → Add，类型选 <b>Secret</b>，名称填 <code>BOT_TOKEN</code>，值贴上 BotFather 给的 token，按 Deploy。</p><p>然后重新打开本页的 <code>/setup</code>。</p>");

    if (request.method === "GET" && url.pathname === "/setup") {
      await ensureTables(env.DB);
      const bot = new Bot(env);
      const secret = await secretFor(env.BOT_TOKEN);
      const me = await bot.api("getMe", {});
      const wh = await bot.api("setWebhook", { url: `${url.origin}/tg`, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
      await bot.api("setMyCommands", { commands: [
        { command: "games", description: "游戏菜单" }, { command: "dice", description: "🎲 骰子 例：/dice 大 100" },
        { command: "slot", description: "🎰 发财老虎机" }, { command: "dart", description: "🎯 飞镖" },
        { command: "basket", description: "🏀 篮球" }, { command: "football", description: "⚽ 足球" },
        { command: "bowling", description: "🎳 保龄球" }, { command: "daily", description: "每日领 500 点" },
        { command: "points", description: "查点数" }, { command: "top", description: "排行榜" }, { command: "help", description: "玩法说明" },
      ] });
      const ok = me.ok && wh.ok;
      return page(ok ? "✅ 机器人已上线" : "⚠️ 设定没成功",
        ok ? `<p>@${esc(me.result.username)} 已经连上，现在可以到 Telegram 打 <code>/start</code> 或 <code>/dice 大 10</code> 测试。</p><p>这个页面可以关掉了。</p>`
           : `<p>Telegram 回复：<code>${esc(JSON.stringify(me.ok ? wh : me))}</code></p><p>通常是 token 贴错，请检查 BOT_TOKEN。</p>`);
    }

    if (request.method === "POST" && url.pathname === "/tg") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await secretFor(env.BOT_TOKEN)) return new Response("forbidden", { status: 403 });
      const update = await request.json();
      const bot = new Bot(env);
      ctx.waitUntil((async () => {
        try {
          if (update.message) await bot.onMessage(update.message);
          else if (update.callback_query) await bot.onCallback(update.callback_query);
        } catch (e) { console.log("error", e && e.stack || e); }
      })());
      return new Response("ok");
    }
    return page("F 娱乐场机器人", "<p>机器人运行中。设定或重新连接请打开 <code>/setup</code>。</p>");
  },
};
