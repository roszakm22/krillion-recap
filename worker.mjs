import { DurableObject } from "cloudflare:workers";

const POINTS = new Map(Object.entries({
  "⬛": 0, "🫧": 10, "🤡": 15, "🐟": 30, "🦑": 60, "🏮": 85, "🌟": 100,
}));
const STYLES = new Map([
  [10, ["Plankton · 10", "#a9c3d4"]],
  [15, ["Too Clever · 15", "#f28bc5"]],
  [30, ["Schooler · 30", "#3ce1cd"]],
  [60, ["Rare · 60", "#ff847b"]],
  [85, ["Deep Cut · 85", "#b9a2fb"]],
  [100, ["One in a Krillion · 100", "#ffc375"]],
  [null, ["Breakdown unavailable", "#8297a4"]],
]);
const CENTRAL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
});
const DATE_LABEL = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
});
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_ACCENTS = ["#ffce67", "#3ce1cd", "#93dbfc", "#b9a2fb", "#ffc375", "#f28bc5", "#ff847b"];
const IMAGE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const HISTORY_START = "2026-12-11";
const SCREENSHOT_INTERVAL_MS = 10_500;

function mondayOf(day) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

function dateLabel(day) {
  return DATE_LABEL.format(new Date(day));
}

const ENTITIES = new Map(Object.entries({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}));
const HTML_ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ENTITIES.get(character));
}

function decodeEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|nbsp|amp|lt|gt|quot|apos);/gi, (original, entity) => {
    const code = entity.toLowerCase();
    if (!code.startsWith("#")) return HTML_ENTITIES[code];
    const point = code.startsWith("#x") ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : original;
  });
}

export function parseScore(body) {
  let content = body?.content ?? "";
  if (typeof content !== "string") return null;
  if (body.contentType === "html") {
    content = content
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(blockquote|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<img\b[^>]*>/gi, tag => {
        const alt = tag.match(/\s+alt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const symbol = decodeEntities(alt?.[1] ?? alt?.[2] ?? "").trim().replace(/[\ufe0e\ufe0f]/g, "");
        return POINTS.has(symbol) ? symbol : "";
      })
      .replace(/<\/?(?:br|p|div|li)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, "");
    content = decodeEntities(content);
  }
  content = content.replace(/\r\n?/g, "\n").replace(/\xa0/g, " ");
  const match = /^[ \t\n]*Krillion[ \t]+#(\d+)[^\n]*\n[ \t\n]*(\d+)[ \t]*(?:\n|$)/i.exec(content);
  if (!match) return null;
  const [puzzle, score] = match.slice(1).map(Number);
  if (!Number.isSafeInteger(puzzle) || !Number.isSafeInteger(score)) return null;
  const row = content.slice(match[0].length).split("\n").find(line => line.trim()) ?? "";
  const symbols = [...row.replace(/[\s\ufe0e\ufe0f]/g, "")];
  const parts = symbols.map(symbol => POINTS.get(symbol));
  const breakdown = parts.length === 7 && parts.reduce((sum, points) => sum + points, 0) === score
    ? parts : null;
  return { puzzle, score, breakdown };
}

export function collectScores(messages, day) {
  const puzzles = new Map();
  for (const message of messages) {
    if (!message || message.deletedDateTime || (message.messageType && message.messageType !== "message")) continue;
    const sender = message.from?.user;
    const created = Date.parse(message.createdDateTime);
    if (!sender?.id || typeof sender.displayName !== "string" || !sender.displayName ||
        !Number.isFinite(created) || CENTRAL.format(created) !== day) continue;
    const score = parseScore(message.body);
    if (!score) continue;
    const players = puzzles.get(score.puzzle) ?? new Map();
    const previous = players.get(sender.id);
    const messageId = String(message.id ?? "");
    if (!previous || created > previous.created || (created === previous.created && messageId > previous.messageId)) {
      players.set(sender.id, { ...score, playerId: sender.id, name: sender.displayName, created, messageId });
    }
    puzzles.set(score.puzzle, players);
  }
  return [...puzzles].sort(([a], [b]) => b - a).map(([puzzle, players]) => ({
    puzzle,
    players: [...players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
  }));
}

function nameKey(name) {
  return name.normalize("NFKC").trim().toLowerCase()
    .replace(/\s*,\s*/g, ",").replace(/\s+/g, " ");
}

export function missingPlayers(roster, players) {
  const seen = new Set(players.map(player => nameKey(player.name)));
  return roster.filter(name => {
    const key = nameKey(name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function scoreTiers(score, breakdown) {
  const totals = new Map();
  if (breakdown) {
    for (const points of breakdown) {
      if (points) totals.set(points, (totals.get(points) ?? 0) + points);
    }
  } else if (score) {
    totals.set(null, score);
  }
  return totals;
}

function scoreBar(totals, maxScore, used) {
  const segments = [...STYLES].filter(([tier]) => totals.get(tier) > 0).map(([tier, [, color]]) => {
    used.add(tier);
    return `<span style="width:${100 * totals.get(tier) / maxScore}%;background:${color}"></span>`;
  }).join("");
  return `<span class="track">${segments}</span>`;
}

function tierLegend(used) {
  const items = [...STYLES].filter(([tier]) => tier !== null || used.has(tier)).map(([, [label, color]]) =>
    `<span><i style="background:${color}"></i>${label}</span>`).join("");
  return items ? `<footer>${items}</footer>` : "";
}

function weekdayBadge(day) {
  const weekday = new Date(day).getUTCDay();
  return `<div class="weekday" style="--weekday-accent:${WEEKDAY_ACCENTS[weekday]}">
    ${WEEKDAYS[weekday]} · Day ${weekday || 7} of 7</div>`;
}

export function renderHtml(puzzles, day, roster = []) {
  const used = new Set();
  const panels = puzzles.map(({ puzzle, players }) => {
    const maxScore = Math.max(1, players[0].score);
    const average = players.reduce((sum, player) => sum + player.score, 0) / players.length;
    let rank = 1;
    const rows = players.map(({ name, score, breakdown }, index) => {
      if (index > 0 && score !== players[index - 1].score) rank = index + 1;
      return `<li class="rank-${rank}">
        <strong>${String(rank).padStart(2, "0")}</strong><span class="name">${escapeHtml(name)}</span>
        ${scoreBar(scoreTiers(score, breakdown), maxScore, used)}<strong class="score">${score.toLocaleString("en-US")}</strong>
      </li>`;
    }).join("");
    const count = players.length === 1 ? "1 player" : `${players.length} players`;
    return `<section><header><strong>PUZZLE #${puzzle}</strong><span>${count} · ${average.toLocaleString("en-US", { maximumFractionDigits: 1 })} avg</span></header><ol>${rows}</ol></section>`;
  }).join("");
  const latestPuzzle = puzzles[0];
  const missing = latestPuzzle ? missingPlayers(roster, latestPuzzle.players) : [];
  const bums = roster.length && latestPuzzle ? `<section class="bums"><header><strong>BUMS</strong>
    <span>PUZZLE #${latestPuzzle.puzzle} · ${missing.length} missing</span></header>
    <p>${missing.length ? missing.map(escapeHtml).join(" · ") : "Everyone posted."}</p></section>` : "";
  return chartHtml("DAILY LEADERBOARD", day, dateLabel(day), panels + tierLegend(used) + bums, weekdayBadge(day));
}

export function renderStandings(title, standings, start, day, weekly = false) {
  const used = new Set();
  const maxScore = Math.max(1, standings[0].total);
  let rank = 1;
  const rows = standings.map(({ name, total, played, average, tiers }, index) => {
    if (index > 0 && total !== standings[index - 1].total) rank = index + 1;
    return `<li class="rank-${rank}">
      <strong>${String(rank).padStart(2, "0")}</strong>
      <span class="name">${escapeHtml(name)}</span>
      ${scoreBar(new Map(tiers), maxScore, used)}
      <strong class="score">${total.toLocaleString("en-US")}</strong>
      <span class="score">${played}</span><span class="score">${average.toFixed(1)}</span>
    </li>`;
  }).join("");
  const range = start === day ? dateLabel(day) : `${dateLabel(start)} – ${dateLabel(day)}`;
  return chartHtml(title, day, range, `<section class="standings">
    <div class="standings-labels"><span></span><span>PLAYER</span><span></span>
    <span>TOTAL</span><span>PLAYED</span><span>AVG</span></div><ol>${rows}</ol></section>${tierLegend(used)}`,
  weekly ? weekdayBadge(day) : "", weekly && new Date(day).getUTCDay() === 0);
}

function chartHtml(title, day, label, content, badge = "", finale = false) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Krillion leaderboard</title>
  <style>
    *{box-sizing:border-box}
    html,body{margin:0;background:#071927;color:#eefcff;font:20px Arial,sans-serif}
    main{width:960px;padding:44px 58px 40px}
    header{display:flex;justify-content:space-between;align-items:center;gap:16px}
    .masthead{border-left:8px solid #3ce1cd;padding-left:18px;margin:0 0 39px}
    h1{font-size:56px;letter-spacing:2px;margin:0}
    .subtitle{color:#3ce1cd;font-weight:700;letter-spacing:1.5px;margin:7px 0 0}
    time{font-size:17px;white-space:nowrap}
    .date-block{text-align:right}
    .weekday{border:1px solid var(--weekday-accent);color:var(--weekday-accent);display:table;
      margin:9px 0 0 auto;padding:4px 9px;font-size:14px;font-weight:700;letter-spacing:.5px;text-transform:uppercase}
    .finale .masthead{border-color:#ffce67}
    .finale .subtitle{color:#ffce67}
    .finale .standings{border-top:3px solid #ffce67;background:linear-gradient(160deg,#2b2e2d,#0e2838 60%)}
    section{margin-top:16px;padding:23px 28px 13px;background:#0e2838;border:1px solid #244957}
    section header{font-size:18px;padding-bottom:10px}
    section header span,footer{color:#9bc0cb}
    ol{list-style:none;margin:0;padding:0}
    li{display:grid;grid-template-columns:42px minmax(0,1fr) 46% 86px;gap:14px;align-items:center;min-height:56px}
    li strong{color:#3ce1cd}
    li.rank-1 strong{color:#ffce67}
    li.rank-2 strong{color:#dce4ee}
    li.rank-3 strong{color:#df9c76}
    .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .score{text-align:right}
    .track{display:flex;height:24px;background:#234657}
    .track span{display:block;height:100%;position:relative}
    .track span+span::before{content:"";position:absolute;inset:0 auto 0 0;border-left:1px solid #0e2838}
    footer{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin:22px 0 0;font-size:16px}
    i{display:inline-block;width:13px;height:13px;margin-right:9px}
    .bums{border-left:4px solid #ff847b;margin-top:25px}
    .bums header strong{color:#ff9a91}
    .bums p{font-size:17px;line-height:1.5;margin:0 0 5px}
    .standings li,.standings-labels{display:grid;grid-template-columns:36px minmax(175px,1fr) 26% 104px 65px 60px;gap:12px}
    .standings-labels{font-size:15px;color:#9bc0cb;text-align:right;margin-bottom:8px}
    .standings-labels span:nth-child(2){text-align:left}
  </style>
  <main${finale ? ' class="finale"' : ""}><header class="masthead"><div><h1>KRILLION</h1><p class="subtitle">${title}</p></div>
  <div class="date-block"><time datetime="${day}">${label.toUpperCase()}</time>${badge}</div></header>${content}</main></html>`;
}

export class RecapImage extends DurableObject {
  async save(png) {
    const expiresAt = Date.now() + IMAGE_AGE_MS;
    await this.ctx.storage.setAlarm(expiresAt);
    await this.ctx.storage.put("image", { png, expiresAt });
  }

  async read() {
    const image = await this.ctx.storage.get("image");
    return image && image.expiresAt > Date.now() ? image.png : null;
  }

  // The score ledger uses a separate object instance from the expiring images.
  async recordAndSummarize(puzzles, day) {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS scores (
      player_id TEXT NOT NULL, puzzle INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL,
      score INTEGER NOT NULL, created INTEGER NOT NULL, message_id TEXT NOT NULL, tiers TEXT,
      PRIMARY KEY (player_id, puzzle)
    )`);
    if (!sql.exec("PRAGMA table_info(scores)").toArray().some(column => column.name === "tiers")) {
      sql.exec("ALTER TABLE scores ADD COLUMN tiers TEXT");
    }
    this.ctx.storage.transactionSync(() => {
      for (const { puzzle, players } of puzzles) {
        for (const player of players) {
          const tiers = JSON.stringify(Object.fromEntries(scoreTiers(player.score, player.breakdown)));
          sql.exec(`INSERT INTO scores (player_id, puzzle, day, name, score, created, message_id, tiers)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(player_id, puzzle) DO UPDATE SET
              day=excluded.day, name=excluded.name, score=excluded.score,
              created=excluded.created, message_id=excluded.message_id, tiers=excluded.tiers
            WHERE excluded.day < scores.day OR
              (excluded.day = scores.day AND (excluded.created > scores.created OR
                (excluded.created = scores.created AND excluded.message_id >= scores.message_id)))`,
          player.playerId, puzzle, CENTRAL.format(player.created), player.name, player.score, player.created, player.messageId, tiers);
        }
      }
    });
    const weekStart = [HISTORY_START, mondayOf(day)].sort()[1];
    const knownTiers = [...STYLES.keys()].filter(tier => tier !== null);
    const sums = knownTiers.map(tier => `SUM(COALESCE(json_extract(tiers, '$."${tier}"'), 0)) AS tier_${tier}`).join(", ");
    return [
      { title: new Date(day).getUTCDay() === 0 ? "WEEKLY FINALE" : "WEEKLY LEADERBOARD", start: weekStart, weekly: true },
      { title: "ALL-TIME LEADERBOARD", start: HISTORY_START, weekly: false },
    ].map(period => ({
      ...period,
      standings: sql.exec(`WITH ranked AS (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY created DESC, message_id DESC) AS latest
          FROM scores WHERE day BETWEEN ? AND ?
        )
        SELECT MAX(CASE WHEN latest = 1 THEN name END) AS name, SUM(score) AS total,
          COUNT(*) AS played, AVG(score) AS average, ${sums}
        FROM ranked GROUP BY player_id ORDER BY total DESC, name COLLATE NOCASE, player_id`,
      period.start, day).toArray().map(row => {
        const { name, total, played, average } = row;
        const tiers = knownTiers.map(tier => [tier, row[`tier_${tier}`]]);
        const accounted = tiers.reduce((sum, [, points]) => sum + points, 0);
        return { name, total, played, average, tiers: [...tiers, [null, total - accounted]] };
      }),
    }));
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

async function makeCard(env, origin, html, altText) {
  const screenshot = await env.BROWSER.quickAction("screenshot", {
    html,
    viewport: { width: 960, height: 1, deviceScaleFactor: 1 },
    screenshotOptions: { type: "png", fullPage: true },
  });
  if (!screenshot.ok || !screenshot.headers.get("Content-Type")?.startsWith("image/png")) {
    throw new Error("Cloudflare Browser Run did not return a PNG.");
  }
  const png = await screenshot.arrayBuffer();
  if (png.byteLength > 1_900_000) throw new Error("The chart is too large to store.");
  const key = `/recaps/${crypto.randomUUID()}.png`;
  await env.RECAP_IMAGES.getByName(key).save(png);
  const imageUrl = new URL(key, origin).href;
  return {
    imageUrl,
    card: {
      "$schema": "https://adaptivecards.io/schemas/adaptive-card.json",
      type: "AdaptiveCard",
      version: "1.2",
      msteams: { width: "Full" },
      body: [{ type: "Image", url: imageUrl, size: "Stretch", altText }],
      actions: [{ type: "Action.OpenUrl", title: "Open full-size chart", url: imageUrl }],
    },
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && /^\/recaps\/[a-f\d-]{36}\.png$/.test(url.pathname)) {
      const png = await env.RECAP_IMAGES.getByName(url.pathname).read();
      if (!png) return new Response("Not found", { status: 404 });
      return new Response(png, {
        headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=300" },
      });
    }
    if (request.method !== "POST" || url.pathname !== "/recap") {
      return new Response("Not found", { status: 404 });
    }
    if (!env.RECAP_KEY || request.headers.get("Authorization") !== `Bearer ${env.RECAP_KEY}`) {
      return new Response("Unauthorized", { status: 401 });
    }

    let input;
    try {
      input = await request.json();
    } catch {
      return Response.json({ error: "Expected JSON." }, { status: 400 });
    }
    const day = input?.date ?? CENTRAL.format(new Date());
    const roster = input?.roster ?? [];
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day ||
        !Array.isArray(input?.messages) || !Array.isArray(roster) || roster.some(name => typeof name !== "string")) {
      return Response.json({ error: "Expected messages, optional YYYY-MM-DD date, and optional array of roster names." }, { status: 400 });
    }
    const puzzles = collectScores(input.messages, day);
    const summaries = [];
    if (day >= HISTORY_START && day <= CENTRAL.format(new Date())) {
      // Revisit recent posts supplied by Teams, including scores saved before tiers were stored.
      const messageDays = new Set();
      for (const message of input.messages) {
        const timestamp = Date.parse(message?.createdDateTime);
        if (!Number.isFinite(timestamp)) continue;
        const posted = CENTRAL.format(timestamp);
        if (posted >= HISTORY_START && posted < day) messageDays.add(posted);
      }
      const lateScores = [...messageDays].flatMap(posted => collectScores(input.messages, posted));
      try {
        summaries.push(...await env.RECAP_IMAGES.getByName("score-history").recordAndSummarize(
          [...lateScores, ...puzzles], day,
        ));
      } catch (error) {
        console.error("Could not save Krillion standings.", error);
      }
    }
    if (!puzzles.length) return Response.json({ hasScores: false, date: day, summaryCards: [] });

    let daily;
    try {
      daily = await makeCard(env, url.origin, renderHtml(puzzles, day, roster), `Krillion leaderboard for ${day}`);
    } catch {
      return Response.json({ error: "Cloudflare Browser Run could not render the chart." }, { status: 502 });
    }
    const summaryCards = [];
    for (const { title, start, standings, weekly } of summaries) {
      if (!standings.length) continue;
      try {
        // Workers Free allows one Browser Run Quick Action every ten seconds.
        await new Promise(resolve => setTimeout(resolve, SCREENSHOT_INTERVAL_MS));
        const { card } = await makeCard(env, url.origin, renderStandings(title, standings, start, day, weekly),
          `Krillion ${title.toLowerCase()} from ${start} through ${day}`);
        summaryCards.push(card);
      } catch (error) {
        console.error(`Could not render ${title}.`, error);
      }
    }
    return Response.json({ hasScores: true, date: day, ...daily, summaryCards });
  },
};
