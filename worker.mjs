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
const PUZZLE_ANCHOR = Date.parse("2026-12-12");
const ANCHOR_NUMBER = 150;
const DAY_MS = 86_400_000;

// MSOE calendar. Each row lists the first puzzle day of fall, spring and summer.
// Winter break belongs to fall. The day after spring semester ends starts summer.
const MSOE_TERMS = [
  ["2026-08-31","2027-01-19","2027-05-16"],
  ["2027-08-30","2028-01-18","2028-05-14"],
  ["2028-08-28","2029-01-16","2029-05-13"],
];
function seasonCalendar(day) {
  const starts=[];
  const iso=(ms)=>new Date(ms).toISOString().slice(0,10);
  const monday=(year,month,day)=>{
    const ms=Date.UTC(year,month,day);
    return ms+((8-new Date(ms).getUTCDay())%7)*DAY_MS;
  };
  for(let y=2026;y<=Math.max(2029,Number(day.slice(0,4))+1);y++){
    const known=MSOE_TERMS[y-2026];
    // Beyond published dates, project from Labor Day, MLK Day and 16 teaching weeks.
    const spring=monday(y+1,0,15)+DAY_MS;
    const dates=known||[iso(monday(y,8,1)-7*DAY_MS),iso(spring),iso(spring+117*DAY_MS)];
    dates.forEach((start,i)=>starts.push({start,name:["Fall","Spring","Summer"][i]+" "+start.slice(0,4),estimated:!known}));
  }
  return starts.slice(0,-1).map(({start,name,estimated},i)=>{
    const next=starts[i+1];
    return {start,name,end:iso(Date.parse(next.start)-DAY_MS),projected:estimated||next.estimated,
      length:(Date.parse(next.start)-Date.parse(start))/DAY_MS};
  });
}
function seasonCaption(day) {
  const term=seasonCalendar(day).find(t=>day>=t.start&&day<=t.end);
  if(!term)return "";
  return term.name+" · Day "+(1+(Date.parse(day)-Date.parse(term.start))/DAY_MS)+"/"+term.length+(term.projected?" (projected)":"");
}

function puzzleNumber(day) {
  return ANCHOR_NUMBER + (Date.parse(day) - PUZZLE_ANCHOR) / DAY_MS;
}

function puzzleDay(number) {
  return new Date(PUZZLE_ANCHOR + (number - ANCHOR_NUMBER) * DAY_MS).toISOString().slice(0, 10);
}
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
  const number = puzzleNumber(day);
  return collectPuzzleScores(messages, number, number);
}

function collectPuzzleScores(messages, firstPuzzle, lastPuzzle) {
  const puzzles = new Map();
  for (const message of messages) {
    if (!message || message.deletedDateTime || (message.messageType && message.messageType !== "message")) continue;
    const sender = message.from?.user;
    const created = Date.parse(message.createdDateTime);
    if (!sender?.id || typeof sender.displayName !== "string" || !sender.displayName ||
        !Number.isFinite(created)) continue;
    const score = parseScore(message.body);
    if (!score || score.puzzle < firstPuzzle || score.puzzle > lastPuzzle) continue;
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
    const rows = players.map(({ name, score, breakdown, tiers }, index) => {
      if (index > 0 && score !== players[index - 1].score) rank = index + 1;
      return `<li class="rank-${rank}">
        <strong>${String(rank).padStart(2, "0")}</strong><span class="name">${escapeHtml(name)}</span>
        ${scoreBar(tiers ?? scoreTiers(score, breakdown), maxScore, used)}<strong class="score">${score.toLocaleString("en-US")}</strong>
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
  <div class="date-block"><time datetime="${day}">${label.toUpperCase()}</time><div style="font:bold 17px monospace;color:#ffce67;margin-top:8px">${seasonCaption(day)}</div>${badge}</div></header>${content}</main></html>`;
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
  async recordAndSummarize(puzzles, day, roster = []) {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS scores (
      player_id TEXT NOT NULL, puzzle INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL,
      score INTEGER NOT NULL, created INTEGER NOT NULL, message_id TEXT NOT NULL, tiers TEXT,
      PRIMARY KEY (player_id, puzzle)
    )`);
    if (!sql.exec("PRAGMA table_info(scores)").toArray().some(column => column.name === "tiers")) {
      sql.exec("ALTER TABLE scores ADD COLUMN tiers TEXT");
    }
    if (!sql.exec("PRAGMA table_info(scores)").toArray().some(column => column.name === "answers")) {
      sql.exec("ALTER TABLE scores ADD COLUMN answers TEXT");
    }
    this.ctx.storage.transactionSync(() => {
      for (const { puzzle, players } of puzzles) {
        for (const player of players) {
          const tiers = JSON.stringify(Object.fromEntries(scoreTiers(player.score, player.breakdown)));
          sql.exec(`INSERT INTO scores (player_id, puzzle, day, name, score, created, message_id, tiers, answers)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(player_id, puzzle) DO UPDATE SET
              day=excluded.day, name=excluded.name, score=excluded.score,
              created=excluded.created, message_id=excluded.message_id, tiers=excluded.tiers,
              answers=CASE WHEN scores.message_id=excluded.message_id AND scores.score=excluded.score
                THEN COALESCE(excluded.answers,scores.answers) ELSE excluded.answers END
            WHERE excluded.created > scores.created OR
              (excluded.created = scores.created AND excluded.message_id >= scores.message_id)`,
          player.playerId, puzzle, puzzleDay(puzzle), player.name, player.score, player.created, player.messageId, tiers, player.breakdown?.length === 7 ? JSON.stringify(player.breakdown) : null);
        }
      }
    });
    const previousRoster = roster.length ? [] : (await this.ctx.storage.get("dashboardSync"))?.roster ?? [];
    await this.ctx.storage.put("dashboardSync", {
      time: Date.now(), roster: roster.length ? roster.map(firstName) : previousRoster,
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
          FROM scores WHERE puzzle BETWEEN ? AND ?
        )
        SELECT MAX(CASE WHEN latest = 1 THEN name END) AS name, SUM(score) AS total,
          COUNT(*) AS played, AVG(score) AS average, ${sums}
        FROM ranked GROUP BY player_id ORDER BY total DESC, name COLLATE NOCASE, player_id`,
      puzzleNumber(period.start), puzzleNumber(day)).toArray().map(row => {
        const { name, total, played, average } = row;
        const tiers = knownTiers.map(tier => [tier, row[`tier_${tier}`]]);
        const accounted = tiers.reduce((sum, [, points]) => sum + points, 0);
        return { name, total, played, average, tiers: [...tiers, [null, total - accounted]] };
      }),
    }));
  }

  async reminderCheck(messages, run) {
    const now = new Date();
    const today = CENTRAL.format(now);
    const puzzle = puzzleNumber(today);
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(now);
    const skip = async reason => {
      await this.logEvent("Reminders", "Skipped #" + puzzle + ". " + reason);
      return { allowed: false, run, submitted: [], eligible: [] };
    };
    // The old flow already sent reminders for #152.
    if (puzzle <= 152 || clock < "11:30" || clock >= "12:00") {
      return skip("Already processed or outside the reminder window.");
    }
    const chat = "19:9a73068c493e49d5a50f5a0138cc72ed@thread.v2";
    if (!messages.length || messages.some(m => !m || (m.chatId && m.chatId !== chat))) {
      return skip("Missing or unexpected chat data.");
    }
    const scores = collectRecentScores(messages, today);
    await this.recordAndSummarize(scores, today);
    // A full page can omit early scores. Require coverage back to the previous
    // evening before treating an absent score as a missed submission.
    const oldest = Math.min(...messages.map(m => Date.parse(m.createdDateTime)));
    const cutoff = Date.parse(today + "T04:00:00Z"); // 11 PM CDT or 10 PM CST the night before.
    if (!Number.isFinite(oldest) || (messages.length >= 50 && oldest > cutoff)) {
      return skip("Incomplete chat history. No reminders authorized.");
    }
    const sql = this.ctx.storage.sql;
    const rows = sql.exec(
      "SELECT lower(trim(player_id)) AS id, max(puzzle) AS latest FROM scores WHERE puzzle BETWEEN ? AND ? GROUP BY lower(trim(player_id))",
      puzzle - 3, puzzle
    ).toArray();
    const submitted = rows.filter(r => r.latest === puzzle).map(r => r.id);
    const eligible = rows.filter(r => r.latest < puzzle).map(r => r.id);
    // Reserve once before returning IDs. An interrupted send must not replay.
    sql.exec("CREATE TABLE IF NOT EXISTS reminder_runs (puzzle INTEGER PRIMARY KEY, run TEXT NOT NULL)");
    const claim = sql.exec("INSERT OR IGNORE INTO reminder_runs VALUES (?, ?) RETURNING puzzle", puzzle, run).toArray();
    if (!claim.length) return skip("A reminder run already claimed this puzzle.");
    await this.logEvent("Reminders", "Checked #" + puzzle + " against saved scores and " + messages.length +
      " chat messages. " + submitted.length + " submitted. Awaiting Teams results.");
    return { allowed: true, run, submitted, eligible };
  }

  async dailyScores(day) {
    const number = puzzleNumber(day);
    const players = this.ctx.storage.sql.exec(
      "SELECT name,score,tiers FROM scores WHERE puzzle=? ORDER BY score DESC,name COLLATE NOCASE,player_id",
      number,
    ).toArray().map(row => ({
      name: row.name,
      score: row.score,
      tiers: row.tiers
        ? new Map(Object.entries(JSON.parse(row.tiers)).map(([tier, points]) => [tier === "null" ? null : Number(tier), points]))
        : scoreTiers(row.score, null),
    }));
    // Return plain arrays because RPC serializes the data across objects.
    return players.map(player => ({ ...player, tiers: [...player.tiers] }));
  }

  auditTable() {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS audit_events (
      event_id TEXT PRIMARY KEY, occurred INTEGER NOT NULL, source TEXT NOT NULL, summary TEXT NOT NULL
    )`);
    return sql;
  }

  async logEvent(source, summary, id = crypto.randomUUID(), occurred = Date.now()) {
    const sql = this.auditTable();
    sql.exec("INSERT OR IGNORE INTO audit_events VALUES (?,?,?,?)", id, occurred, source, summary);
    sql.exec("DELETE FROM audit_events WHERE occurred < ? OR rowid IN (SELECT rowid FROM audit_events ORDER BY rowid DESC LIMIT -1 OFFSET 500)", Date.now()-30*86400000);
  }

  async events() {
    return this.auditTable().exec("SELECT occurred,source,summary FROM audit_events WHERE occurred >= ? ORDER BY occurred DESC,rowid DESC LIMIT 500", Date.now()-30*86400000).toArray();
  }

  async refreshDashboard(source = "Force update") {
    const id = crypto.randomUUID();
    const start = Date.now();
    const result = await this.pullScores();
    const puzzle = puzzleNumber(result.data.today);
    const saved = result.data.players.filter(player => player.games.some(game => game[2] === puzzle)).length;
    const description = {
      synced: `Puzzle #${puzzle} · ${saved} players saved. Latest Teams batch included ${result.currentMatches} of those players. Roster size ${result.data.size}.`,
      cooldown: "Skipped Teams read during the 90-second cooldown.",
      saved: "Loaded saved scores. Sync connection missing.",
      invalidCallback: "Invalid Teams callback.",
      callbackTimeout: "Power Automate timed out. Saved scores retained.",
      callbackConnection: "Connection to Power Automate failed.",
      callbackHttp: "Power Automate returned HTTP " + result.httpStatus + ".",
      invalidSnapshot: "Teams returned an invalid snapshot.",
      storageFailed: "Failed to save scores.",
    };
    await this.logEvent(source, description[result.status] + (result.retried ? " Retried once." : "") + " Took " + ((Date.now()-start)/1000).toFixed(1) + "s.", id, start).catch(() => console.error("Refresh audit failed"));
    return result;
  }

  async pullScores() {
    if (!this.env.DASHBOARD_SYNC_URL) {
      return { status: "saved", data: await this.dashboard() };
    }
    let callback;
    try {
      callback = new URL(this.env.DASHBOARD_SYNC_URL.trim());
      if (callback.protocol !== "https:" || !callback.pathname.endsWith("/invoke") ||
          !callback.searchParams.get("sig")) throw new Error("Invalid signed callback");
    } catch {
      return { status: "invalidCallback", data: await this.dashboard() };
    }

    const canSync = await this.ctx.blockConcurrencyWhile(async () => {
      const last = await this.ctx.storage.get("lastDashboardRefresh");
      if (last && Date.now() - last < 90_000) return false;
      await this.ctx.storage.put("lastDashboardRefresh", Date.now());
      return true;
    });
    if (!canSync) return { status: "cooldown", data: await this.dashboard() };

    // The dashboard callback only reads Teams. Never retry a card or DM here.
    let input, retried = false;
    for (const limit of [10_000, 25_000]) {
      const signal = AbortSignal.timeout(limit);
      let response;
      try {
        response = await fetch(callback, {
          method: "POST", redirect: "manual",
          headers: { "Content-Type": "application/json" },
          body: "{}", signal,
        });
        if (!response.ok || response.status === 202) {
          if (!retried && [408,502,503,504].includes(response.status) && !response.headers.has("Retry-After")) {
            retried = true;
            continue;
          }
          return { status: "callbackHttp", httpStatus: response.status, retried, data: await this.dashboard() };
        }
        input = await response.json();
        break;
      } catch (error) {
        if (error instanceof SyntaxError && !signal.aborted) {
          return { status: "invalidSnapshot", retried, data: await this.dashboard() };
        }
        if (retried) {
          return { status: signal.aborted ? "callbackTimeout" : "callbackConnection", retried, data: await this.dashboard() };
        }
        retried = true;
      }
    }
    let failure = "invalidSnapshot";
    try {
      if (!Array.isArray(input?.messages)) throw new Error("Invalid Teams snapshot");
      const today = CENTRAL.format(new Date());
      const roster = Array.isArray(input.roster) ? input.roster.filter(name => typeof name === "string") : [];
      const scores = collectRecentScores(input.messages, today);
      failure = "storageFailed";
      await this.recordAndSummarize(scores, today, roster);
      const data = await this.dashboard();
      const current = scores.find(group => group.puzzle === puzzleNumber(data.today));
      return {
        status: "synced", retried,
        matched: scores.reduce((count, group) => count + group.players.length, 0),
        currentMatches: current?.players.length ?? 0,
        data,
      };
    } catch {
      return { status: failure, data: await this.dashboard() };
    }
  }

  async dashboard() {
    const sql = this.ctx.storage.sql;
    const meta = await this.ctx.storage.get("dashboardSync");
    const today = CENTRAL.format(new Date());
    const columns = sql.exec("PRAGMA table_info(scores)").toArray();
    const ordered = columns.some(c=>c.name==="answers") ? "answers" : "NULL AS answers";
    const questionStats = {};
    const rows = columns.length
      ? sql.exec("SELECT player_id,name,puzzle,score,tiers,"+ordered+" FROM scores WHERE puzzle BETWEEN ? AND ? ORDER BY puzzle,created", puzzleNumber(HISTORY_START), puzzleNumber(today)).toArray() : [];
    const players = new Map();
    for (const row of rows) {
      const p = players.get(row.player_id) || { games: [] };
      p.label = firstName(row.name);
      const tiers = JSON.parse(row.tiers || "{}");
      p.games.push([puzzleDay(row.puzzle),row.score,row.puzzle,...[10,15,30,60,85,100].map(k=>Number(tiers?.[k])||0)]);
      if (row.answers) {
        const answers=JSON.parse(row.answers);
        const stats=questionStats[row.puzzle]??={count:0,totals:Array(7).fill(0)};
        stats.count++;
        answers.forEach((v,i)=>stats.totals[i]+=v);
      }
      players.set(row.player_id,p);
    }
    const unseen = [...(meta?.roster || [])];
    for (const player of players.values()) {
      const i = unseen.findIndex(label => label.toLowerCase() === player.label.toLowerCase());
      if (i >= 0) unseen.splice(i,1);
    }
    const cards = [...players.values(), ...unseen.map(label => ({label,games:[]}))];
    const labels = new Map();
    for (const p of cards) {
      const n = (labels.get(p.label)||0)+1;
      labels.set(p.label,n);
      if(n>1) p.label += " "+n;
    }
    return { today, questionStats, monday:mondayOf(today), sync:meta?.time||null, size:meta?.roster?.length||15, players:cards };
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

function collectRecentScores(messages, through) {
  // Accept the next puzzle in advance. Reports use the intended puzzle date.
  return collectPuzzleScores(messages, puzzleNumber(HISTORY_START), puzzleNumber(through) + 1);
}

export function weeklyPodium(data) {
  // A Sunday preview uses the week in progress. Monday closes that same week.
  const day = new Date(data.today).getUTCDay();
  const end = puzzleNumber(data.today) - day;
  const start = Math.max(end - 6, puzzleNumber(HISTORY_START));
  const standings = [];
  const puzzles = new Set();
  for (const player of data.players) {
    const games = player.games.filter(([, , id]) => id >= start && id <= end);
    if (!games.length) continue;
    for (const game of games) puzzles.add(game[2]);
    const total = games.reduce((sum, game) => sum + game[1], 0);
    standings.push({ name: player.label, total, plays: games.length });
  }
  if (!standings.length) return [];
  standings.sort((a,b) => b.total - a.total || a.name.localeCompare(b.name));
  const places = [[], [], []];
  let rank = 0;
  for (const [index, player] of standings.entries()) {
    if (!index || player.total !== standings[index-1].total) rank = index + 1;
    if (rank > 3) break;
    places[rank-1].push(player);
  }
  const range = dateLabel(puzzleDay(start)) + " – " + dateLabel(puzzleDay(end));
  const steps = [2,1,3].map(place => {
    const winners = places[place-1];
    const color = ["#ffcd68","#ccd8e5","#e79960"][place-1];
    const height = [212,148,100][place-1];
    const names = winners.map(p => '<div class="winner">' + escapeHtml(p.name) + '</div>').join("");
    const score = winners.length ? winners[0].total.toLocaleString("en-US") : "—";
    return `<div class="lane" style="--medal:${color};--height:${height}px">
      ${place===1?'<div class="crown"></div>':""}
      ${names}
      <div class="points">${score}${winners.length?" <small>PTS</small>":""}</div>
      <div class="step">${place}</div>
    </div>`;
  }).join("");
  const content = `<style>
    .podium{display:flex;align-items:flex-end;padding:38px 16px 0;border-bottom:3px solid #3ce1cd;
      background:radial-gradient(ellipse at center bottom,#174250,transparent 70%),repeating-linear-gradient(0deg,#13304455 0 1px,transparent 1px 34px)}
    .lane{width:33.333%;text-align:center;color:var(--medal);padding:0 3px}
    .winner{font:bold 32px/1.15 Arial;color:#eefcff;overflow-wrap:anywhere}
    .points{font:bold 36px monospace;margin:8px 0 19px}
    .points small{font-size:17px}
    .crown{width:63px;height:38px;background:var(--medal);margin:0 auto 16px;
      clip-path:polygon(0 8%,26% 46%,50% 0,74% 46%,100% 8%,89% 82%,11% 82%,11% 90%,89% 90%,89% 100%,11% 100%,11% 82%)}
    .step{height:var(--height);border-top:12px solid var(--medal);border-radius:6px 6px 0 0;
      font:bold 72px/1.15 monospace;background:linear-gradient(color-mix(in srgb,var(--medal) 35%,#071927),#0e2232);
      box-shadow:inset 0 0 0 2px #ffffff15}
    .meet{display:flex;justify-content:space-between;margin-top:22px;color:#9bc0cb;font:bold 17px monospace}
  </style><div class="podium">${steps}</div>
  <div class="meet"><span>MSOE · SWIM &amp; DIVE</span><span>${standings.length} PLAYERS · ${puzzles.size} PUZZLES</span></div>`;
  const alt = places.flatMap((group,index)=>group.map(p=>(index+1)+". "+p.name+" · "+p.total+" pts")).join(", ");
  return [{html:chartHtml("WEEKLY PODIUM",puzzleDay(end),range,content),alt:"Weekly podium "+range+" — "+alt}];
}

// UTC triggers cover both offsets. Only the Chicago 22:45 slot reads Teams.
export default {
  async scheduled(controller, env) {
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone:"America/Chicago",hourCycle:"h23",hour:"2-digit",minute:"2-digit",
    }).format(new Date(controller.scheduledTime));
    if (local !== "22:45") return;
    const ledger = env.RECAP_IMAGES.getByName("score-history");
    const {status} = await ledger.refreshDashboard("Nightly sync");
    if (!["synced","cooldown"].includes(status)) throw new Error("Nightly sync failed: "+status);
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/dashboard/audit") {
      const events = await env.RECAP_IMAGES.getByName("score-history").events();
      return Response.json(events, {headers: {"Cache-Control":"no-store", "X-Robots-Tag":"noindex"}});
    }
    if (request.method === "POST" && url.pathname === "/reminders/check") {
      if (!env.RECAP_KEY || request.headers.get("Authorization") !== "Bearer " + env.RECAP_KEY) {
        return new Response("Unauthorized", {status:401});
      }
      const input = await request.json().catch(() => null);
      if (!Array.isArray(input?.messages) || typeof input.run !== "string" || !input.run.trim()) {
        return new Response("Invalid reminder request", {status:400});
      }
      const ledger = env.RECAP_IMAGES.getByName("score-history");
      return Response.json(await ledger.reminderCheck(input.messages, input.run), {headers:{"Cache-Control":"no-store"}});
    }
    if (request.method === "POST" && url.pathname === "/audit") {
      if (!env.RECAP_KEY || request.headers.get("Authorization") !== `Bearer ${env.RECAP_KEY}`) {
        return new Response("Unauthorized", {status:401});
      }
      const payload = await request.json().catch(() => null);
      const details = payload?.details;
      if (!details || typeof payload.run !== "string" || !payload.run) return new Response("Invalid event",{status:400});
      const ledger = env.RECAP_IMAGES.getByName("score-history");
      const checked = Number.isInteger(details.checked) ? details.checked : 0;
      const parts = ["Read " + checked + " chat messages."];
      if (payload.flow === "reminders" && Array.isArray(details.decisions)) {
        const labels = {sent:"DM sent",submitted:"Already submitted",inactive:"Inactive",missingContact:"Missing contact",failed:"DM failed",held:"Held"};
        for (const [key,label] of Object.entries(labels)) {
          const names = details.decisions.filter(item=>item?.decision===key).map(item=>firstName(String(item.name || "Player")));
          if (names.length) parts.push(label + " · " + names.join(", "));
        }
        if (!details.decisions.length) parts.push("DM loop skipped.");
        if (!details.decisions.some(item => item?.decision === "sent")) parts.push("No DMs sent.");
        parts.push(details.wake === "Succeeded" ? "Wake listener enabled." : "Wake activation skipped.");
      } else if (payload.flow === "wake") {
        parts.push(details.sent === "Succeeded" ? "Group wake message sent." : "Wake message skipped.");
      } else if (payload.flow === "cards") {
        parts.push("Teams accepted the " + (details.kind === "daily" ? "daily recap." : "daily recap and its summary cards."));
      } else return new Response("Invalid event",{status:400});
      await ledger.logEvent({reminders:"Reminders",wake:"Wake listener",cards:"Group chat"}[payload.flow],
        parts.join("\n"), payload.flow + "-" + payload.run + "-" + (details.kind || ""));
      return new Response(null,{status:204});
    }

    if (request.method === "POST" && url.pathname === "/dashboard/podium") {
      if (request.headers.has("Origin")) return new Response("Forbidden", {status:403});
      const ledger = env.RECAP_IMAGES.getByName("score-history");
      const result = await ledger.refreshDashboard("Weekly podium");
      // Wait for a fresh Teams read if another refresh holds the cooldown.
      if (result.status !== "synced") {
        return Response.json({error:"Score sync pending"}, {status:503,headers:{"Retry-After":"95"}});
      }
      const cards = [];
      for (const {html,alt} of weeklyPodium(result.data)) {
        const image = await makeCard(env, url.origin, html, alt);
        cards.push(image.card);
      }
      return Response.json({cards}, {headers:{"Cache-Control":"no-store"}});
    }
    if (request.method === "POST" && url.pathname === "/dashboard/refresh") {
      if (request.headers.get("Origin") !== url.origin) {
        return new Response("Forbidden", { status: 403 });
      }
      const result = await env.RECAP_IMAGES.getByName("score-history").refreshDashboard();
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    if (request.method === "GET" && url.pathname === "/dashboard/snapshot") {
      const saved = await env.RECAP_IMAGES.getByName("score-history").dashboard();
      return Response.json(saved, {headers: {"Cache-Control":"no-store", "X-Robots-Tag":"noindex"}});
    }
    if (request.method === "GET" && ["/","/dashboard","/dashboard/"].includes(url.pathname)) {
      const data = await env.RECAP_IMAGES.getByName("score-history").dashboard();
      return new Response(dashboardPage(data), {headers: {
        "Content-Type":"text/html; charset=utf-8", "Cache-Control":"public, max-age=60",
        "X-Robots-Tag":"noindex, nofollow", "Referrer-Policy":"no-referrer",
        "Content-Security-Policy":"default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
      }});
    }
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
    const audit = summary => env.RECAP_IMAGES.getByName("score-history").logEvent("Daily recap", summary).catch(()=>console.error("Audit unavailable"));
    await audit("Received " + input.messages.length + " candidate posts for puzzle #" + puzzleNumber(day) + ".");
    let puzzles = collectScores(input.messages, day);
    const summaries = [];
    if (day >= HISTORY_START && day <= CENTRAL.format(new Date())) {
      try {
        const ledger = env.RECAP_IMAGES.getByName("score-history");
        summaries.push(...await ledger.recordAndSummarize(collectRecentScores(input.messages, day), day, roster));
        const saved = await ledger.dailyScores(day);
        if (saved.length) puzzles = [{
          puzzle: puzzleNumber(day),
          players: saved.map(player => ({ ...player, tiers: new Map(player.tiers) })),
        }];
      } catch (error) {
        console.error("Could not save Krillion standings.", error);
      }
    }
    if (!puzzles.length) {
      await audit("Skipped cards. No scores for this puzzle.");
      return Response.json({ hasScores: false, date: day, summaryCards: [] });
    }

    let daily;
    try {
      daily = await makeCard(env, url.origin, renderHtml(puzzles, day, roster), `Krillion leaderboard for ${day}`);
    } catch {
      await audit("Daily card rendering failed.");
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
    await audit("Prepared " + (1 + summaryCards.length) + " cards for " + puzzles[0].players.length + " players.");
    return Response.json({ hasScores: true, date: day, ...daily, summaryCards });
  },
};

function firstName(raw) {
  const name = raw.normalize("NFKC").trim();
  if (/@|https?:|\d/i.test(name)) return "Player";
  const token = (name.includes(",") ? name.split(",")[1] : name).trim().split(/\s+/)[0];
  return /^\p{L}[\p{L}\p{M}'’-]{0,29}$/u.test(token) ? token : "Player";
}

function dashboardPage(data) {
  const shrimp = `<svg width="36" height="32" viewBox="0 0 18 16" fill="#ff779a" shape-rendering="crispEdges"><path d="M0 0h7v1H0zm7 1h2v2H7zm-5 3h10v1h3v2h2v5h-2v2h-3v1H7v-2H5v-3h3v2h4v-2h1V8H7v1H4V7H2z"/><path fill="#06111e" d="M5 5h2v2H5zm6 0h1v3h-1zm3 3h3v1h-3zm-1 3h2v1h-2z"/></svg>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Krillion • Dive log</title><style>
*{box-sizing:border-box}body{margin:0;color:#eef8ff;background:radial-gradient(ellipse at 70% 0,#0c2a39,transparent 60%),#06111e;font:15px system-ui,sans-serif;min-height:100vh}
main{max-width:1130px;margin:auto;padding:24px}header,.row,.tabs,.stats,.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{border-bottom:1px solid #254151;padding-bottom:18px}header b{font:bold 23px monospace;letter-spacing:3px}header svg{vertical-align:middle;margin-right:10px}
small,.micro,.tag,footer{font:12px/1.5 ui-monospace,monospace;color:#99b5c8}.micro,.tag{text-transform:uppercase;letter-spacing:1.3px}.teal{color:#47e8dc}.pink{color:#ff779a}
h1,h2,h3,p{margin:0}h1{font-size:clamp(26px,4vw,40px);letter-spacing:-1.4px}h2{font-size:20px;letter-spacing:-.6px}
.top{margin:25px 0 18px}.stats,.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.grid{grid-template-columns:repeat(3,1fr)}
section,article,.player{border:1px solid #223d50;border-radius:13px;background:#0b1c2b;padding:18px}article{background:linear-gradient(125deg,#102839,#0a1c2c)}
article strong{display:block;font-size:28px;letter-spacing:-1px;margin:5px 0}section{margin:14px 0 24px;padding:22px}
button,select{background:#102a3c;color:#c0d6e3;border:1px solid #294657;border-radius:7px;padding:9px 13px;font:600 13px system-ui;cursor:pointer}
button:hover,select:hover{border-color:#59d3d9}button:focus-visible,select:focus-visible{outline:2px solid #ffe08d}
.tabs{gap:3px;background:#061522;padding:4px;border:1px solid #233c4e;border-radius:10px}.tabs button{border:none;background:transparent}
.tabs [aria-pressed=true]{background:#50e3d7;color:#06242b}.plot{margin:14px 0 5px;position:relative;background:repeating-linear-gradient(0deg,#12314633 0 1px,transparent 1px 4px)}
.plot svg{display:block;width:100%}.legend{display:flex;flex-wrap:wrap;gap:8px 22px;font:13px monospace;color:#aac4d5}
.player{color:inherit;text-align:left;font-size:16px;font-weight:500}.player[aria-pressed=true]{border-color:#ff779a;background:#192539}
.player strong{font-size:24px}.player .row{gap:5px}.tag{font-size:10px;letter-spacing:.6px}.rank{margin-right:9px;color:#8ea7bc;font:bold 14px monospace}
.bar{height:7px;display:flex;overflow:hidden;border-radius:4px;background:#23384a;margin:12px 0}.detail{border-top:1px solid #244050;margin-top:17px;padding-top:16px}
.detail .row{flex-wrap:wrap}.detail small{display:block}.detail b{font-size:17px}.detail svg{width:125px;height:40px}
footer{padding:24px 0}.empty{padding:50px 0;color:#a7c2d1;text-align:center}.tiers{margin-top:14px;font-size:12px}.grid{margin-top:14px}
@media(max-width:800px){.grid,.stats{grid-template-columns:1fr 1fr}main{padding:16px}.top{flex-wrap:wrap}.row{flex-wrap:wrap}section,article{padding:14px}header small{max-width:46%;text-align:right}.micro{font-size:10px}article strong{font-size:23px}}
@media(max-width:550px){.grid{grid-template-columns:1fr}.tabs{width:100%}.tabs button{flex:1}.stats{gap:8px}header b{font-size:17px;letter-spacing:1px}article small{font-size:11px}.detail .row{justify-content:flex-start;gap:14px 22px}.tag{font-size:10px}}

#ocean .row{flex-wrap:wrap}#ocean input{accent-color:#47e8dc;max-width:100%}
#terrain{width:100%;height:clamp(330px,48vw,510px);touch-action:none;cursor:grab;background:radial-gradient(ellipse at 48% 70%,#11364c,#040f20);border-radius:9px;margin:14px 0}
.trenchTools{margin:14px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px}
.trenchTools label,#spectrum{font:12px monospace;color:#abc6d8;min-width:0}
.trenchTools select,#depths .trenchTools input{display:block;width:100%;min-width:0;margin:6px 0 0;padding:7px 4px}
#depths .sliders{grid-template-columns:repeat(3,1fr)}
#depths #timeline{flex:1;width:auto;min-width:50px}
#spectrum{display:flex;gap:10px;align-items:center}
#spectrum i{height:5px;flex:1;border-radius:4px;background:linear-gradient(90deg,#092239,#126995,#31ddd0,#a887ff,#ffce67)}
#depths #readout{flex:1 1 250px}
@media(max-width:550px){.trenchTools{grid-template-columns:1fr 1fr}.trenchTools select{font-size:12px}}
#depths .row:last-child{margin-top:14px}
#clock{width:100%;margin:14px 0}
#pool{perspective:900px;background:#061629;padding:6px 0;margin-bottom:10px;border-radius:8px;overflow:hidden}
.lane{display:grid;width:100%;grid-template-columns:minmax(88px,15%) 1fr minmax(49px,9%);align-items:center;padding:0 6px;border:0;border-radius:0;background:transparent;color:#def7ff;text-align:right;font:600 13px monospace;height:31px}
.lane{background:#061629;font-variant-numeric:tabular-nums}
.lane .place{display:inline-block;width:2.2em;color:var(--ink);font-weight:700}
.lane:hover,.lane:focus-visible{background:#204c60;outline-offset:-2px}
.lane b{text-align:left;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.water{container-type:inline-size;position:relative;height:100%;margin:0 6px;border-right:3px dashed #fff9;background:repeating-linear-gradient(90deg,#acefff20 0 1px,transparent 1px 10%),linear-gradient(#06405f,#086081 56%,#064969);transform:skewX(-8deg)}
.water:before{content:"";position:absolute;inset:0 0 auto;height:3px;background:repeating-linear-gradient(90deg,#ff657f 0 6px,#08283f 6px 8px,#ffbd70 8px 14px,#08283f 14px 16px);opacity:.65}
.wake{position:absolute;width:100%;transform-origin:left;left:0;top:7px;height:20px;background:linear-gradient(90deg,transparent,var(--ink));clip-path:polygon(0 0,75% 18%,60% 35%,100% 42%,100% 66%,70% 93%,79% 71%,0 100%);opacity:.68}
.racer{position:absolute;left:0;width:30px;height:22px;top:4px;filter:drop-shadow(0 3px 0 #002948)}
.running .stroke{transform-origin:18px 10px;animation:stroke .64s linear infinite}
@keyframes stroke{to{transform:rotate(360deg)}}
#tank{isolation:isolate;position:relative;overflow:hidden;border-radius:10px;margin:16px 0;background:repeating-linear-gradient(#0001 0 1px,transparent 1px 4px),linear-gradient(114deg,transparent 7%,#89fff616 7% 11%,transparent 11% 14%,#89fff610 14% 22%,transparent 22% 54%,#89fff611 54% 64%,transparent 64%),radial-gradient(ellipse at 35% 0,#167d92,transparent 60%),linear-gradient(#0b536b,#092a47 51%,#050f24);border-top:3px solid #48cfc7}
#reef{width:100%;height:74px;position:absolute;bottom:0;left:0;z-index:-1}
.level{position:relative;height:68px;margin:0 8px;border-bottom:1px solid #96e9ff12;display:flex;align-items:center;gap:6px;font:12px monospace;font-variant-numeric:tabular-nums}
.level>b{width:26px;text-align:center;font-size:13px;color:var(--medal)}
.level>span{width:68px;color:white;font-weight:700}
.level small{display:block;font-size:11px;font-weight:400;color:#bad6df}
.channel{position:relative;flex:1;height:100%;min-width:0;container-type:inline-size}
.fish{position:absolute;left:0;top:0;width:min(94px,100%);height:100%;padding:0;border:0;background:transparent;font:600 12px monospace;color:white;text-shadow:0 2px 3px #001320;animation:cruise var(--period) linear var(--phase) infinite}
.fish svg{display:block;overflow:visible;margin:0 auto 2px;filter:drop-shadow(1px 2px 0 #143551) drop-shadow(0 4px 2px #00142a88);animation:turnKrill var(--period) linear var(--phase) infinite,fin 2.2s ease-in-out var(--phase) infinite alternate}
.fish span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fish:focus-visible{outline:1px solid #47e8dc;animation-play-state:paused}
@media(hover:hover){.fish:hover{animation-play-state:paused;background:#06162a55}}
.fish:active,.fish:active svg,.fish:focus-visible svg{animation-play-state:paused}
@media(hover:hover){.fish:hover svg{animation-play-state:paused}}
.foam{position:absolute;border:1px solid #b7ffff88;border-radius:50%;bottom:-12px;animation:floatUp 14s linear infinite;pointer-events:none}
@keyframes floatUp{to{bottom:105%;translate:16px 0}}
@keyframes fin{from{translate:0 -2px;rotate:-5deg}to{translate:0 2px;rotate:5deg}}
@keyframes cruise{
 0%,100%{transform:translateX(calc(0cqw - 0%))}
 12%{transform:translateX(calc(19cqw - 19%))}
 34%{transform:translateX(calc(77cqw - 77%))}
 49%,51%{transform:translateX(calc(100cqw - 100%))}
 70%{transform:translateX(calc(57cqw - 57%))}
 88%{transform:translateX(calc(16cqw - 16%))}
 99%{transform:translateX(calc(0cqw - 0%))}
}
@keyframes turnKrill{0%,48%,100%{transform:scaleX(-1)}51%,98%{transform:scaleX(1)}}
#tank.still *{animation-play-state:paused}
#scale{margin-bottom:8px}
@media(max-width:550px){.lane{font-size:11px;height:34px;padding:0 3px}.water{margin:0 3px}#depths input{width:42%}}
@media(prefers-reduced-motion:reduce){.running .stroke{animation:none}}

#leagueNav,.choice{display:flex;gap:5px;flex-wrap:wrap}
#leagueNav{margin:16px 0 10px}
#leagueNav button{flex:1 0 auto;padding:10px 12px}
#leagueNav [aria-pressed=true],.choice [aria-pressed=true]{color:#031e2b;background:#51e6d6}
#leaguePanel p,#leaguePanel h3{margin:15px 0 10px}
#leaguePanel h3{font-size:15px;color:#ffcd72}
.standing{display:grid;grid-template-columns:42px minmax(0,1fr) auto;align-items:center;gap:8px;width:100%;margin:7px 0;text-align:left;background:linear-gradient(105deg,#102f42,#091925);padding:13px 16px}
.standing b,.standing strong{font-size:17px;color:#f0f9ff;overflow-wrap:anywhere}
.standing strong,.standing .number{font:700 19px monospace;color:#50e3d7}
.standing .number{font-size:15px;color:#a2bbcb}
.standing span:last-child{text-align:right}
.standing i{display:block;height:4px;background:linear-gradient(90deg,#18879d,#52fae6);margin-top:7px;border-radius:4px}
.standing small,.cabinet small{display:block;margin-top:3px}
.cabinet{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:10px}
.cabinet div{padding:10px;border:1px solid #264255;border-radius:8px;font-size:13px}
.cabinet .earned{background:linear-gradient(140deg,#443426,#102838);border-color:#a9854c;color:#ffdb8d}
.cabinet .locked{color:#9ab3ca;filter:saturate(.35)}
.heat{display:grid;grid-template-columns:repeat(14,1fr);gap:4px;margin:8px 0}
.heat span{aspect-ratio:1;border-radius:3px}
#collectible,#leaguePanel details{margin:16px 0;padding:12px;background:#10283a;border-radius:9px;cursor:pointer}
#collectible canvas{display:block;width:min(100%,320px);margin:14px auto}
#saveCard{color:#51e6d6;display:block;text-align:center;padding:8px}
@media(max-width:550px){#leagueNav{display:grid;grid-template-columns:repeat(3,1fr)}#leagueNav button{padding:10px 3px}.standing{grid-template-columns:29px minmax(0,1fr) auto;padding:10px 7px}.standing small,.cabinet small{font-size:11px}.standing strong,.standing b{font-size:15px}}
body:has(dialog[open]){overflow:hidden}
#profile{padding:0;width:min(585px,95vw);max-width:none;max-height:91dvh;overflow:auto;overscroll-behavior:contain;color:inherit;background:#0a1b2b;border:1px solid #305165;border-radius:18px;box-shadow:0 18px 90px #0009}
#profile::backdrop{background:#010810c9;backdrop-filter:blur(5px)}
#profile header{position:sticky;top:0;z-index:1;background:linear-gradient(105deg,#113447,#0c2133);padding:16px 22px}
#profileName{font-size:28px;overflow-wrap:anywhere}
#profileClose{font:24px/1 system-ui;width:42px;height:42px;flex:none;padding:0}
#duel{margin:18px 0;padding:14px;background:#061522;border:1px solid #254657;border-radius:12px}
#duel select{max-width:100%}
#duel .record{display:flex;justify-content:space-between;gap:6px;align-items:center;text-align:center;margin:16px 0 8px}
#duel .record div{flex:1;min-width:0;overflow-wrap:anywhere;font-size:13px}
#duel strong{display:block;font:700 26px monospace}
#duel details{margin-top:12px;font-size:13px}
#duel summary{cursor:pointer;color:#a4c7d7}
#duel th{overflow-wrap:anywhere}
#profileBody{padding:20px 22px;font-variant-numeric:tabular-nums}
#profile h3{font-size:16px;margin:21px 0 10px}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}
.metrics div{background:#10283a;padding:10px 12px;border-radius:9px}
.metrics b{display:block;font-size:21px}
.comparison{margin-top:14px;font-size:14px}
#profile svg{width:100%;display:block;background:#081725;border-radius:8px;margin:12px 0 6px}
#profile table{width:100%;border-collapse:collapse;font-size:14px}
#profile th,#profile td{text-align:right;padding:8px 0;border-bottom:1px solid #203547}
#profile th{font:12px monospace;color:#98b7cd}
#profile :is(th,td):first-child{text-align:left}
#profile .bar{height:11px}
#profile .mix{display:grid;grid-template-columns:1fr 1fr;gap:7px 16px;font-size:13px}
#profile .mix div{display:flex;justify-content:space-between;gap:5px}
.player:after{content:'View profile  ↗';float:right;font:12px/1.5 monospace;color:#56e1d6}
@media(max-width:550px){#profileBody,#profile header{padding:14px}.metrics{gap:5px}.metrics div{padding:8px}.metrics small{font-size:11px}.metrics b{font-size:18px}#profile .mix{grid-template-columns:1fr}}
.syncControls{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;justify-content:flex-end}
.syncControls small{max-width:none}.syncControls button:disabled{opacity:.65;cursor:progress}
.refreshStatus{color:#9dc7d9;font-size:13px;margin-top:8px}.refreshStatus:empty{display:none}
@media(max-width:550px){.syncControls{flex-direction:column;align-items:flex-end;gap:5px}.syncControls small{font-size:10px}}
#audit{width:min(600px,95vw);max-width:96vw;max-height:88dvh;background:#0a1b2b;color:inherit;border:1px solid #305165;border-radius:16px;padding:18px;overscroll-behavior:contain}
#audit::backdrop{background:#010810cf}#audit header small{max-width:none}#audit header{background:#0a1b2b;position:sticky;top:-18px;padding-top:12px}
.auditTools,#events>div{display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid #223d50}
#events b{color:#47e8dc}#events p{white-space:pre-line;line-height:1.6;width:100%;font-size:14px;color:#c1d7e6;overflow-wrap:anywhere}
@media(max-width:550px){main>header{flex-wrap:wrap}.syncControls{width:100%;flex-direction:row;align-items:center;justify-content:space-between}.syncControls small{width:100%;text-align:left}}
#diveIntro{display:none}
@media (prefers-reduced-motion:no-preference){
  #diveIntro.play{
    display:grid;place-items:center;position:fixed;inset:0;z-index:10;overflow:hidden;
    --sweep: 1.35s 2.25s cubic-bezier(.45,0,.35,1) both;
  }
  .oceanCurtain{
    position:absolute;inset:0;animation:uncover var(--sweep);
    background:radial-gradient(ellipse at 50% 42%,#0d4051,#071d2d 45%,#030c17 90%);
  }
  .oceanCurtain::before{
    content:"";position:absolute;inset:0;
    background:repeating-linear-gradient(0deg,#02112233 0 1px,transparent 1px 4px),
      radial-gradient(#79e7ee29 1px,transparent 1.3px) center/24px 24px;
    mask-image:radial-gradient(ellipse,#000,transparent 77%);
  }
  .ping,.echo{position:absolute;top:42%;left:50%;translate:-50% -50%}
  .ping,.echo{
    width:min(76vw,55vh,430px);aspect-ratio:1;border-radius:50%;
    border:1px solid #5bf8ec;box-shadow:0 0 18px #40faff36,inset 0 0 24px #40faff25;
    animation:sonar 1.42s .34s ease-out both;
  }
  .echo{animation-delay:.58s;border-style:dashed}
  .schoolMark{
    position:absolute;top:20%;left:50%;translate:-50% -50%;text-align:center;
    animation:revealDive .38s both;filter:drop-shadow(0 3px #77132c)
  }
  .schoolMark svg{display:block;margin:auto;width:clamp(90px,18vmin,144px);height:auto}
  .schoolMark span{display:block;font:bold 11px monospace;letter-spacing:.36em;padding-left:.36em;margin-top:6px}
  .schoolMark .teamName{
    margin-top:5px;color:#78f6e8;font:700 12px/1.2 monospace;letter-spacing:.14em;
    padding-left:.14em;white-space:nowrap;text-shadow:0 2px #073d52;
  }
  @media(max-height:480px){
    .schoolMark{top:17%}
    .schoolMark svg{width:68px}
    .schoolMark span,.schoolMark .teamName{font-size:9px;margin-top:2px}
  }
  .swimmer{
    position:absolute;top:42%;left:0;width:clamp(54px,14vmin,110px);
    translate:-50% -50%;animation:crossBoard var(--sweep)
  }
  .diveMark{display:block;width:100%;height:auto;filter:drop-shadow(0 0 15px #ff699778);animation:swim 2.25s both}
  .swimmer::before{
    content:"";position:absolute;right:50%;top:-60vh;width:26px;height:120vh;
    background:linear-gradient(90deg,transparent,#39f5e766 87%,#aafffb);
    animation:foam 1.35s 2.25s both;
  }
  .swimmer i{
    position:absolute;right:90%;top:var(--lane);height:4px;width:var(--trail);
    background:linear-gradient(90deg,transparent,#65fff3);animation:foam 1.08s 2.38s both;
  }
  @keyframes foam{0%,100%{opacity:0}25%,75%{opacity:.9}}
  @keyframes uncover{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 0 0 120%)}}
  @keyframes crossBoard{from{transform:translateX(0)}to{transform:translateX(120vw)}}
  .diveTitle{position:absolute;top:54%;inset-inline:0;text-align:center;animation:revealDive .65s .55s both}
  .diveTitle b{
    display:block;font:900 clamp(30px,9vw,68px)/1 monospace;letter-spacing:.12em;padding-left:.12em;
    color:#efffff;text-shadow:0 4px #167486,0 7px #06202d;
  }
  .diveTitle span{display:block;margin-top:18px;padding-left:.22em;color:#66f3df;font:700 12px monospace;letter-spacing:.22em}
  .bubble{
    position:absolute;left:var(--x);top:var(--y);width:var(--size);aspect-ratio:1;
    border:1px solid #8af8f0aa;border-radius:50%;box-shadow:inset 1px 2px 1px #baffff80;
    animation:rise 2.4s var(--delay) linear both;
  }
  @keyframes rise{from{transform:translate(0,24vh);opacity:0}30%{opacity:.8}to{transform:translate(16px,-32vh);opacity:0}}
  @keyframes swim{
    0%{transform:translate(110vw,-12vh) rotate(15deg)}
    30%{transform:translate(50vw,0) rotate(-7deg)}
    65%{transform:translate(50vw,-1vh) rotate(4deg)}
    86%{transform:translate(-18vw,3vh)}
    100%{transform:translate(0,0) scaleX(-1)}
  }
  @keyframes sonar{from{transform:scale(.12);opacity:.95}to{transform:scale(1.65);opacity:0}}
  @keyframes revealDive{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
}

#leagueNav{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:5px}
#leagueNav button{padding:11px 0;min-height:43px}
#leaguePanel .row{flex-wrap:wrap}
#leaguePanel select{max-width:100%}
#leaguePanel article small,.healthLine small{display:block}
.prizes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.prizes article{border-top:2px solid #318883;overflow-wrap:anywhere}
.prizes article:first-child{border-color:#e4b161}
.prizes article strong{color:#ffcf7b;font:700 23px monospace;margin:6px 0 12px}
.prizes button{margin-bottom:7px;padding:6px 8px;color:#fff;max-width:100%;overflow-wrap:anywhere}
.ceremony{margin:12px 0 18px;display:grid;grid-template-columns:repeat(3,1fr);align-items:end;gap:4px;background:radial-gradient(ellipse at bottom,#1d575c,transparent 70%);padding:16px 8px 0;text-align:center;border-bottom:2px solid #57daca}
.ceremony div{min-width:0;overflow-wrap:anywhere}
.ceremony b{display:block;font-size:clamp(13px,2vw,19px)}
.ceremony strong{display:grid;place-items:center;margin-top:6px;height:var(--rise);font:bold 26px monospace;color:var(--medal);border-top:6px solid;background:linear-gradient(color-mix(in srgb,var(--medal) 19%,#0c1f32),#08192a)}
@media(prefers-reduced-motion:no-preference){.ceremony div{animation:medalRise .65s ease-out both}.ceremony div:nth-child(2){animation-delay:.35s}.ceremony div:first-child{animation-delay:.17s}}
@keyframes medalRise{from{translate:0 16px;opacity:0}to{translate:0 0;opacity:1}}
#profile .evolution{background:radial-gradient(ellipse at top right,#186060,transparent 80%),#0b2335;padding:14px;border-radius:10px;margin-top:16px}
#profile .evolution h3{margin:6px 0;color:#ffcf7b}
.stageBar{display:flex;gap:4px;margin:10px 0}.stageBar span{flex:1;background:#203f50;height:6px;border-radius:2px}.stageBar .lit{background:#53ebd3}
.formStats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:12px 0;font:12px monospace}
.formStats div{background:#102b3f;border-radius:8px;padding:12px;overflow-wrap:anywhere}
.formStats b{display:block;font-size:22px;color:#57ebd7;margin-top:5px}
.fold{margin-top:12px;border:1px solid #26465a;background:linear-gradient(110deg,#102b40,#091d2d);border-radius:12px}
.fold summary{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;font-weight:650;padding:14px 16px;list-style:none}
.fold summary::-webkit-details-marker{display:none}
.fold summary:after{content:"+";color:#52e4d5;font:24px monospace}
.fold[open] summary:after{content:"−"}
.fold summary small{display:block;margin-top:4px;letter-spacing:0}
.foldBody{padding:0 16px 16px}
.foldBody .row{flex-wrap:wrap}
#miniBars{margin-left:auto;width:clamp(64px,21vw,146px);flex-shrink:0}
#miniBars svg{display:block;width:100%;height:36px}
#pick{font-size:16px;max-width:100%}
@media(max-width:420px){.fold summary{padding:13px 10px;font-size:14px}.fold summary small{font-size:11px}.foldBody{padding:0 10px 12px}}
#questionChart{padding:0 16px 15px}
#questionChart select{font-size:16px}
.difficulty,.healthLine{display:flex;align-items:center;gap:10px;border-bottom:1px solid #20384a;padding:10px 0}
.difficulty div{flex:1;background:#142d44;border-radius:5px}
.difficulty i{display:block;height:9px;background:linear-gradient(90deg,#2db4cf,#62ead7);border-radius:5px}
.difficulty strong{font:15px monospace;min-width:48px;text-align:right}
.healthLine span{flex:1;min-width:0;overflow-wrap:anywhere}
.healthLine b{font:600 13px monospace}
#profile summary{cursor:pointer}
#profile .formStats+details small{display:block;padding:8px 0}
@media(max-width:900px){#leagueNav{grid-template-columns:repeat(4,minmax(0,1fr))}.prizes{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:550px){
 main{padding:12px}section{padding:12px}
 #leagueNav{gap:4px;background:#06111ef5;padding:6px 0}
 #leagueNav button{font-size:clamp(11px,3.1vw,13px);min-height:40px;padding:7px 0}
 #leaguePanel{margin-top:8px}#leaguePanel .standing{min-height:60px}
 #leaguePanel select,.trenchTools select,#opponent,#pick,#sort{font-size:16px;max-width:100%}
 .prizes{gap:7px}.prizes article{padding:10px}.prizes article strong{font-size:18px}
 .prizes button,.syncControls button,#replay,#motion,#grow{min-height:40px}
 .healthLine b{font-size:12px}
 #profileBody{padding:12px}#profile .metrics div{min-width:0;padding:8px 6px;overflow-wrap:anywhere}
 #profile .metrics small{font-size:10px}#profile .metrics b{font-size:17px}
 #profile table{font-size:12px}#profile th{font-size:10px}
 #profile #duel .row{gap:8px}
 #terrain{height:clamp(270px,85vw,370px)}
 #stats article{min-width:0;overflow-wrap:anywhere}
 .trenchTools{grid-template-columns:1fr 1fr}.trenchTools label:first-child{grid-column:1/-1}
 .trenchTools.sliders label:first-child{grid-column:auto}
}
@media(max-width:350px){.prizes{grid-template-columns:1fr}#profile .metrics{grid-template-columns:1fr 1fr}}
#leaguePanel:has(.hud){padding:clamp(10px,2.6vw,26px);border:1px solid #24647a;background:radial-gradient(ellipse at 16% 40%,#06314888,transparent 57%),linear-gradient(#28608016 1px,transparent 1px) 0 0/26px 26px,linear-gradient(90deg,#28608016 1px,transparent 1px) 0 0/26px 26px,#041322;box-shadow:inset 0 0 30px #08789b20}
.hud{font-variant-numeric:tabular-nums;color:#e0faff}
.hudHead,.hudFoot,.channelLog,.pulseTitle,.ruler{display:flex;align-items:center;justify-content:space-between;gap:8px}
.hudHead,.hudFoot{flex-wrap:wrap}
.hudHead span,.hudLabel,.pulseTitle,.ruler{font:600 11px/1.5 monospace;letter-spacing:1.6px;text-transform:uppercase;color:#6de9ff}
.hudHead span{color:#ffbf76;font-size:10px}
.hudHead h2{font:700 clamp(18px,3vw,29px)/1.2 system-ui;margin:4px 0;letter-spacing:1px;text-transform:uppercase;color:#eafcff;text-shadow:0 0 16px #30cfff77}
.hud button{background:#06293b;border:1px solid #3989a2;color:#94f6ff;border-radius:4px;padding:10px;font-size:13px}
.hud button:hover,.hud button:focus-visible{color:white;background:#12536b;box-shadow:0 0 14px #35ecff30}
.hudGrid{display:grid;grid-template-columns:1fr 1.08fr;gap:16px;margin:18px 0}
.hud .core,#healthLog{min-width:0;padding:clamp(12px,2vw,22px);background:linear-gradient(#60deff,#60deff) left top/34px 2px no-repeat,linear-gradient(#60deff,#60deff) right bottom/34px 2px no-repeat,#031725bb;border:1px solid #1e5165}
.hud .core{display:flex;align-items:center;justify-content:space-between;flex-direction:column;text-align:center}
.hud small{display:block;color:#9dbdcd;font:12px/1.5 monospace}
.reactor{position:relative;width:min(100%,352px);margin:12px auto;display:grid;place-items:center;background:radial-gradient(circle,#0a283d 27%,#02ceff35 36%,#0085c122 51%,transparent 69%)}
.reactor svg{display:block;width:100%;filter:drop-shadow(0 0 3px #29eaff55)}
.reactor>div{position:absolute;display:grid;gap:4px}
.reactor strong{font:700 clamp(24px,6vw,39px)/1 system-ui;color:white;letter-spacing:-1px;text-shadow:0 0 15px #4deaff99}
.reactor span{font:600 13px monospace;color:#84edff}
.powerArc{filter:drop-shadow(0 0 5px #36eaff)}
@media(prefers-reduced-motion:no-preference){.reactor .rotor{transform-origin:150px 150px;animation:spinHud 48s linear infinite}}
@keyframes spinHud{to{transform:rotate(360deg)}}
.readouts{width:100%;display:grid;grid-template-columns:repeat(3,1fr);margin:8px 0 16px;border-block:1px solid #225064;padding:12px 0}
.readouts b{font:600 21px monospace;color:#92f6ff}
.readouts div+div{border-left:1px solid #225064}
.channelLog{--tone:#86e1ff;position:relative;font:600 14px/1.5 system-ui;padding:10px 0 10px 15px;border-bottom:1px solid #194053}
.channelLog:before{content:"";position:absolute;left:0;width:4px;height:18px;background:var(--tone);box-shadow:0 0 8px var(--tone)}
.channelLog>div:last-child{text-align:right}
.channelLog b{color:var(--tone)}
.channelLog.ok{--tone:#5bf9ca}.channelLog.safe{--tone:#ffbe6d}.channelLog.alert{--tone:#ff8393}.channelLog.dim{--tone:#99afbf}
.pulseTitle{margin:16px 0 8px}.pulseTitle b{color:#ffbe6d}
.signal{display:flex;align-items:end;gap:4px;height:40px;background:repeating-linear-gradient(#367da033 0 1px,transparent 1px 13px)}
.signal i{flex:1;background:linear-gradient(#9ffaff,#0880b3);box-shadow:0 0 5px #02bdff66}
.ruler{color:#8cb2c6;font-size:10px;margin-top:4px}
.hudFoot small{flex:1 1 300px;max-width:540px}
@media(max-width:760px){.hudGrid{grid-template-columns:1fr;gap:12px;margin:12px 0}.reactor{max-width:266px}.hudHead button{font-size:12px;padding:9px 7px}.channelLog{font-size:13px;padding-left:11px}.hud small{font-size:11px}.hudHead span{letter-spacing:1px}}
#forecast{border:1px solid #22546c;border-radius:14px;padding:clamp(12px,3vw,24px);background:radial-gradient(ellipse at 10% 0,#0d3847,transparent 65%),#051725;margin:16px auto 24px;font-variant-numeric:tabular-nums}
#forecast small{font-size:13px;line-height:1.45;color:#aac3d6}
.mcCaption{font:700 12px/1.6 monospace;letter-spacing:1.4px;text-transform:uppercase;color:#7deaff;margin:0 0 6px}
.mcSides{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:10px;text-align:center;margin:14px 0 8px}
.mc0,#mcPick0{color:#52f6ec}.mc1,#mcPick1{color:#ffb764}
#forecast select{width:100%;min-width:0;border:1px solid currentColor;background:#071c2d;padding:10px 6px;font-size:16px;text-align:center}
.mcSides strong{font:700 clamp(23px,6vw,38px)/1.15 system-ui;display:block}
.mcSplit{display:flex;height:7px;overflow:hidden;border-radius:8px;margin:14px 0 24px}
#mcResult svg{width:100%;max-width:630px;display:block;margin:auto}
#mcResult text{fill:#acc7da;font:14px monospace}
.mcLegend,.mcPlay{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;justify-content:center;font:600 13px monospace;margin:5px 0 12px}
.mcPlay{justify-content:space-between;border-top:1px solid #22546c;padding-top:14px;margin:16px 0 0}
#mcReplay{background:#55e8df;color:#041c2e;padding:10px 14px}
#mcSeek{display:block;width:100%;height:30px;margin:5px 0;accent-color:#5af6e5}
.mcDone{padding:16px;color:#cdeaff;text-align:center}
.mcOverlay{margin:10px 0 14px}.mcOverlay button{font-size:13px;padding:9px 10px}
.mcExampleText{font:13px/1.6 monospace;color:#9acada;text-align:center;margin:8px auto;padding:8px;border-block:1px solid #25546a}
.mcExampleText b{color:#edfbff}
#forecast [hidden]{display:none}
#mcModes{margin:12px 0 20px;display:grid;grid-template-columns:1fr 1fr}
#mcModes button{padding:10px 3px;font-size:14px}
#mcKeys{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 0}
#mcKeys button{font:600 13px system-ui;color:var(--ink);padding:8px 10px;border-radius:18px;background:#0d2637;border:1px solid #294457}
#mcKeys button:before{content:"";display:inline-block;width:7px;height:7px;background:currentColor;border-radius:50%;margin-right:6px}
#mcKeys button[aria-pressed=true]{background:var(--ink);color:#041727;border-color:var(--ink)}
.mcSummary{text-align:center;color:#b4d2e2;font:13px/1.5 monospace;min-height:40px;margin:6px auto}
@media(prefers-reduced-motion:no-preference){#forecast~.standing i{transition:width .1s linear}}
/* Sunlit surface to deep water. Keep the moving layers separate from the data. */
body{background:#020b19;isolation:isolate;color:#e9faff;min-height:100vh}
#sea{position:fixed;inset:0;overflow:hidden;z-index:-1;pointer-events:none;background:radial-gradient(ellipse at 60% 105%,#10234a,transparent 65%),linear-gradient(#061327,#020915)}
#sunlit{position:absolute;inset:0;background:radial-gradient(ellipse 85% 55% at 25% -10%,#137081 0%,#0b384c 42%,transparent 90%),linear-gradient(150deg,#092539,#06172b 60%,#041329)}
#shafts{position:absolute;inset:-20% -25%;background:repeating-linear-gradient(112deg,#9dfff900 0% 8%,#91fffc0c 10%,#91fffc05 12%,transparent 13% 18%,#99ffff08 20%,transparent 26%);mask-image:linear-gradient(black,transparent 82%)}
#plankton i{position:absolute;bottom:-12px;border-radius:50%;background:#b3fff8;box-shadow:0 0 7px #72efff;opacity:0}
#halo{position:fixed;top:0;left:0;width:400px;height:400px;background:radial-gradient(circle,#56faff12,transparent 70%);opacity:0;transition:opacity .45s}
#diveIntro.play{z-index:100}
main>header{padding:0 0 14px;gap:10px;flex-wrap:wrap;border-color:#91faff2b}
main>header>b{display:flex;align-items:center;color:#ecffff;letter-spacing:2px;text-shadow:0 0 24px #88fafd44}
main>header>b svg{filter:drop-shadow(0 0 9px #ff73995e)}
#identity{display:flex;align-items:center;gap:6px;margin-right:auto}
#pin{font:600 14px system-ui;max-width:170px;background:#051a2bb3;border-color:#78e0e94d;border-radius:22px;padding:8px 10px}
#pin.chosen{border-color:#59dfcd;color:#75fae6}
#touchMode{border-radius:22px;font-size:12px;padding:9px}
#touchMode[aria-pressed=true]{color:#74f5df;border-color:#74f5df}
#personal{display:flex;align-items:center;justify-content:space-between;margin-top:12px;border:1px solid #5aefe353;border-radius:14px;background:linear-gradient(110deg,#124954cc,#0a1c30cc);padding:11px 14px;gap:10px}
#personal[hidden]{display:none}
#personal span{display:block;font:600 14px/1.5 system-ui;color:#a1fff0;overflow-wrap:anywhere}
#personal button{flex:none;background:#0e3747;border-color:#64e6da57}
#personal small{color:#c8e0eb;display:block}
#leagueNav,.tabs{position:relative;isolation:isolate;background:#041526a6;border:1px solid #82e5f12e;padding:5px;border-radius:15px;gap:3px}
#leagueNav button,.tabs button{border:0;border-radius:10px;color:#b8d1df;background:transparent;position:relative}
#leagueNav button:hover,.tabs button:hover{background:#b2fbff0c;color:white}
#leagueNav button[aria-pressed=true],.tabs button[aria-pressed=true]{color:#012732;background:#5beed9}
#leagueNav.tracked button[aria-pressed=true],.tabs.tracked button[aria-pressed=true]{background:transparent}
.tracked::before{content:"";z-index:-1;position:absolute;top:0;left:0;pointer-events:none;width:var(--nav-w);height:var(--nav-h);transform:translate(var(--nav-x),var(--nav-y));background:linear-gradient(115deg,#86fff0,#42d6d3);border-radius:10px;box-shadow:0 3px 22px #42e3d331,inset 0 1px #ddffff9c}
#stats article,.fold,main section:not(:has(.hud)){border:1px solid #89d3e129;background:linear-gradient(128deg,#102c40db,#08182ce8);border-radius:18px;box-shadow:inset 0 1px #c4fcff0b,0 12px 32px #00071433}
#stats article{position:relative;overflow:hidden;background:linear-gradient(122deg,#143c50ce,#071e33e6);padding:17px}
#stats article:before{content:"";position:absolute;top:0;left:16px;width:34px;height:2px;background:var(--stat,#54f4dc);box-shadow:0 0 15px var(--stat,#54f4dc)}
#stats article:nth-child(2){--stat:#71caff}#stats article:nth-child(3){--stat:#be9bff}#stats article:nth-child(4){--stat:#ffcb77}
#stats article strong,.metrics b,.standing strong,.mcSides strong,.readouts b{font-variant-numeric:tabular-nums}
#stats .micro{color:#acccdb}
#stats strong{letter-spacing:-.035em}
#stats article:last-child strong{color:#ffda95}
#stats small{display:block;overflow-wrap:anywhere}
.fold summary{border-radius:inherit}
.fold summary:after{display:grid;place-items:center;width:28px;height:28px;line-height:1;background:#4cd6d912;border-radius:50%;flex-shrink:0}
.fold[open]{border-color:#53e3dd63}
main h1,main h2{letter-spacing:-.035em}
#pool,.standing,#tank{border-radius:12px}
.standing{background:linear-gradient(110deg,#12334ab8,#081b2fc9);border-color:#8dd9e624}
.lane.isMine,.standing.isMine,.level.isMine{box-shadow:inset 3px 0 #69f9e2,inset 0 0 0 1px #65f8eb72;background:linear-gradient(95deg,#12545c,#0c2438)}
.level.isMine{border-radius:9px}
.level.isMine .fish span,.lane.isMine b,.standing.isMine b{color:#8bffef}
.level.isMine .fish svg{filter:drop-shadow(0 0 7px #50fff4)}
.lane,.level,.standing{scroll-margin-block:16px}
#clock,#timeline{accent-color:#52e6d7;cursor:pointer}
#refresh:disabled{background:linear-gradient(105deg,#0b374a 30%,#1f6374 50%,#0b374a 70%);background-size:200% 100%}
#profile,#audit{background:linear-gradient(155deg,#103345fa,#081a2c 36%);border-color:#70e6fc55;box-shadow:0 25px 100px #01051099,inset 0 1px #b4fbff24}
#profile header,#audit header{background:#0b2437ed}
#profile header{z-index:3}
#profile .metrics div{background:#0a1e32ab;border-color:#7bd8e337}
#profile .metrics b{font-variant-numeric:tabular-nums}
.ceremony{isolation:isolate;position:relative;overflow:hidden;border-radius:14px 14px 0 0;padding-top:40px;background:radial-gradient(ellipse at 50% 115%,#23647077,transparent 75%),#06192a}
.ceremony div:not(:empty){position:relative}
.ceremony div:not(:empty):before{content:"";position:absolute;inset:-80px -12px 0;pointer-events:none;clip-path:polygon(44% 0,56% 0,100% 100%,0 100%);background:linear-gradient(transparent,color-mix(in srgb,var(--medal) 15%,transparent));z-index:-1}
.ceremony div:nth-child(2):not(:empty):after{content:"♛";position:absolute;top:-35px;left:50%;transform:translateX(-50%);font:26px system-ui;color:#ffdb78;text-shadow:0 0 16px #ffcc56b0}
.ceremony strong{color:#041524;text-shadow:0 1px #fffd;background:radial-gradient(circle,var(--medal) 0 16px,#152c3f 17px,transparent 19px),linear-gradient(color-mix(in srgb,var(--medal) 25%,#0c1f32),#08192a);border-color:var(--medal)}
.ceremony div:last-child strong{font-size:19px;background:radial-gradient(circle,var(--medal) 0 12px,transparent 13px),#142637}
.spark{position:absolute;top:0;left:var(--sx);height:5px;width:3px;background:var(--spec);pointer-events:none;opacity:0}
#plot svg,#mcResult svg,#profile svg.historyChart{touch-action:pan-y;cursor:crosshair}
#mcResult svg:focus-visible,#plot svg:focus-visible,.historyChart:focus-visible{outline:1px solid #8cffeb;outline-offset:4px}
.traceBox{position:relative;isolation:isolate}
.traceBox .traceTip{position:absolute;top:0;z-index:2;pointer-events:none;max-width:96%;width:max-content;padding:7px 10px;white-space:pre-line;background:#041725f7;border:1px solid #5ddfd0aa;box-shadow:0 6px 20px #010c19b0;border-radius:9px;color:#d7ffff;font:600 12px/1.5 monospace}
.traceBox .traceTip:before{content:"";position:absolute;top:100%;left:var(--pointer);height:var(--height);border-left:1px dashed #85f6ed9e}
#mcResult .mcExample{filter:drop-shadow(0 0 2px currentColor)}
#mcResult [data-curve$="-2"]{filter:drop-shadow(0 0 2px currentColor)}
#mcResult .mcMoving{opacity:0;pointer-events:none;filter:drop-shadow(0 0 4px currentColor)}
#tank.resting *,body.sleeping #tank *,body.sleeping #sea *,body.sleeping .rotor,body:has(dialog[open]) #tank *,body:has(dialog[open]) #sea *{animation-play-state:paused!important}
@media(min-width:801px) and (prefers-reduced-motion:no-preference){
 body:not(.compact) :is(#leagueNav,#stats article,.fold:not([open]),#identity select){backdrop-filter:blur(12px)}
}
@media(max-width:900px){
 #leagueNav{grid-template-columns:repeat(4,minmax(0,1fr))}
 main>header{justify-content:space-between}
 #identity{margin-right:0}
 .syncControls{width:100%;flex-flow:row wrap;align-items:center;justify-content:space-between;gap:6px}
 .syncControls small{width:auto;flex:1 0 120px}
 #pin{font-size:16px;max-width:42vw;min-height:40px;padding:6px 10px}
 #stats article{padding:14px 12px}
 #mcResult [data-curve$="-2"],#mcResult .mcMoving{filter:none}
}
@media(max-width:550px){
 #leagueNav{padding:4px;gap:2px}
 #leagueNav button{font-size:clamp(10px,3vw,13px);letter-spacing:-.2px}
 .tabs button{padding-inline:3px;min-height:38px}
 #identity{gap:4px}
 .syncControls button{padding:8px 10px}
 main>header>b{font-size:17px;letter-spacing:1px}
 main>header>b svg{width:29px}
 #personal{padding:10px;gap:6px}
 #personal small{font-size:11px}
 #stats article{border-radius:14px}
 .top{margin:20px 0 14px}
 #leaguePanel{padding:12px}
}
@media(max-width:360px){.syncControls small{flex-basis:100%}#pin{max-width:40vw}#leagueNav button{font-size:10px}}
@media(prefers-reduced-motion:no-preference){
 .tracked::before{transition:transform .36s cubic-bezier(.21,.83,.24,1),width .3s,height .3s}
 button:not(.lane,.fish){transition:color .2s,border-color .2s,background-color .2s,box-shadow .24s}
 button:not(.lane,.fish):active{scale:.975}
 #shafts{animation:driftLight 22s ease-in-out infinite alternate}
 #plankton i{animation:floatSpeck var(--life) linear var(--lag) infinite}
 #refresh:disabled{animation:findScores 1.45s linear infinite}
 .fold[open]>.foldBody,.fold[open]>#questionChart,dialog[open]::backdrop{animation:fadeUp .32s ease-out}
 .difficulty i,.standing i{transform-origin:left;animation:fillLine .64s cubic-bezier(.2,.7,.25,1) both}
 #mcResult.stepping .mcMoving{display:none}
 .spark{animation:glint 1.4s var(--lag) ease-out both}
 .ceremony div:not(:empty):before{animation:lit 1s .16s ease-out both}
 #plot svg,.historyChart,#mcResult:not(.stepping) svg{animation:drawPlot .7s cubic-bezier(.2,.7,.3,1) both}
 #mcResult:not(.stepping) path[data-curve]:not([fill="none"]){animation:veil .95s both}
 #mcResult .mcMoving{animation:runGlow 1.25s ease-out both;stroke-dasharray:1;stroke-dashoffset:1}
 @keyframes runGlow{0%{opacity:0;stroke-dashoffset:1}38%{opacity:.55}70%{stroke-dashoffset:0;opacity:.38}100%{stroke-dashoffset:0;opacity:0}}
 #mcResult .mcSplit i{transform-origin:left;animation:fillLine .5s both}
 #mcResult.stepping .mcSplit i{animation:none}
 .oceanCurtain:after{content:"";position:absolute;top:42%;left:50%;width:min(90vw,72vh,600px);aspect-ratio:1;translate:-50% -50%;border-radius:50%;background:conic-gradient(transparent 70%,#36fbe709 85%,#49fff344 99%,#a6fffc9e);mask-image:radial-gradient(transparent 28%,black 45%,transparent 70%);animation:sonarScan 2.3s both linear}
 .diveTitle,.schoolMark{z-index:1}
 @keyframes sonarScan{0%{opacity:0;transform:rotate(-30deg)}15%,75%{opacity:1}100%{opacity:0;transform:rotate(420deg)}}
 @keyframes driftLight{from{transform:translate3d(-5%,0,0) skew(-6deg)}to{transform:translate3d(7%,0,0) skew(3deg)}}
 @keyframes floatSpeck{0%{transform:translate3d(0,0,0);opacity:0}20%,75%{opacity:.42}100%{transform:translate3d(25px,-108vh,0);opacity:0}}
 @keyframes findScores{to{background-position:-200% 0}}
 @keyframes fillLine{from{transform:scaleX(.03)}to{transform:scaleX(1)}}
 @keyframes fadeUp{from{opacity:0}to{opacity:1}}
 @keyframes lit{from{opacity:.1;transform:scaleX(.1)}to{opacity:1;transform:scaleX(1)}}
 @keyframes drawPlot{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
 @keyframes veil{from{opacity:0}}
 @keyframes glint{0%{transform:translateY(-5px);opacity:0}32%{opacity:.95}100%{transform:translate(12px,108px) rotate(260deg);opacity:0}}
}
@media(prefers-reduced-motion:reduce){#tank *{animation-play-state:paused!important}.tracked::before{transition:none}#halo{display:none}}
</style>
<div id="sea" aria-hidden="true"><div id="sunlit"><div id="shafts"></div></div><div id="plankton"></div><div id="halo"></div></div>
<div id="diveIntro" aria-hidden="true">
  <div class="oceanCurtain">
  <div class="schoolMark">
    <svg viewBox="-1 -1 27 9" fill="#ff334f" stroke="#fff" stroke-width=".38" shape-rendering="crispEdges">
      <path d="M0 7V0h2v1h1v1h1V1h1V0h2v7H5V3H4v2H3V3H2v4z
        M9 0h4v2h-3v1h3v1h1v2h-1v1H8V5h4V4H9V3H8V1h1z
        M16 0h3v1h1v5h-1v1h-3V6h-1V1h1z M17 2v3h1V2z
        M21 0h4v2h-2v1h2v1h-2v1h2v2h-4z" fill-rule="evenodd"/>
    </svg><span>RAIDERS</span>
    <span class="teamName">SWIM &amp; DIVE</span>
  </div>
  <i class="ping"></i><i class="echo"></i>
  ${Array.from({length:32}, (_,i) =>
    '<i class="bubble" style="--x:' + ((i*37)%100) + '%;--y:' + ((i*61)%105) +
    '%;--size:' + (3+i%7) + 'px;--delay:-' + (i%11)/10 + 's"></i>'
  ).join('')}
  <div class="diveTitle"><b>KRILLION</b><span>DAILY DIVE · #${puzzleNumber(data.today)}</span></div>
  </div>
  <div class="swimmer">
    <i style="--lane:22%;--trail:14vw"></i><i style="--lane:48%;--trail:22vw"></i><i style="--lane:75%;--trail:10vw"></i>
    ${shrimp.replace('<svg ', '<svg class="diveMark" ')}
  </div>
</div>
<script type="module">
const intro = document.getElementById('diveIntro');
function playIntro() {
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return false;
  try {
    if (sessionStorage.getItem('krillion.dive.v4')) return false;
    sessionStorage.setItem('krillion.dive.v4','1');
  } catch { /* The intro also works when storage is disabled. */ }
  return true;
}
if (playIntro()) {
  const finish = () => {
    intro.remove();
    document.removeEventListener('keydown',finish);
  };
  intro.addEventListener('click',finish);
  document.addEventListener('keydown',finish);
  intro.classList.add('play');
  setTimeout(finish,3650);
} else intro.remove();
</script>
<main>
<header><b>${shrimp}KRILLION</b><div id="identity"><select id="pin" aria-label="My swimmer, remembered on this device" title="Remember a swimmer on this device"><option value="">My swimmer</option></select><button id="touchMode" aria-pressed="false" hidden>Haptics</button></div><div class="syncControls"><small id="sync"></small><button id="openAudit" aria-haspopup="dialog">Audit</button><button id="refresh" type="button">Force update</button></div></header>
<p id="refreshStatus" role="status" class="refreshStatus"></p>
<div id="leagueNav" role="group" aria-label="League views"><button>Dashboard</button><button>Rankings</button><button>Players</button><button>Records</button><button>Odds</button><button>Seasons</button><button>Awards</button><button>System</button></div>
<section id="leaguePanel" hidden></section>
<div id="homeBoard">
<div class="top"><div><div class="micro teal" id="date"></div><h1>Group dashboard</h1></div><nav class="tabs" aria-label="Score range"><button>Today</button><button>This week</button><button>All time</button></nav></div>
<div class="stats" id="stats"></div>
<div id="personal" hidden><div><span id="personalName"></span><small id="personalScore"></small></div><button id="personalOpen" aria-haspopup="dialog">My profile ↗</button></div>
<details class="fold" id="distribution">
 <summary><span>Score distribution<small id="meanPreview"></small></span><span id="miniBars" aria-hidden="true"></span></summary>
 <div class="foldBody"><div class="row"><small id="sample"></small><select id="pick" aria-label="Highlight player"></select></div>
 <div id="plot" class="plot"></div><div class="legend" id="legend"></div><div id="detail" class="detail"></div></div>
</details>
<details class="fold" id="questions">
 <summary><span>Question difficulty<small id="questionPreview"></small></span></summary>
 <div id="questionChart"></div>
</details>
<section><div class="row"><div><h2>Championship race</h2><small id="lap"></small></div><button id="replay">▶ Replay</button></div>
<input type="range" id="clock" aria-label="Race timeline" min="0" step="0.001">
<div id="pool"></div><small>Lanes move with the standings. Tied swimmers share a rank. Tap a lane for stats.</small></section>
<section><div class="row"><div><h2>Krill aquarium</h2><small>Rank and size by total points · Color by average · ♛ Weekly lead</small></div><button id="motion">Pause</button></div>
<div id="tank"></div><div class="legend" id="scale"></div><small>Tap a swimmer for stats. Creatures evolve at 2, 4, 6 and 8 qualifying badges. Status shows today’s activity.</small></section>
<details class="fold" id="depths">
<summary><span>The Trench<small>Explore score history in 3D</small></span></summary>
<div class="foldBody">
<div class="trenchTools">
<label>Landscape<select id="land"><option value="dist">Score distribution</option><option value="rare">Rarity</option><option value="players">Players</option><option value="rank">Rankings</option></select></label>
<label>Smoothing<select id="blurLevel"><option>Raw</option><option>Light</option><option selected>Medium</option><option>Heavy</option></select></label>
<label>Camera<select id="viewAngle"><option>Free rotation</option><option>Overhead</option><option>Side profile</option></select></label>
<label id="personTool" hidden>Highlight<select id="focusFish"></select></label>
</div>
<small id="axisInfo"></small>
<canvas id="terrain" aria-label="Score history"></canvas>
<div id="spectrum"><span id="low"></span><i></i><span id="high"></span></div>
<div class="trenchTools sliders">
<label>Rotation<input type="range" id="bearing" min="-72" max="72" value="26"></label>
<label>Tilt<input type="range" id="tilt" min="10" max="82" value="35"></label>
<label>Zoom<input type="range" id="zoom" min="65" max="180" value="100"></label>
</div>
<div class="row"><button id="grow">▶ Replay</button><input type="range" id="timeline" min="1" value="1" aria-label="Puzzle history"><b class="teal" id="through"></b></div>
<div class="row"><small id="readout" role="status"></small><div><button id="older">← Older</button> <button id="newer">Newer →</button></div></div>
</div></details>
</div><footer>Central time · History since Dec 11, 2026. The dashboard checks saved scores every minute while open. My swimmer is saved on this device. Scores count toward the puzzle’s date. Early posts appear on that date after sync. Roster updates when Teams syncs. A scoreless stretch of three full days counts as asleep. These estimates don’t show live Teams or reminder delivery status.</footer>
</main>
<dialog id="audit" aria-labelledby="auditHeading">
<header><div><h2 id="auditHeading">Audit log</h2><small>Central time · Last 500 events within 30 days</small></div>
<button id="closeAudit" aria-label="Close audit">×</button></header>
<div class="auditTools"><select id="auditFilter" aria-label="Event type"><option>All events</option><option>Force update</option><option>Nightly sync</option><option>Reminders</option><option>Daily recap</option><option value="Weekly podium">Weekly podium 🏆</option><option>Group chat</option><option>Wake listener</option></select><button id="readAudit">Refresh log</button></div>
<small>Completed flow reports show Teams acceptance. Failed or interrupted runs may only appear in Power Automate.</small>
<div id="events" aria-live="polite"></div></dialog>
<dialog id="profile" aria-labelledby="profileName">
<header><div><div class="micro teal">Player profile · All time</div><h2 id="profileName"></h2></div>
<button type="button" id="profileClose" autofocus aria-label="Close profile">×</button></header>
<div id="profileBody"></div>
</dialog><script>
let data=${JSON.stringify(data).replace(/</g,"\\u003c")};
const calendar=${JSON.stringify(seasonCalendar(data.today))};
const $=id=>document.getElementById(id), tabs=[...document.querySelectorAll('nav button')];
const colors=['#a9c3d4','#f28bc5','#3ce1cd','#ff847b','#b9a2fb','#ffc375','#617689'];
const termOn=d=>calendar.find(t=>t.start<=d&&d<=t.end);
function seasonProgress(d){
 const term=termOn(d);
 return term?term.name+' · Day '+(1+days(d,term.start))+'/'+term.length+(term.projected?' (projected)':''):'';
}
const sum=a=>a.reduce((x,y)=>x+y,0),avg=a=>a.length?sum(a)/a.length:null,fmt=x=>x==null?'—':String(Math.round(x*10)/10);
const date=d=>new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const days=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000);
const hasScreen=typeof document!=='undefined'&&typeof document.addEventListener==='function'&&typeof matchMedia==='function';
const compact=hasScreen&&(innerWidth<800||navigator.connection?.saveData||navigator.hardwareConcurrency<=4);
const canMove=()=>hasScreen&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
let pinned=hasScreen?getPreference('swimmer'):'',refreshVersion=0;
let today=data.today, players=data.players;
let range=2,selected=-1;
let activity = [];
function renderEvents() {
 const list = $('events');
 list.textContent = '';
 const filter = $('auditFilter');
 for (const event of activity) {
  if (filter.selectedIndex && event.source !== filter.value) continue;
  const row = document.createElement('div');
  const source = document.createElement('b');
  source.textContent = event.source;
  const time = document.createElement('small');
  time.textContent = new Date(event.occurred).toLocaleString('en-US', {
   timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'
  });
  const description = document.createElement('p');
  description.textContent = event.summary;
  row.append(source,time,description);
  list.append(row);
 }
 if (!list.childElementCount) list.textContent = 'No matching events yet.';
}
async function readEvents() {
 $('readAudit').disabled = true;
 try {
  const response = await fetch('/dashboard/audit',{cache:'no-store'});
  if (!response.ok) throw new Error();
  activity = await response.json();
  renderEvents();
 } catch {
  $('events').textContent = 'Could not load activity. Try again.';
 } finally {
  $('readAudit').disabled = false;
 }
}
$('openAudit').onclick = () => {
 $('audit').showModal();
 $('audit').scrollTop = 0;
 readEvents();
};
$('closeAudit').onclick = () => $('audit').close();
$('auditFilter').onchange = renderEvents;
$('readAudit').onclick = readEvents;

function showSync(){
 $('sync').textContent=data.sync?'Last sync · '+new Date(data.sync).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Chicago'})+' CT':'Last sync unavailable';
}
function loadDashboard() {
 today=data.today;
 players=data.players;
 showSync();
 $('date').textContent=new Date(today).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'})+' · '+seasonProgress(today);
 $('pick').textContent='';
 players.forEach((player,index)=>{
  player.id=index;
  $('pick').add(new Option(player.label,index));
 });
 if(hasScreen)seedPins();
}
loadDashboard();
selected=players.findIndex(p=>p.label===pinned);
$('refresh').onclick=async()=>{
 const button=$('refresh'), status=$('refreshStatus');
 refreshVersion++; button.disabled=true;
 status.textContent='Checking for scores…';
 const waiting=setTimeout(()=>{status.textContent='Still waiting for Teams. Showing saved scores…'},10000);
 try {
  const response=await fetch('/dashboard/refresh',{method:'POST',cache:'no-store'});
  if(!response.ok)throw new Error('Refresh failed');
  const result=await response.json();
  replaceSnapshot(result.data);
  status.textContent={
   synced:result.retried?'Scores updated from Teams after one retry.':'Scores updated from Teams.',
   callbackTimeout:'Power Automate timed out after one retry. Showing saved scores.',
   saved:'Showing the latest saved scores. New posts appear after the scheduled sync.',
   cooldown:'Showing the latest saved scores. Try again in a minute if a score is still missing.',
   invalidCallback:'The Teams callback is missing its signature. Showing saved scores.',
   callbackConnection:'Could not connect to Power Automate. Showing saved scores.',
   callbackHttp:'Power Automate returned HTTP '+result.httpStatus+'. Showing saved scores.',
   invalidSnapshot:'Power Automate returned an invalid score response. Showing saved scores.',
   storageFailed:'Could not save the new scores. Showing saved scores.',
  }[result.status];
 } catch {
  status.textContent='Could not refresh scores. Try again.';
 } finally {
  clearTimeout(waiting);
  button.disabled=false;
 }
};
// League calculations are rebuilt from the public score snapshot, including late posts.
const badges=[
 ['One in a Krillion','Score 450 or more','🦐'],
 ['Dynasty','Win three puzzles in a row','👑'],
 ['Rock Bottom','Finish last three puzzles in a row','⚓'],
 ['Ice Cold','Win by 150 points or more','🧊'],
 ['Untouchable','Win five completed weeks','🏆'],
 ['Class Clown','Collect ten verified clown answers','🤡'],
 ['Sniper','Score exactly 700','🎯'],
 ['Hibernation','Miss seven full days after playing','🌙'],
 ['Back from the Dead','Win after missing at least three days','⚡'],
 ['Heartbreak','Finish second by five points','💔']
];
const shiftDay=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const weekOf=d=>shiftDay(d,-((new Date(d).getUTCDay()+6)%7));
function buildLeague(players,today){
 const rounds=new Map(),seasons=new Map(),weeks=new Map();
 const add=(periods,key,id,score)=>{
  if(!periods.has(key))periods.set(key,new Map());
  const board=periods.get(key);
  board.set(id,(board.get(id)||0)+score);
 };
 const people=players.map(p=>{
  const scores=p.games.map(g=>g[1]),mean=avg(scores);
  const q={id:p.id,label:p.label,games:p.games,total:sum(scores),mean,best:scores.length?Math.max(...scores):null,
   spread:scores.length>1?Math.sqrt(avg(scores.map(v=>(v-mean)**2))):null,
   elo:1500,change:0,duels:0,wins:0,titles:0,margin:0,power:null,form:0,eligible:0,
   winRun:0,lastRun:0,clowns:0,awards:new Map(),opponents:new Map()};
  for(const [day,score,id,,clownPoints=0] of p.games){
   if(!rounds.has(id))rounds.set(id,{id,day,field:[]});
   rounds.get(id).field.push({q,score,clownPoints});
   const term=termOn(day);
   if(term)add(seasons,term.start,p.id,score);
   add(weeks,weekOf(day),p.id,score);
  }
  return q;
 });
 const earned=(q,i,d)=>{if(!q.awards.has(i))q.awards.set(i,d)};
 const games=[...rounds.values()].sort((a,b)=>a.id-b.id);
 for(const {id,day,field} of games){
  field.sort((a,b)=>b.score-a.score);
  const n=field.length,competitive=n>=2;
  if(competitive&&days(today,day)<7)for(const q of people)if(q.games[0]?.[0]<=day)q.eligible++;
  for(const a of field){
   const {q,score}=a;
   const won=competitive&&score===field[0].score;
   const last=competitive&&score===field.at(-1).score&&!won;
   const gap=q.previous?days(day,q.previous):0;
   q.winRun=won?(gap===1?q.winRun:0)+1:0;
   q.lastRun=last?(gap===1?q.lastRun:0)+1:0;
   if(won){q.wins++;q.margin=Math.max(q.margin,score-field[1].score)}
   q.clowns+=a.clownPoints/15;
   if(score>=450)earned(q,0,day);
   if(q.winRun>=3)earned(q,1,day);
   if(q.lastRun>=3)earned(q,2,day);
   if(won&&score-field[1].score>=150)earned(q,3,day);
   if(q.clowns>=10)earned(q,5,day);
   if(score===700)earned(q,6,day);
   if(gap>=8)earned(q,7,shiftDay(q.previous,7));
   if(won&&gap>=4)earned(q,8,day);
   if(competitive&&score===field[1].score&&field[0].score-score===5)earned(q,9,day);
   q.previous=day;
   if(!competitive)continue;
   let delta=0,points=0;
   for(const b of field){
    if(a===b)continue;
    const result=score===b.score ? .5:score>b.score?1:0;
    points+=result;
    delta+=result-1/(1+10**((b.q.elo-q.elo)/400));
    const opp=q.opponents.get(b.q.id)||{id:b.q.id,n:0,gap:0};
    opp.n++;opp.gap+=Math.abs(score-b.score);q.opponents.set(opp.id,opp);
   }
   q.duels++;q.change=32*delta/(n-1);
   if(days(today,day)<7)q.form+=points/(n-1);
  }
  // All opponents must use the same pre-puzzle ratings.
  if(competitive)for(const a of field)a.q.elo+=a.q.change;
 }
 for(const [monday,board] of [...weeks].sort((a,b)=>a[0].localeCompare(b[0]))){
  if(shiftDay(monday,7)>today||board.size<2)continue;
  const top=Math.max(...board.values());
  for(const [id,v] of board)if(v===top){
   people[id].titles++;
   if(people[id].titles===5)earned(people[id],4,shiftDay(monday,6));
  }
 }
 for(const q of people){
  if(q.previous&&days(today,q.previous)>=8)earned(q,7,shiftDay(q.previous,7));
  if(q.eligible)q.power=100*q.form/q.eligible;
  q.rival=[...q.opponents.values()].filter(o=>o.n>=3).sort((a,b)=>a.gap/a.n-b.gap/b.n||b.n-a.n||a.id-b.id)[0];
 }
 return {people,games,seasons,weeks};
}
// Only totals obtainable with seven answers can enter a simulated day.
const forecastScores=(()=>{
 let totals=new Set([0]);
 for(let i=0;i<7;i++)totals=new Set([...totals].flatMap(v=>[0,10,15,30,60,85,100].map(p=>v+p)));
 const valid=[...totals].sort((a,b)=>a-b);
 return Array.from({length:141},(_,i)=>valid.reduce((a,b)=>Math.abs(b-5*i)<Math.abs(a-5*i)?b:a));
})();
function prepareForecast(pool,today){
 // A ten-day half-life applies to recent form and attendance.
 const weight=d=>2**(-days(today,d)/10);
 const shifts=new Map();
 for(const o of pool){
  const played=new Set(o.recent.map(g=>g[0]));
  let attended=1,possible=2;
  for(let i=1;i<=Math.min(27,days(today,o.q.games[0][0]));i++){
   const d=shiftDay(today,-i),w=weight(d);
   possible+=w;
   if(played.has(d))attended+=w;
  }
  o.chance=attended/possible;
  o.mass=sum(o.recent.map(g=>weight(g[0])));
  const mean=sum(o.recent.map(([d,v])=>weight(d)*v))/o.mass;
  // Compare each swimmer to their own baseline to reduce attendance bias.
  for(const [d,v] of o.recent){
   if(!shifts.has(d))shifts.set(d,{total:0,count:0});
   if(o.recent.length<2)continue;
   const a=shifts.get(d);
   a.total+=v-mean;a.count++;
  }
 }
 for(const [d,a] of shifts)shifts.set(d,a.total/(a.count+5));
 const past=[...shifts].filter(([d])=>d<today);
 const center=past.length?avg(past.map(([,v])=>v)):0;
 for(const [d,v] of shifts)shifts.set(d,v-center);
 let squared=0,mass=0;
 for(const o of pool){
  o.form=sum(o.recent.map(([d,v])=>weight(d)*(v-shifts.get(d))))/o.mass;
  o.squared=sum(o.recent.map(([d,v])=>weight(d)*(v-shifts.get(d)-o.form)**2));
  o.df=Math.max(0,o.mass-sum(o.recent.map(([d])=>weight(d)**2))/o.mass);
  squared+=o.squared;mass+=o.df;
 }
 // Four prior observations keep a short history from implying zero uncertainty.
 const variance=(squared+4*60**2)/(mass+4);
 const group=sum(pool.map(o=>o.form*o.mass))/sum(pool.map(o=>o.mass));
 for(const o of pool){
  o.form=(o.form*o.mass+group)/(o.mass+1);
  o.spread=Math.sqrt((o.squared+4*variance)/(o.df+4));
 }
 return {current:shifts.get(today)??null,past:past.length?past.map(([d])=>shifts.get(d)):[0]};
}
// Seeded sampling keeps the forecast stable between refreshes with identical data.
function weeklyOdds(league,today,monday){
 let seed=314159;
 const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const pool=league.people.filter(q=>q.games.length&&days(today,q.previous)<28).sort((a,b)=>a.label.localeCompare(b.label)).map(q=>{
  const recent=q.games.filter(g=>days(today,g[0])<28);
  const played=q.previous===today;
  return {q,score:league.weeks.get(monday)?.get(q.id)??0,samples:recent.map(g=>g[1]),wins:0,
   recent,remaining:6-days(today,monday)+(played?0:1)};
 });
 if(pool.length<2)return [];
 const horizon=7-days(today,monday),difficulty=prepareForecast(pool,today);
 const daily=new Float64Array(horizon+1);
 const normal=()=>Math.sqrt(-2*Math.log(1-random()))*Math.cos(2*Math.PI*random());
 for(const o of pool){
  o.paths=Array.from({length:horizon+1},()=>new Float64Array(3000));
  o.credits=new Float64Array(3001);
 }
 for(let i=0;i<3000;i++){
  for(let j=1;j<=horizon;j++){
   daily[j]=j===1&&difficulty.current!==null?difficulty.current:difficulty.past[Math.floor(random()*difficulty.past.length)];
  }
  let best=-1,ties=0;
  for(const q of pool){
   let v=q.score;
   q.paths[0][i]=v;
   for(let j=1;j<=horizon;j++){
    if(j>horizon-q.remaining&&random()<q.chance){
     const score=q.form+daily[j]+q.spread*normal();
     v+=forecastScores[Math.max(0,Math.min(140,Math.round(score/5)))];
    }
    q.paths[j][i]=v;
   }
   q.sim=v;
   if(v>best){best=v;ties=1}else if(v===best)ties++;
  }
  for(const q of pool){
   if(q.sim===best)q.wins+=1/ties;
   q.credits[i+1]=q.wins;
  }
 }
 return pool.sort((a,b)=>b.wins-a.wins||b.score-a.score);
}
function duelStats(a,b,n){
 const left=a.paths.at(-1),right=b.paths.at(-1);
 let wins=0,losses=0;
 for(let i=0;i<n;i++){
  if(left[i]>right[i])wins++;
  if(left[i]<right[i])losses++;
 }
 return [wins,n-wins-losses,losses];
}
function fanStats(o,n){
 return o.paths.map(values=>{
  const sorted=values.slice(0,n).sort();
  return [.1,.25,.5,.75,.9].map(p=>sorted[Math.round((n-1)*p)]);
 });
}
function mcColor(k){
 return ['#52f6ec','#ffb764','#ba97ff','#ff789f','#77baff','#c6ed6d'][k]||'hsl('+Math.round(k*137.508%360)+' 86% '+(k%2?74:62)+'%)';
}
// Keep the control points ordered across quantiles and within each day's endpoints.
function fanCurve(s,j,x,y,reverse=false){
 const v=s.map(p=>p[j]);
 const slope=v.map((p,i)=>{
  if(!i||i===v.length-1)return 0;
  // Use the same tangent on both sides and keep adjacent bands from crossing.
  return Math.min(...s[i].map((q,k)=>Math.min(q-s[i-1][k],s[i+1][k]-q)+3*Math.abs(p-q)));
 });
 const point=(i,value)=>x(i).toFixed(2)+' '+y(value).toFixed(2);
 const dir=reverse?-1:1;
 let i=reverse?v.length-1:0,d=(reverse?'L':'M')+point(i,v[i]);
 for(;i+dir>=0&&i+dir<v.length;i+=dir){
  const k=i+dir;
  const control=(t,sign)=>point(t+sign/3,v[t]+sign*slope[t]/3);
  d+='C'+control(i,dir)+' '+control(k,-dir)+' '+point(k,v[k]);
 }
 return d;
}
function fanChart(pool,fans,focus=-1,duel=false,run=-1,n=3000){
 const start=pool.some(o=>o.remaining===o.paths.length-1)?0:1;
 const series=fans.map(s=>[s[0],...s.slice(1+start)]);
 const last=series[0].length-1;
 if(!last)return '<div class="mcDone">Sunday scores are in. Final totals are fixed.</div>';
 const x=i=>46+330*i/last;
 const top=Math.max(...pool.map(o=>o.maxFinal??=Math.max(...o.paths.at(-1)))),bottom=Math.min(...pool.map(o=>o.score));
 const step=Math.max(25,Math.ceil((top-bottom)/100)*25),base=Math.floor(bottom/step)*step;
 const ceiling=Math.max(base+step*2,Math.ceil(top/step)*step);
 const y=v=>184-158*(v-base)/(ceiling-base);
 let svg='<svg class="trace" tabindex="0" viewBox="0 0 400 222" role="img" aria-label="Projected weekly points through Sunday. Each line is a swimmer’s median.">';
 for(let v=base;v<=ceiling;v+=step)svg+='<path stroke="#234459" d="M42 '+y(v)+'H380"/><text x="36" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>';
 for(let i=0;i<=last;i++){
  const label=i===0?'Now':['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][6-last+i];
  const sample=series.map((s,k)=>({name:pool[k].q.label,v:s[i][2],range:s[i][0]+'–'+s[i][4]}));
  const shown=focus>=0?[sample[focus]]:sample.sort((a,b)=>b.v-a.v).slice(0,3);
  const tip=label+(focus<0&&!duel&&sample.length>3?' · Top 3 medians':' · Median pts')+'&#10;'+shown.map(p=>p.name+' · '+p.v+(focus>=0?'  ('+p.range+')':'')).join('&#10;');
  svg+='<path data-x="'+x(i)/400+'" data-trace="'+tip+'" stroke="#234459" stroke-dasharray="2 5" d="M'+x(i)+' 18V185"/><text x="'+x(i)+'" y="207" text-anchor="middle">'+label+'</text>';
 }
 for(const k of series.map((_,i)=>i).sort((a,b)=>Number(a===focus)-Number(b===focus))){
  const s=series[k],highlight=duel||k===focus;
  svg+='<g fill="currentColor" style="color:'+mcColor(k)+'" opacity="'+(highlight?1:focus<0 ? .85 : .16)+'">';
  if(highlight&&run<0&&mcTimer===null&&canMove()&&document.activeElement!==$('mcSeek')&&n===3000){
   for(let m=0;m<(compact?3:6);m++){
    const path=pool[k].paths.map(v=>Array(5).fill(v[(k*19+m*307)%3000]));
    svg+='<path class="mcMoving" pathLength="1" d="'+fanCurve([path[0],...path.slice(1+start)],2,x,y)+'" fill="none" stroke="currentColor" stroke-width="1.5" style="animation-delay:'+m*65+'ms"/>';
   }
  }
  if(highlight)for(const j of [0,1])svg+='<path data-curve="'+k+'-'+j+'" opacity="'+(j ? .22 : .12)+'" d="'+fanCurve(s,j,x,y)+fanCurve(s,4-j,x,y,true)+'Z"/>';
  if(run>=0&&(focus<0||highlight)){
   const path=pool[k].paths.map(v=>Array(5).fill(v[run]));
   svg+='<path class="mcExample" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" d="'+fanCurve([path[0],...path.slice(1+start)],2,x,y)+'"/>';
   svg+='<circle cx="'+x(last)+'" cy="'+y(path.at(-1)[2])+'" r="4" stroke="#041627"/>';
  }
  svg+='<path data-curve="'+k+'-2" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="'+(highlight?3:1.8)+'" '+(duel&&k?'stroke-dasharray="7 5"':'')+' d="'+fanCurve(s,2,x,y)+'"><title>'+pool[k].q.label+' · '+s.at(-1)[2]+' pts</title></path></g>';
 }
 return svg+'</svg>';
}
function runExample(pool,n,focus=-1){
 if(!mcShowRun)return '';
 const scores=pool.map(o=>o.paths.at(-1)[n-1]);
 const best=Math.max(...scores);
 const leaders=pool.filter((o,i)=>scores[i]===best);
 const label=pool.length===2||focus>=0?pool.map((o,i)=>focus<0||focus===i?o.q.label+' '+scores[i].toLocaleString():'').filter(Boolean).join(' · '):
  (leaders.length===1?leaders[0].q.label+' leads':leaders.length+' tied')+' · '+best.toLocaleString();
 return '<div class="mcExampleText">Run #'+n.toLocaleString('en-US')+' · Sunday pts<br><b>'+label+'</b></div>';
}
function fieldForecast(pool,n,focus){
 const fans=pool.map(o=>fanStats(o,n));
 const final=focus>=0?fans[focus].at(-1):null;
 return '<div class="mcCaption">Projected weekly points</div>'+fanChart(pool,fans,focus,false,mcShowRun?n-1:-1,n)+runExample(pool,n,focus)+
  '<div class="mcSummary">'+(final?'<b style="color:'+mcColor(focus)+'">'+pool[focus].q.label+' · '+final[2]+' pts</b> · 80% range '+final[0]+'–'+final[4]:'Tap a swimmer below to see their range. Tap again to show everyone.')+'</div>';
}
function fieldKeys(pool){
 return '<div id="mcKeys">'+pool.map((o,i)=>'<button data-swimmer="'+i+'" aria-pressed="'+(i===mcFocus)+'" style="--ink:'+mcColor(i)+'">'+o.q.label+'</button>').join('')+'</div>';
}
function mcPercent(v,n){
 const p=100*v/n;
 return (p>0&&p<.05?'&lt;0.1':p<100&&p>99.95?'&gt;99.9':fmt(p))+'%';
}
function forecastMatchup(a,b,n){
 const result=duelStats(a,b,n),fans=[fanStats(a,n),fanStats(b,n)];
 const side=(o,k)=>'<div class="mc'+k+'"><strong>'+mcPercent(result[k*2],n)+'</strong><small>'+o.score.toLocaleString()+' pts now</small></div>';
 return '<div class="mcSides">'+side(a,0)+'<small>Tie<br>'+mcPercent(result[1],n)+'</small>'+side(b,1)+'</div>'+
  '<div class="mcSplit">'+result.map((v,i)=>'<i style="width:'+100*v/n+'%;background:'+['#52f6ec','#8097af','#ffb764'][i]+'"></i>').join('')+'</div>'+
  '<div class="mcCaption">Projected weekly points</div>'+fanChart([a,b],fans,-1,true,mcShowRun?n-1:-1,n)+runExample([a,b],n)+
  '<div class="mcLegend">'+[a,b].map((o,i)=>'<span class="mc'+i+'">'+(i?'┄ ':'━ ')+o.q.label+' · '+fans[i].at(-1)[2].toLocaleString()+'</span>').join('')+'</div>';
}
let mcAll=true,mcFocus=-1,mcShowRun=false;
function forecastPanel(pool){
 mcAll=true;mcFocus=-1;mcShowRun=false;
 mcFocus=pool.findIndex(o=>o.q.label===pinned);
 const left=Math.max(0,mcFocus),right=left===0?1:0;
 const select=i=>'<select id="mcPick'+i+'" aria-label="Swimmer '+(i+1)+'">'+pool.map((o,j)=>'<option value="'+j+'" '+((i===0?left:right)===j?'selected':'')+'>'+o.q.label+'</option>').join('')+'</select>';
 return '<div id="forecast"><div class="mcCaption">Monte Carlo &nbsp; // &nbsp; Sunday forecast</div>'+
  '<div id="mcModes" class="choice"><button id="mcAll" aria-pressed="true">All Players</button><button id="mcDuel" aria-pressed="false">Head-to-head</button></div>'+
  '<div id="mcPair" hidden><small>Who finishes Sunday with more points?</small><div class="mcSides">'+select(0)+'<small>VS</small>'+select(1)+'</div></div>'+
  '<div class="choice mcOverlay"><button id="mcShow" aria-pressed="false">Show individual run</button><button id="mcPrev" aria-label="Previous simulation" hidden>←</button><button id="mcNext" aria-label="Next simulation" hidden>→</button></div>'+
  '<div id="mcResult">'+fieldForecast(pool,3000,mcFocus)+'</div>'+
  '<small>Main lines show medians. Dotted paths show the selected run. Inner bands cover the middle 50% of outcomes, outer bands 80%. Today can still change for anyone without a score.</small>'+
  '<div class="mcPlay"><button id="mcReplay">▶ Replay</button><label for="mcSeek" id="mcCount">3,000 / 3,000 runs</label></div>'+
  '<input id="mcSeek" type="range" min="1" max="3000" value="3000" aria-label="Simulations included">'+
  '<small>Drag to a run or replay in batches. Odds use all runs up to that point. Medians can stay flat even as individual results change.</small>'+fieldKeys(pool)+'</div>'+
  '<div class="mcCaption">Championship odds · Full field</div>';
}
let mcTimer=null;
function stopReplay(){
 if(mcTimer!==null){clearInterval(mcTimer);mcTimer=null}
}
function renderForecast(n,stepping=false){
 const pool=league.odds,output=$('mcResult');
 output.classList?.toggle('stepping',stepping||mcTimer!==null);
 const smooth=mcTimer!==null&&typeof matchMedia==='function'&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
 const before=new Map();
 if(smooth)output.querySelectorAll('[data-curve]').forEach(p=>before.set(p.dataset.curve,p.getAttribute('d')));
 output.innerHTML=mcAll?fieldForecast(pool,n,mcFocus):forecastMatchup(pool[+$('mcPick0').value],pool[+$('mcPick1').value],n);
 if(smooth)output.querySelectorAll('[data-curve]').forEach(p=>{
  const from=before.get(p.dataset.curve),to=p.getAttribute('d');
  if(!from||from===to)return;
  const anim=document.createElementNS('http://www.w3.org/2000/svg','animate');
  anim.setAttribute('attributeName','d');
  anim.setAttribute('from',from);anim.setAttribute('to',to);
  anim.setAttribute('dur','100ms');anim.setAttribute('begin','indefinite');
  p.appendChild(anim);anim.beginElement?.();
 });
}
function forecastMode(all){
 mcAll=all;
 $('mcAll').setAttribute('aria-pressed',String(all));
 $('mcDuel').setAttribute('aria-pressed',String(!all));
 $('mcPair').hidden=all;
 $('mcKeys').hidden=!all;
 $('mcResult').innerHTML='';
 renderForecast(+$('mcSeek').value);
}
function updateForecast(n){
 const pool=league.odds;
 $('mcSeek').value=n;
 if(mcShowRun){$('mcPrev').disabled=n===1;$('mcNext').disabled=n===3000}
 $('mcCount').textContent=n.toLocaleString('en-US')+' / 3,000 runs';
 renderForecast(n,true);
 $('leaguePanel').querySelectorAll('.standing').forEach((button,i)=>{
  const wins=pool[i].credits[n];
  button.querySelector('strong').innerHTML=mcPercent(wins,n);
  button.querySelector('i').style.width=100*wins/n+'%';
 });
 $('mcReplay').textContent=mcTimer!==null?'Ⅱ Pause':n===3000?'▶ Replay':'▶ Resume';
}
function replayForecast(){
 let n=+$('mcSeek').value;
 if(mcTimer!==null){stopReplay();updateForecast(n);return}
 if(n===3000)n=1;
 mcTimer=setInterval(()=>{
  n=Math.min(3000,n+(n<100?5:n<500?25:50));
  if(n===3000)stopReplay();
  updateForecast(n);
 },105);
 updateForecast(n);
}
// Ocean league. Only public first names, ordered puzzle dates and verified scores.
const stages=[
 [0,'Krill'],[2,'Reef fish'],[4,'Squid'],[6,'Manta ray'],[8,'Orca']
];
function stageFor(q){
 // Missing days never advance a swimmer to a new creature.
 const count=[...q.awards.keys()].filter(i=>i!==7&&i!==2).length;
 const index=stages.findLastIndex(([need])=>count>=need);
 const next=stages[index+1];
 return {index,count,name:stages[index][1],next:next?(next[0]-count)+' more for '+next[1]:'Final form'};
}
const creatures=[
 '',
 '......1111.............|.....1111111...........|...22222222211....11...|..21111111111111.111...|.1110011.11.11111111...|.1110011.11.1111111....|.1111111.11.11111111...|..1111111111111..111...|....222222111.....11...|.......1111............',
 '.........11............|........1221...........|.......122111..........|......12211111.........|.....1221111111........|.....1111111111........|....111001110011.......|....111001110011.......|.....1111111111........|.....11.11..11.11......|....11..11..11..11.....|...11..11....11..11....|....11.........11......',
 '.............111.......|..........11221........|.......1112211.........|...11.11111111.........|..111111111111111111...|.111001111111111111111.|..111111111111.........|...11.11111111.........|.......1112211.........|..........11221........|.............111.......',
 '.........11............|........111............|.......11111...........|....1111111111.....11..|..11111221111111..111..|.1100111111111111111...|.1111111111111111111...|..22222222211111..111..|.....22222111......11..|..........1111.........'
];
function evolvedSprite(stage,color){
 const paths=['','',''];
 creatures[stage.index].split('|').forEach((line,y)=>[...line].forEach((v,x)=>{
  if(v!=='.')paths[+v]+='M'+x+' '+(y+6)+'h1v1h-1z';
 }));
 return paths.map((d,i)=>'<path fill="'+['#031627',color,'#effcff'][i]+'" d="'+d+'"/>').join('');
}
function formStats(q){
 const sunday=[],regular=[],parts=new Map();
 for(const [d,v] of q.games){
  const dow=(new Date(d).getUTCDay()+6)%7;
  (dow===6?sunday:regular).push(v);
  const key=weekOf(d);
  if(shiftDay(key,7)>today||dow===3)continue;
  if(!parts.has(key))parts.set(key,[[],[]]);
  parts.get(key)[dow<3?0:1].push(v);
 }
 const changes=[...parts.values()].filter(([a,b])=>a.length>=2&&b.length>=2).map(([a,b])=>avg(a)-avg(b));
 return {clutch:sunday.length>=2&&regular.length>=3?avg(sunday)-avg(regular):null,drop:changes.length>=2?avg(changes):null};
}
function evolutionPanel(q){
 const st=stageFor(q),stats=formStats(q),signed=v=>v==null?'—':(v>0?'+':'')+fmt(v);
 return '<div class="evolution"><span class="micro">Evolution · '+(st.index+1)+' / 5</span><h3>'+st.name+'</h3>'+
  '<div class="stageBar">'+stages.map(([k,label],i)=>'<span title="'+label+'" class="'+(i<=st.index?'lit':'')+'"></span>').join('')+'</div>'+
  '<small>'+st.count+' qualifying badges · '+st.next+'. Rock Bottom and Hibernation are excluded.</small></div>'+
  '<div class="formStats"><div>Clutch factor<b>'+signed(stats.clutch)+'</b></div><div>Choke index<b>'+signed(stats.drop)+'</b></div></div>'+
  '<details><summary>How form is scored</summary><small>Clutch is Sunday average minus other days, after 2 Sundays and 3 other plays. Choke measures the average point drop from Mon–Wed to Fri–Sun. It needs 2 completed weeks with at least 2 scores in each half. Negative means improvement. A dash means more data is needed.</small></details>';
}
function awardWinners(league,start){
 const entries=[];
 for(const q of league.people){
  const games=q.games.filter(g=>weekOf(g[0])===start);
  if(!games.length)continue;
  const scores=games.map(g=>g[1]),mean=avg(scores);
  let gain=0;
  for(let i=1;i<games.length;i++)if(games[i][2]===games[i-1][2]+1)gain=Math.max(gain,scores[i]-scores[i-1]);
  entries.push({q,total:sum(scores),best:Math.max(...scores),gain,plays:games.length,hundreds:sum(games.map(g=>(g[8]||0)/100)),
   spread:scores.length>=3?Math.sqrt(avg(scores.map(v=>(v-mean)**2))):null});
 }
 const prizes=[];
 function add(title,desc,key,unit,min=false){
  const pool=entries.filter(e=>e[key]!=null&&(min||key==='best'||key==='total'||e[key]>0));
  if(!pool.length)return;
  const v=(min?Math.min:Math.max)(...pool.map(e=>e[key]));
  prizes.push({title,desc,value:fmt(v)+unit,winners:pool.filter(e=>e[key]===v).map(e=>e.q)});
 }
 if(entries.length>=2)add('Weekly crown','Most total points','total',' pts');
 add('Deepest dive','Highest single score','best',' pts');
 add('Biggest rebound','Best gain on consecutive days','gain',' pts');
 add('Steady fins','Lowest score SD · 3+ plays','spread',' SD',true);
 add('Star catcher','Verified 100-point answers','hundreds',' stars');
 add('Attendance','Most puzzles played','plays',' days');
 return prizes;
}
function podium(people,board){
 if(!board?.size)return '';
 const values=[...board.values()].sort((a,b)=>b-a);
 return '<div class="ceremony">'+[2,1,3].map(n=>{
  const v=values[n-1];
  if(v==null||values.indexOf(v)!==n-1)return '<div></div>';
  const names=[...board].filter(([,s])=>s===v).map(([id])=>people[id].label);
  return '<div style="--medal:'+['#ffce68','#cee0f2','#ff9c63'][n-1]+';--rise:'+(102-n*23)+'px"><b>'+names.join(' · ')+'</b><small>'+v.toLocaleString()+' pts</small><strong>'+n+'</strong></div>';
 }).join('')+'</div>';
}
function difficulty(stats){
 return stats?.count?stats.totals.map((v,i)=>({num:i+1,mean:v/stats.count})).sort((a,b)=>a.mean-b.mean||a.num-b.num):[];
}
let awardWeek='';
function showQuestions(selected){
 const keys=Object.keys(data.questionStats||{}).filter(k=>data.questionStats[k]?.count).sort((a,b)=>+b-+a);
 const id=keys.includes(selected)?selected:keys[0];
 const stats=data.questionStats?.[id],rows=difficulty(stats);
 const preview=$('questionPreview'),chart=$('questionChart');
 if(!rows.length){
  preview.textContent='Waiting for verified answers';
  chart.innerHTML='<small>Scores with all seven emoji matching the total will appear here.</small>';
  return;
 }
 const lowest=rows.filter(r=>r.mean===rows[0].mean).map(r=>'Q'+r.num).join(', ');
 preview.textContent='#'+id+' · Lowest average · '+lowest+' · '+fmt(rows[0].mean)+' pts';
 chart.innerHTML='<div class="row"><select id="questionPick" aria-label="Puzzle number">'+keys.map(k=>'<option '+(id===k?'selected':'')+' value="'+k+'">#'+k+'</option>').join('')+'</select><small>'+stats.count+' verified score'+(stats.count===1?'':'s')+'</small></div>'+
  rows.map(({num,mean})=>'<div class="difficulty"><b>Q'+num+'</b><div><i style="width:'+mean+'%"></i></div><strong>'+fmt(mean)+'</strong></div>').join('')+
  '<small>Average points per question, lowest first. A low average can mean missed questions or common answers.</small>';
}
function reactor(count,size){
 const pct=size?Math.min(100,Math.round(100*count/size)):0;
 const arc=(r,width,color,dash='',extra='')=>'<circle cx="150" cy="150" r="'+r+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-dasharray="'+(dash||'none')+'" '+extra+'/>';
 const spokes=Array.from({length:12},(_,i)=>'<path transform="rotate('+30*i+' 150 150)" d="M139 60 L161 60 157 76 143 76Z" fill="#7cf4ff" opacity=".65"/>').join('');
 return '<div class="reactor"><svg viewBox="0 0 300 300" aria-hidden="true">'+
  arc(145,1,'#257890')+arc(139,6,'#4eb7d4','1.6 5.68')+
  '<g class="rotor">'+arc(128,3,'#67eaff','108 9 8 9')+arc(119,1,'#448cab','24 7')+'</g>'+
  arc(108,10,'#143d51')+arc(108,10,'#57f4ff',pct+' '+(100-pct),'pathLength="100" transform="rotate(-90 150 150)" class="powerArc"')+
  arc(108,11,'#071b2c','1.5 9.81')+arc(96,1,'#63e0ed')+spokes+arc(67,2,'#6dfaff')+
  '<path d="M3 150h20m254 0h20M150 3v20m0 254v20" stroke="#ffbd64" stroke-width="3"/></svg>'+
  '<div><strong>'+(size?pct+'%':'—')+'</strong><span>'+count+' / '+size+'</span></div></div>';
}
function healthMarkup(){
 const count=players.filter(p=>p.games.some(g=>g[0]===today)).length;
 const stats=[['Saved scores',sum(players.map(p=>p.games.length))],['Puzzles',league.games.length],['Roster',data.size??players.length]];
 return '<div class="hud"><div class="hudHead"><div><span>MSOE &nbsp; // &nbsp; SWIM &amp; DIVE</span><h2>System control</h2></div><button id="reloadHealth">↻ Refresh log</button></div>'+
  '<div class="hudGrid"><div class="core"><div class="hudLabel">Today’s participation</div>'+reactor(count,data.size??players.length)+
  '<div class="readouts">'+stats.map(([label,v])=>'<div><b>'+v.toLocaleString()+'</b><small>'+label+'</small></div>').join('')+'</div>'+
  '<small>'+($('sync').textContent||'Last score sync unavailable')+'</small></div>'+
  '<div id="healthLog" role="status">Reading audit history…</div></div>'+
  '<div class="hudFoot"><small>Central time · Latest reported events. Refresh log only reads the audit. Score downloads include first names and public stats.</small>'+
  '<div><button id="inspectLog">Full audit</button> <button id="scoreExport">↓ Scores JSON</button></div></div></div>';
}
function healthRows(events){
 const zone={timeZone:'America/Chicago'};
 const day=new Intl.DateTimeFormat('en-CA',{...zone,year:'numeric',month:'2-digit',day:'2-digit'});
 const hour=new Intl.DateTimeFormat('en-GB',{...zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
 const stamp=e=>e?new Date(e.occurred).toLocaleString('en-US',{...zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'No recent report';
 const reports=events.slice().sort((a,b)=>b.occurred-a.occurred);
 const reminders=reports.filter(e=>e.source==='Reminders');
 const primary=reminders.find(e=>hour.format(e.occurred)>='11:30'&&hour.format(e.occurred)<'11:40');
 const backup=reminders.find(e=>hour.format(e.occurred)>='11:40'&&hour.format(e.occurred)<'12:00');
 const group=reports.find(e=>e.source==='Group chat'||e.source==='Daily recap');
 const latest=source=>reports.find(e=>e.source===source);
 function channel(name,schedule,event,backupSlot=false){
  const msg=event?.summary||'';
  const claimed=backupSlot&&event&&reminders.some(e=>day.format(e.occurred)===day.format(event.occurred)&&
   e.occurred<=event.occurred&&event.occurred-e.occurred<120000&&e.summary.includes('already claimed'));
  const failed=text=>/failed|timed out|unavailable|connection missing|invalid|incomplete|HTTP [45]/i.test(text);
  function sentCount(text){
   const names=text.split(String.fromCharCode(10)).find(line=>line.startsWith('DM sent ·'))?.split('·')[1]?.trim();
   return names?(names.includes(',')?names.split(',').length+' DMs':'1 DM'):'';
  }
  const sent=sentCount(msg);
  const earlier=backupSlot&&event&&primary&&day.format(primary.occurred)===day.format(event.occurred)?primary.summary:'';
  let label='Logged',tone='ice';
  if(!event){label='No report';tone='dim'}
  else if(failed(msg)){label='Check audit';tone='alert'}
  else if(sent){label=sent+' accepted';tone='ok'}
  else if(earlier&&(claimed||/No DMs sent|DM loop skipped/.test(msg))&&sentCount(earlier)&&!failed(earlier)){
   label=sentCount(earlier)+' sent earlier';tone='ok';
  }
  else if(claimed){label='Duplicate blocked';tone='ice'}
  else if(/No DMs sent|DM loop skipped/.test(msg))label='No DMs';
  else if(/Skipped|already claimed/i.test(msg))label='Skipped';
  else if(/players saved/.test(msg)){label='Synced';tone='ok'}
  else if(/Teams accepted/.test(msg)){label='Accepted';tone='ok'}
  else if(/Awaiting Teams/.test(msg))label='Check started';
  else if(/Prepared/.test(msg))label='Cards ready';
  return '<div class="channelLog '+tone+'"><div>'+name+'<small>'+schedule+'</small></div><div><b>'+label+'</b><small>'+stamp(event)+'</small></div></div>';
 }
 const bins=Array(24).fill(0);
 for(const e of reports)if(day.format(e.occurred)===today)bins[Number(hour.format(e.occurred).slice(0,2))]++;
 const peak=Math.max(1,...bins);
 return '<div class="hudLabel">Flow reports &nbsp; // &nbsp; CT</div>'+
  channel('Reminders','11:30 AM',primary)+channel('Backup check','11:40 AM',backup,true)+
  channel('Group recap','12:00 PM',group)+channel('Nightly sync','10:45 PM',latest('Nightly sync'))+
  channel('Podium sync','Mon · 8 AM',latest('Weekly podium'))+channel('Force update','On demand',latest('Force update'))+
  '<div class="pulseTitle">Today’s audit events <b>'+sum(bins)+'</b></div><div class="signal">'+bins.map((v,i)=>'<i title="'+i+':00 · '+v+' events" style="height:'+Math.max(4,100*v/peak)+'%;opacity:'+(v?1:.25)+'"></i>').join('')+'</div>'+
  '<div class="ruler"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>';
}
async function loadHealth(){
 const log=$('healthLog');
 if(!log||typeof fetch!=='function')return;
 const button=$('reloadHealth');button.disabled=true;
 try{
  const res=await fetch('/dashboard/audit',{cache:'no-store'});
  if(!res.ok)throw Error();
  log.innerHTML=healthRows(await res.json());
 }catch{log.textContent='Audit log unavailable. Saved scores are still visible.'}
 finally{button.disabled=false}
}
function publicArchive(){
 return {asOf:today,lastSync:data.sync,players:players.map(p=>({name:p.label,scores:p.games.map(([day,score,puzzle,...tiers])=>({day,score,puzzle,tierPoints:Object.fromEntries([10,15,30,60,85,100].map((key,i)=>[key,tiers[i]||0]))}))})),
  questions:Object.entries(data.questionStats||{}).map(([puzzle,stats])=>({puzzle:+puzzle,count:stats.count,averages:stats.totals.map(v=>v/stats.count)}))};
}
function exportScores(){
 const url=URL.createObjectURL(new Blob([JSON.stringify(publicArchive(),null,2)],{type:'application/json'}));
 const link=document.createElement('a');link.href=url;link.download='krillion-'+today+'.json';
 document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function paintCard(c,q){
 c.width=720;c.height=972;
 const g=c.getContext('2d'),gold='#ffce70',aqua='#4ce9da',ink='#061526';
 const box=(x,y,w,h,color)=>{g.fillStyle=color;g.fillRect(x,y,w,h)};
 const type=(s,x,y,size,color='#effaff',align='left',width=620)=>{
  g.fillStyle=color;g.textAlign=align;g.font='bold '+size+'px monospace';g.fillText(String(s),x,y,width);
 };
 const grade=q.best>=450?gold:q.best>=351?'#c09aff':q.best>=251?'#ff8387':aqua;
 box(0,0,720,972,ink);box(12,12,696,948,grade);box(17,17,686,938,ink);
 const sea=g.createLinearGradient(0,109,0,490);
 sea.addColorStop(0,'#126278');sea.addColorStop(1,'#071a32');box(34,109,652,382,sea);
 for(let i=0;i<75;i++)box(34,110+i*5,652,1,'#00152344');
 for(let i=0;i<50;i++)box(42+i*163%628,125+i*113%344,3+i%5,3+i%5,'#b2fff94a');
 for(let i=1;i<=3;i++){g.beginPath();g.arc(360,295,64*i,0,Math.PI*2);g.strokeStyle='#72faf638';g.lineWidth=2;g.stroke()}
 const stage=stageFor(q);
 const sprite=stage.index?creatures[stage.index].split('|'):['1111111.............','.......11...........','.........1..........','..222222222222......','..11111111101122....','..11..111110111022..','..11..1111101110112.','...1111111101110111.','.....1.1.1...000011.','.....1.1.1......011.','..............1111..','............2111....','...........211.11...','..........11....11..'];
 const unit=Math.floor(Math.min(434/sprite[0].length,256/sprite.length));
 const x0=360-Math.floor(unit*sprite[0].length/2),y0=295-Math.floor(unit*sprite.length/2);
 sprite.forEach((line,y)=>[...line].forEach((v,x)=>{if(v!=='.')box(x0+unit*x,y0+unit*y,unit,unit,[ink,grade,'#fff1db'][+v])}));
 type('KRILLION',42,76,40,grade);type('MSOE  /  SWIM & DIVE',675,71,21,aqua,'right');
 type(seasonProgress(today),54,469,21,aqua,'left',420);type(stage.name.toUpperCase(),662,469,21,grade,'right');
 type(q.label,45,575,70,'#fff','left',460);
 type(q.duels?Math.round(q.elo):'—',666,566,50,grade,'right');type('ELO',666,597,20,grade,'right');
 const values=[['POINTS',q.total.toLocaleString()],['AVERAGE',fmt(q.mean)],['BEST',q.best],['PLAYS',q.games.length],['WINS',q.wins],['BADGES',q.awards.size]];
 values.forEach(([k,v],i)=>{const x=44+i%3*213,y=636+Math.floor(i/3)*111;
  box(x,y,204,102,'#102c40');type(k,x+14,y+32,19,aqua);type(v,x+14,y+80,39,'#effaff','left',178)});
 type('WEEKLY TITLES  '+q.titles,46,918,22,grade);type('S&D  /  DIVE LOG',666,918,20,'#93b4cd','right');
}
function leagueProfile(q,more){
 if(!q?.games.length)return '';
 const rival=q.rival,other=league.people[rival?.id];
 let heat='';
 for(let i=27;i>=0;i--){
  const d=shiftDay(today,-i),g=q.games.find(a=>a[0]===d);
  const tip=date(d)+' · '+(g?g[1]+' points':d<q.games[0][0]?'Before debut':i?'No score':'Pending');
  heat+='<span role="img" aria-label="'+tip+'" title="'+tip+'" style="background:'+(g?['#587c9a','#3adcfb','#ff716e','#b596ff','#ffcc56'][[150,250,350,449,Infinity].findIndex(limit=>g[1]<=limit)]:d<q.games[0][0]?'#0a1724':'#254053')+'"></span>';
 }
 return '<h3>League stats</h3><div class="metrics">'+[['Elo',q.duels?Math.round(q.elo):'—'],['Power / 100',fmt(q.power)],['Weekly titles',q.titles],['Score SD',fmt(q.spread)],['Biggest win',q.margin?'+'+q.margin:'—'],['Clown answers',q.clowns],...more].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div>'+
  evolutionPanel(q)+
  '<h3>Last 28 days</h3><div class="heat">'+heat+'</div><small>Oldest to newest · Color by score tier · Dark squares have no score. Lower score SD means more consistent scores. Win margin averages the gap to second, including zero for ties. Field beaten averages the share of opponents you outscored on shared puzzles.</small>'+
  '<h3>Trophy cabinet · '+q.awards.size+'/'+badges.length+'</h3><div class="cabinet">'+badges.map(([title,why,icon],i)=>'<div class="'+(q.awards.has(i)?'earned':'locked')+'"><b>'+icon+' '+title+'</b><small>'+why+'</small><small>'+(q.awards.has(i)?'Earned '+q.awards.get(i):'Locked')+'</small></div>').join('')+'</div>'+
  '<small>Daily wins and last places need two players. Tied winners share credit. Late scores can change awards.</small>'+
  '<details id="collectible"><summary>Player trading card</summary><canvas id="printCard" aria-label="Career trading card"></canvas><a id="saveCard" download="Krillion-'+q.label+'.png">Download PNG ↓</a></details>'+
  (other?'<h3>Closest rival</h3><button id="challenge" data-rival="'+other.id+'">'+other.label+' · Compare</button><p><small>Average gap of '+fmt(rival.gap/rival.n)+' points across '+rival.n+' shared puzzles. Requires at least three.</small></p>':'');
}
let league,leaguePage='Dashboard',sourceSnapshot,rankBy='power',season='',returnTo;
function leagueView(){
 stopReplay();
 if(sourceSnapshot!==data){
  league=buildLeague(players,today);sourceSnapshot=data;
  showQuestions();
 }
 const home=leaguePage==='Dashboard',panel=$('leaguePanel');
 $('homeBoard').hidden=!home;panel.hidden=home;
 if(!document.createElement)return;
 for(const button of $('leagueNav').querySelectorAll('button'))button.setAttribute('aria-pressed',button.textContent===leaguePage);
 if(home){if(hasScreen)repositionTabs();return}
 const {people,games,seasons}=league;
 const active=people.filter(q=>q.games.length);
 const row=(q,place,caption,value,extra='',bar=null)=>'<button class="standing" data-profile="'+q.id+'" aria-haspopup="dialog"><span class="number">'+(place?'#'+place:'↗')+'</span><span><b>'+q.label+'</b><small>'+caption+'</small>'+(bar==null?'':'<i style="width:'+Math.min(100,bar)+'%"></i>')+'</span><span><strong>'+value+'</strong><small>'+extra+'</small></span></button>';
 const rankedRows=(pool,key,render)=>{
  const list=pool.slice().sort((a,b)=>key(b)-key(a)||a.label.localeCompare(b.label));
  let rank=1;
  return list.map((q,i)=>{if(i&&key(q)!==key(list[i-1]))rank=i+1;return render(q,rank)}).join('');
 };
 const empty='<div class="empty">Waiting for qualifying scores.</div>';
 let title=leaguePage,info='',tools='',body='';
 if(leaguePage==='Rankings'){
  tools='<div class="choice"><button data-rank="power" aria-pressed="'+(rankBy==='power')+'">Power</button><button data-rank="elo" aria-pressed="'+(rankBy==='elo')+'">Elo</button></div>';
  if(rankBy==='power'){
   info='Last seven calendar days · Average share of opponents beaten per competitive puzzle since debut. Ties count half, missed puzzles count zero. Today is provisional.';
   body=rankedRows(active.filter(q=>q.eligible),q=>Math.round(q.power*10),(q,r)=>row(q,r,q.eligible+' qualifying puzzles',fmt(q.power),'/ 100',q.power));
  }else{
   info='Each swimmer starts at 1,500. Each puzzle averages head-to-head results against expected results using a 400-point Elo scale and a maximum change of 32. Ties count half. Missed days leave Elo unchanged.';
   body=rankedRows(active.filter(q=>q.duels),q=>Math.round(q.elo),(q,r)=>row(q,r,q.duels+' competitive puzzles',Math.round(q.elo),(q.change>0?'+':'')+fmt(q.change)+' last game'));
  }
 }else if(leaguePage==='Players'){
  info='Select a swimmer for their trophy cabinet, trading card and head-to-head record.';
  body=people.slice().sort((a,b)=>a.label.localeCompare(b.label)).map(q=>row(q,0,stageFor(q).name+' · '+q.awards.size+' badges',q.games.length?q.total.toLocaleString():'—','career pts')).join('');
 }else if(leaguePage==='Records'){
  info='All recorded puzzles · Ties share the record. Select a name to open the player profile.';
  for(const [name,key] of [['Highest score',q=>q.best],['Biggest winning margin',q=>q.margin],['Most wins',q=>q.wins],['Longest streak',q=>streaks(q.games).best],['Most weekly titles',q=>q.titles],['Most badges',q=>q.awards.size]]){
   const best=Math.max(0,...active.map(key));if(!best)continue;
   body+='<h3>'+name+'</h3>'+active.filter(q=>key(q)===best).map(q=>row(q,1,name==='Highest score'?'#'+q.games.find(g=>g[1]===best)[2]:q.games.length+' plays',best)).join('');
  }
 }else if(leaguePage==='Awards'){
  title='Weekly awards';
  const keys=[...league.weeks.keys()].sort().reverse();
  if(!keys.includes(awardWeek))awardWeek=keys[0];
  if(awardWeek){
   tools='<select id="awardWeek" aria-label="Award week">'+keys.map(k=>'<option value="'+k+'" '+(k===awardWeek?'selected':'')+'>'+date(k)+' – '+date(shiftDay(k,6))+', '+shiftDay(k,6).slice(0,4)+'</option>').join('')+'</select>';
   info=(awardWeek===data.monday?'In progress':'Completed')+' · Monday through Sunday by puzzle date. Late scores can change awards.';
   const board=league.weeks.get(awardWeek);
   body=(board.size>1?podium(people,board):'')+'<div class="prizes">'+awardWinners(league,awardWeek).map(a=>'<article><small>'+a.title+'</small><strong>'+a.value+'</strong>'+
    a.winners.map(q=>'<button data-profile="'+q.id+'">'+q.label+'</button>').join(' ')+'<small>'+a.desc+'</small></article>').join('')+'</div>';
  }
 }else if(leaguePage==='System'){
  title='System health';
  info='Latest reports from the dashboard audit. Refreshing this log never polls Teams.';
  body=healthMarkup();
 }else if(leaguePage==='Odds'){
  title='Weekly championship odds';
  info='Through Sunday · 3,000 simulations using the last 28 days of scores and participation. Tied champions split credit. Unposted scores today are still possible. Early estimates are especially uncertain.';
  const odds=league.odds??=weeklyOdds(league,today,data.monday);
  body=odds.map(o=>row(o.q,0,o.score.toLocaleString()+' pts this week',mcPercent(o.wins,3000),o.samples.length+' samples',o.wins/30)).join('');
  if(body)body=forecastPanel(odds)+body+'<details><summary>How it works</summary><p>Only swimmers with a score in the past 28 days enter the simulation. Recent scores and attendance get twice the weight of results ten days older. Attendance uses completed days since debut within that window, plus one play and one miss. Each future puzzle draws a shared difficulty adjustment from past group results relative to personal averages. Today uses available submissions. Each swimmer’s score varies around their adjusted form, with a normal draw rounded to a possible seven-answer total. Short histories lean toward group averages and variability. These estimates are experimental. Replay uses the same 3,000 runs until the inputs change.</p></details>';
 }else if(leaguePage==='Seasons'){
  const current=termOn(today);
  const terms=calendar.filter(t=>seasons.has(t.start)||t===current).reverse();
  if(!terms.some(t=>t.start===season))season=terms[0]?.start;
  const term=terms.find(t=>t.start===season);
  if(term){
   tools='<select id="seasonPick" aria-label="Season">'+terms.map(t=>'<option value="'+t.start+'" '+(t===term?'selected':'')+'>'+t.name+'</option>').join('')+'</select>';
   const board=seasons.get(season)||new Map(),live=term===current;
   info=seasonProgress(live?today:term.end)+' · '+term.start+' – '+term.end+
    (term.name==='Fall 2026'?' · Scores tracked since December 11, 2026.':'');
   body=podium(people,board)+rankedRows(active.filter(q=>board.has(q.id)),q=>board.get(q.id),(q,r)=>row(q,r,q.games.filter(g=>g[0]>=term.start&&g[0]<=term.end).length+' plays',board.get(q.id).toLocaleString(),r===1?(live?'Leading':'Champion'):'pts'));
  }
 }
 panel.innerHTML=leaguePage==='System'?body:'<div class="row"><h2>'+title+'</h2>'+tools+'</div><p><small>'+info+'</small></p>'+(body||empty);
 if(hasScreen)decorateLeague();
 if(leaguePage==='System')loadHealth();
}
$('questionChart').onchange=e=>{
 if(e.target.id==='questionPick'){showQuestions(e.target.value);$('questionPick').focus({preventScroll:true})}
};
$('leagueNav').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(leaguePage===b.textContent)return;
 const buttons=[...$('leagueNav').querySelectorAll('button')];
 const direction=buttons.indexOf(b)>buttons.findIndex(x=>x.textContent===leaguePage)?1:-1;
 leaguePage=b.textContent;draw();
 revealPanel($(leaguePage==='Dashboard'?'homeBoard':'leaguePanel'),direction);
};
$('leaguePanel').oninput=e=>{
 if(e.target.id==='mcSeek'){stopReplay();updateForecast(+e.target.value)}
};
$('leaguePanel').onchange=e=>{
 if(e.target.id==='mcPick0'||e.target.id==='mcPick1'){
  const other=$(e.target.id==='mcPick0'?'mcPick1':'mcPick0');
  if(other.value===e.target.value)other.value=(+other.value+1)%league.odds.length;
  updateForecast(+$('mcSeek').value);return;
 }
 const {id,value}=e.target;
 if(id==='seasonPick')season=value;
 else if(id==='awardWeek')awardWeek=value;
 else return;
 leagueView();
};
$('leaguePanel').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.id==='mcAll'||b.id==='mcDuel'){forecastMode(b.id==='mcAll');return}
 if(b.dataset.swimmer!=null){
  const k=+b.dataset.swimmer;
  mcFocus=mcFocus===k?-1:k;
  $('mcKeys').querySelectorAll('button').forEach((key,i)=>key.setAttribute('aria-pressed',String(i===mcFocus)));
  renderForecast(+$('mcSeek').value);return;
 }
 if(b.id==='mcShow'){
  mcShowRun=!mcShowRun;
  b.setAttribute('aria-pressed',String(mcShowRun));
  b.textContent=mcShowRun?'Hide individual run':'Show individual run';
  $('mcPrev').hidden=$('mcNext').hidden=!mcShowRun;
  updateForecast(+$('mcSeek').value);return;
 }
 if(b.id==='mcPrev'||b.id==='mcNext'){
  stopReplay();
  updateForecast(Math.max(1,Math.min(3000,+$('mcSeek').value+(b.id==='mcNext'?1:-1))));return;
 }
 if(b.id==='mcReplay'){replayForecast();return}
 if(b.id==='inspectLog'){$('openAudit').click();return}
 if(b.id==='reloadHealth'){loadHealth();return}
 if(b.id==='scoreExport'){exportScores();return}
 if(b.dataset.rank){rankBy=b.dataset.rank;leagueView();return}
 if(b.dataset.profile!=null){returnTo=b;openPlayer(+b.dataset.profile)}
};
function draw(){
 leagueView();
 if(leaguePage!=='Dashboard'){if(typeof renderOcean==='function')renderOcean(null);return}
 tabs.forEach((b,i)=>b.setAttribute('aria-pressed',i===range));
 const start=[today,data.monday,''][range];
 const ranked=players.map(p=>{
  const games=p.games.filter(g=>g[0]>=start), scores=games.map(g=>g[1]),last=p.games.at(-1)?.[0],gap=last?days(today,last):Infinity;
  return {...p,games,scores,total:sum(scores),mean:avg(scores),gap,last};
 }).sort((a,b)=>b.total-a.total||b.games.length-a.games.length);
 const all=ranked.flatMap(p=>p.scores), high=Math.max(1,...ranked.map(p=>p.total)),gap=Math.min(...ranked.map(p=>p.gap)),count=ranked.filter(p=>!p.gap).length;
 const stats=[['Group activity',!isFinite(gap)?'No data':gap>=4?'Asleep':gap>=2?'Quiet':'Active',isFinite(gap)?'Last score · '+date(ranked.find(p=>p.gap===gap).last):'Waiting for scores'],['Today’s players',count+' / '+data.size,fmt(100*count/data.size)+'% participation'],['Mean score',fmt(avg(all)),tabs[range].textContent],['Best score',all.length?Math.max(...all):'—',all.length?ranked.filter(p=>p.scores.includes(Math.max(...all))).map(p=>p.label).join(', '):'No scores']];
 $('stats').innerHTML=stats.map(([a,b,c],i)=>'<article><div class="micro">'+a+'</div><strong class="'+(!i?'teal':'')+'">'+b+'</strong><small>'+c+'</small></article>').join('');
 if(selected<0&&ranked.length)selected=ranked[0].id;
 histogramPlayers=ranked;histogramScores=all;
 showHistogram();
 if(typeof renderOcean==='function')renderOcean(ranked,high);
 if(hasScreen)decorateHome();
}
let histogramPlayers=[],histogramScores=[];
function showHistogram(){
 const all=histogramScores,p=histogramPlayers.find(q=>q.id===selected);
 $('pick').value=selected;
 $('meanPreview').textContent=all.length?'Group average · '+fmt(avg(all))+' pts':'No scores yet';
 $('sample').textContent=all.length+' scores · '+histogramPlayers.filter(q=>q.games.length).length+' players · 50-point bins';
 $('legend').innerHTML='';$('detail').hidden=!p;
 $('miniBars').innerHTML='';
 if(!all.length)$('plot').innerHTML='<div class="empty">No scores recorded for this period yet.</div>';
 else chart(all,p);
 if(p)detail(p);
}
function chart(scores,p){
 const w=Math.max(240,$('plot').clientWidth), h=184, right=w-18;
 const max=Math.max(700,Math.min(1000,Math.ceil(Math.max(...scores)/50)*50)),x=v=>18+Math.min(max,v)/max*(w-36);
 const bins=Array(max/50).fill(0);scores.forEach(v=>bins[Math.min(bins.length-1,Math.floor(v/50))]++);
 const peak=Math.max(...bins),y=n=>h-137*n/peak;
 const mean=avg(scores);
 $('miniBars').innerHTML='<svg viewBox="0 0 '+bins.length*8+' 36" preserveAspectRatio="none">'+bins.map((n,i)=>{
  const height=30*n/peak;
  return '<rect x="'+i*8+'" y="'+(34-height)+'" width="6" height="'+height+'" rx="1" fill="#53e4d3"/>';
 }).join('')+'<path stroke="#ffcf79" stroke-width="2" d="M'+(mean/max*bins.length*8)+' 1V36"/></svg>';
 let svg='<svg class="trace" tabindex="0" role="img" aria-label="Score counts by 50-point interval" width="'+w+'" height="212" font-family="monospace" font-size="11" fill="#9cb8c9"><defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#35dbe8" stop-opacity=".38"/><stop offset="1" stop-color="#35dbe8" stop-opacity=".02"/></linearGradient></defs>';
 for(let i=0;i<=max;i+=w<440?200:100)svg+='<path d="M'+x(i)+' 36V184" stroke="#183747"/><text text-anchor="middle" x="'+x(i)+'" y="202">'+i+'</text>';
 let line='M18 184';
 bins.forEach((n,i)=>{
  const a=x(i*50),b=x((i+1)*50),mid=(a+b)/2;
  const interval=i*50+'–'+((i+1)*50-(i===bins.length-1?0:1));
  svg+='<rect data-x="'+mid/w+'" data-trace="'+interval+' pts · '+n+' score'+(n===1?'':'s')+'" x="'+(a+1)+'" y="'+y(n)+'" width="'+(b-a-2)+'" height="'+(h-y(n))+'" fill="#42e4f3" opacity=".18"><title>'+i*50+'–'+((i+1)*50-(i===bins.length-1?0:1))+' points · '+n+' scores</title></rect>';
  line+=' C'+a+' '+y(bins[i-1]||0)+' '+a+' '+y(n)+' '+mid+' '+y(n);
 });
 line+=' Q'+right+' 184 '+right+' 184';
 svg+='<path d="'+line+'" fill="url(#fill)" stroke="#44d9ec" stroke-width="2"/><path stroke="#aabecf" stroke-dasharray="4 5" d="M'+x(avg(scores))+' 32V184"/>';
 if(p.mean!=null){
  const a=x(p.mean),b=Math.max(44,Math.min(w-44,a));
  svg+='<path stroke="#ff779a" stroke-width="2" d="M'+a+' 29V184"/><circle cx="'+a+'" cy="29" r="4" fill="#ff779a"/><text fill="#ff91ac" text-anchor="middle" x="'+b+'" y="16">'+fmt(p.mean)+' pts</text>';
 }
 $('plot').innerHTML=svg+'</svg>';
 $('legend').innerHTML='<span class="teal">━ Score frequency</span><span>┄ Group mean '+fmt(avg(scores))+'</span><span class="pink">● '+p.label+' mean '+fmt(p.mean)+'</span>';
}
function streaks(games){
 const dates=[...new Set(games.map(g=>g[0]))];
 let streak=0,best=0;
 for(let i=0;i<dates.length;i++){
  streak=i&&days(dates[i],dates[i-1])===1?streak+1:1;
  best=Math.max(best,streak);
 }
 if(days(today,dates.at(-1))>1)streak=0;
 return {streak,best};
}
function detail(p){
 const a=p.scores, min=Math.min(...a),max=Math.max(...a);
 const points=a.map((v,i)=>(4+i*116/Math.max(1,a.length-1))+','+(35-(v-min)*30/Math.max(1,max-min))).join(' ');
 const items=[];
 if(range===0){
  items.push(['Score',a.length?a[0]:'—']);
 }else{
  items.push(['Average',fmt(p.mean)],['Best',a.length?max:'—'],['Low',a.length?min:'—']);
  if(range===1) items.push(['Puzzles played',a.length]);
  else items.push(['Best streak',streaks(p.games).best+'d']);
 }
 items.push(['Known 100s',sum(p.games.map(g=>g[8]))/100]);
 $('detail').innerHTML='<div class="row"><b class="pink">'+p.label+'</b>'+items.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+(a.length>1?'<svg viewBox="0 0 125 40"><title>Scores in order · '+a.join(', ')+'</title><polyline fill="none" stroke="#47e8dc" stroke-width="2" points="'+points+'"/></svg>':'')+'</div>';
}
tabs.forEach((b,i)=>b.onclick=()=>{
 if(i===range)return;
 const old=hasScreen?positions():null,dir=i>range?1:-1;
 range=i;draw();
 if(hasScreen){revealPanel($('stats'),dir);showChanges(old,new Set())}
});
$('distribution').ontoggle=()=>{if($('distribution').open)showHistogram()};
$('pick').onchange=()=>{selected=+$('pick').value;showHistogram()};
// Profiles always use the complete score history, even from a filtered card.
function profileContent(player){
 const games=player.games;
 if(!games.length)return '<div class="empty">No scores yet. Stats will appear after the first recorded game.</div>';
 const scores=games.map(g=>g[1]), total=sum(scores);
 const rank=1+players.filter(p=>sum(p.games.map(g=>g[1]))>total).length;
 const {streak,best}=streaks(games);
 const rounds=new Map();
 for(const p of players) for(const [,score,id] of p.games){
  if(!rounds.has(id))rounds.set(id,[]);
  rounds.get(id).push(score);
 }
 const history=games.map(([day,score,id])=>{
  const group=rounds.get(id);
  return {day,score,id,mean:avg(group),place:1+group.filter(n=>n>score).length,count:group.length};
 });
 const difference=avg(scores)-avg(history.map(g=>g.mean));
 const sundays=history.filter(g=>new Date(g.day).getUTCDay()===0);
 const margins=history.filter(g=>g.count>=2&&g.place===1).map(g=>g.score-[...rounds.get(g.id)].sort((a,b)=>b-a)[1]);
 const beat=history.filter(g=>g.count>=2).map(g=>rounds.get(g.id).filter(x=>x<g.score).length/(g.count-1));
 const more=[['Win margin',fmt(avg(margins))],['Sunday avg',fmt(avg(sundays.map(g=>g.score)))],['Field beaten',beat.length?fmt(100*avg(beat))+'%':'—']];
 const metrics=[['Total points',total.toLocaleString()],['Average',fmt(avg(scores))],['Best score',Math.max(...scores)],['Plays',games.length],['Streak',streak+'d'],['Best streak',best+'d']];
 const recent=history.slice(-10);
 const mix=[10,15,30,60,85,100].map((_,i)=>sum(games.map(g=>g[3+i])));
 mix.push(total-sum(mix));
 const names=['Plankton','Too Clever','Schooler','Rare','Deep Cut','One in a Krillion','Unknown'];
 const firstPuzzle=games[0][2];
 let competitiveCount=0, podiumCount=0;
 for(const [id,group] of rounds){
  if(id<firstPuzzle)continue;
  if(group.length>=2)competitiveCount++;
  if(group.length>=3)podiumCount++;
 }
 const wins=history.filter(g=>g.count>=2&&g.place===1).length;
 const podiums=history.filter(g=>g.count>=3&&g.place<=3).length;
 const gains=[];
 for(let i=1;i<history.length;i++){
  const current=history[i], previous=history[i-1];
  if(current.id===previous.id+1) gains.push(current.score-previous.score);
 }
 const gain=Math.max(0,...gains);
 metrics.push(
  ['Win rate',competitiveCount?fmt(100*wins/competitiveCount)+'%':'—'],
  ['Podiums',podiumCount?podiums+'/'+podiumCount:'—'],
  ['Best rebound',gains.length?(gain?'+'+gain:'0'):'—']
 );
 return '<div class="metrics">'+metrics.map(([label,v])=>'<div><small>'+label+'</small><b>'+v+'</b></div>').join('')+'</div>'+
  '<p class="comparison"><b class="teal">#'+rank+'</b> by total points · '+wins+' first-place finish'+(wins===1?'':'es')+' including ties</p>'+
  '<small>Since your first score, skipped puzzles count as misses. Win rate requires 2+ players and podiums require 3+. Best rebound is the biggest gain between consecutive puzzles. Today stays open until midnight CT.</small>'+
  leagueProfile(league.people[player.id],more)+
  matchupPicker(player)+
  '<h3>Score history</h3><div class="legend"><span class="teal">━ '+player.label+'</span><span class="pink">┄ Group average</span></div>'+
  '<div class="trendWrap">'+trendChart(recent)+'</div>'+
  '<small>'+ (fmt(Math.abs(difference))==='0'?'Level with the group average':fmt(Math.abs(difference))+' points '+(difference>0?'above':'below')+' the group average')+' across the same puzzles.</small>'+
  '<h3>Points by category</h3>'+(total?'<div class="bar">'+mix.map((v,i)=>'<i style="background:'+colors[i]+';width:'+100*v/total+'%"></i>').join('')+'</div>':'')+
  '<div class="mix">'+mix.map((v,i)=>i===6&&!v?'':'<div><span style="color:'+colors[i]+'">■ '+names[i]+'</span><b>'+v.toLocaleString()+'</b></div>').join('')+'</div>'+
  '<h3>Recent games</h3><table><thead><tr><th>Puzzle</th><th>Date</th><th>Score</th><th>Group avg</th><th>Rank</th></tr></thead><tbody>'+
  recent.slice().reverse().map(g=>'<tr><td>#'+g.id+'</td><td>'+date(g.day)+'</td><td class="teal">'+g.score+'</td><td>'+fmt(g.mean)+'</td><td>'+g.place+'/'+g.count+'</td></tr>').join('')+'</tbody></table>';
}
function trendChart(recent){
 const peak=Math.max(100,Math.ceil(Math.max(...recent.flatMap(g=>[g.score,g.mean]))/100)*100);
 const x=i=>recent.length===1?180:47+244*i/(recent.length-1),y=v=>121-96*v/peak;
 let svg='<svg class="historyChart trace" tabindex="0" viewBox="0 0 320 150" role="img" aria-label="Most recent scores versus group averages, detailed in the table below" font-family="monospace" font-size="10" fill="#98b7cd">';
 for(const n of [0,peak/2,peak])svg+='<path stroke="#254254" d="M32 '+y(n)+'H308"/><text text-anchor="end" x="27" y="'+(y(n)+3)+'">'+n+'</text>';
 for(const key of ['mean','score']){
  const mine=key==='score',color=mine?'#47e8dc':'#ff779a';
  svg+='<polyline points="'+recent.map((g,i)=>x(i)+','+y(g[key])).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="2" stroke-dasharray="'+(mine?'none':'4 4')+'"/>';
  recent.forEach((g,i)=>{
   if(mine)svg+='<g data-x="'+x(i)/320+'" data-trace="#'+g.id+' · '+g.score+' pts&#10;Group avg · '+fmt(g.mean)+'"></g>';
   svg+='<circle cx="'+x(i)+'" cy="'+y(g[key])+'" r="'+(mine?3:4.5)+'" fill="'+color+'"><title>#'+g.id+' · '+fmt(g[key])+'</title></circle>';
   if(mine&&(recent.length<=6||!i||i===recent.length-1))svg+='<text x="'+x(i)+'" y="139" text-anchor="middle">#'+g.id+'</text><text x="'+x(i)+'" y="'+(y(g.score)-8)+'" text-anchor="middle" fill="'+color+'">'+g.score+'</text>';
  });
 }
 return svg+'</svg>';
}
function matchupPicker(player){
 const others=players.filter(p=>p.id!==player.id&&p.games.length)
  .sort((a,b)=>a.label.localeCompare(b.label));
 if(!others.length)return '';
 return '<div id="duel"><div class="row"><label for="opponent"><b>Head-to-head</b></label>'+
  '<select id="opponent"><option value="">Pick a teammate</option>'+
  others.map(p=>'<option value="'+p.id+'">'+p.label+'</option>').join('')+
  '</select></div><div id="matchup" aria-live="polite"></div></div>';
}
function matchup(player,opponent){
 const otherScores=new Map(opponent.games.map(g=>[g[2],g[1]]));
 const rounds=player.games.filter(g=>otherScores.has(g[2]))
  .map(([,score,id])=>({id,score,other:otherScores.get(id)}));
 const count=rounds.length;
 if(!count)return '<p class="comparison">No shared puzzles yet.</p>';
 const wins=rounds.filter(r=>r.score>r.other).length;
 const losses=rounds.filter(r=>r.score<r.other).length;
 const ties=count-wins-losses;
 const mean=fmt(avg(rounds.map(r=>r.score)));
 const otherMean=fmt(avg(rounds.map(r=>r.other)));
 const record=(label,value,color,average)=>'<div class="'+color+'">'+label+'<strong>'+value+'</strong><small>'+average+'</small></div>';
 const rows=rounds.reverse().map(r=>'<tr><td>#'+r.id+'</td><td class="'+(r.score>r.other?'teal':'')+'">'+r.score+
  '</td><td class="'+(r.other>r.score?'pink':'')+'">'+r.other+'</td></tr>').join('');
 return '<div class="record">'+record(player.label,wins,'teal',mean+' avg')+
  record('Ties',ties,'','—')+record(opponent.label,losses,'pink',otherMean+' avg')+'</div>'+
  '<div class="bar">'+[wins,ties,losses].map((n,i)=>'<i style="width:'+100*n/count+'%;background:'+
   ['#47e8dc','#829bad','#ff779a'][i]+'"></i>').join('')+'</div>'+
  '<small>Wins across '+count+' shared puzzle'+(count===1?'':'s')+' · All time</small>'+
  '<details><summary>Score by puzzle</summary><table><thead><tr><th>Puzzle</th><th>'+player.label+
  '</th><th>'+opponent.label+'</th></tr></thead><tbody>'+rows+'</tbody></table></details>';
}
$('profileBody').onchange=e=>{
 if(e.target.id!=='opponent')return;
 const value=e.target.value;
 $('matchup').innerHTML=value===''?'':matchup(players[selected],players[Number(value)]);
};
const profile=$('profile');
$('profileClose').onclick=()=>profile.close();
profile.onclick=e=>{if(e.target===profile)profile.close()};
profile.onclose=()=>{returnTo?.focus({preventScroll:true});returnTo=null};
function openPlayer(id){
 selected=id;
 if(leaguePage==='Dashboard')showHistogram();
 $('profileName').textContent=players[selected].label;
 $('profileBody').innerHTML=profileContent(players[selected]);
 if(document.createElement&&$('collectible')){
  $('collectible').ontoggle=()=>{
   if(!$('collectible')?.open)return;
   paintCard($('printCard'),league.people[id]);
   $('saveCard').href=$('printCard').toDataURL('image/png');
  };
  if($('challenge'))$('challenge').onclick=()=>{
   const other=+$('challenge').dataset.rival;
   $('opponent').value=other;
   $('matchup').innerHTML=matchup(players[id],players[other]);
   $('duel').scrollIntoView({block:'center'});
  };
 }
 profile.showModal();
 profile.scrollTop=0;
 if(hasScreen)animateProfile(returnTo);
};
// Dashboard-only views. Never call the sync or messaging endpoints.
function mountOcean(){
 const motionSetting=matchMedia('(prefers-reduced-motion: reduce)');
 let frozen=motionSetting.matches;
 motionSetting.addEventListener?.('change',()=>{frozen=motionSetting.matches;animate()});
 let frame, history=[], school=[], offset=0, plotPoints=[];
 const shades=['#acd2e7','#3adcfb','#ff716e','#b596ff','#ffcc56'];
 const tint=v=>v==null?'#849cb1':shades[v<=150?0:v<=250?1:v<=350?2:v<450?3:4];
 $('depths').ontoggle=terrain;
 function animate(){
  $('tank').classList.toggle('still',frozen);
  $('motion').disabled=motionSetting.matches;
  $('motion').textContent=motionSetting.matches?'Motion off':frozen?'Resume':'Pause';
 }
 $('motion').onclick=()=>{frozen=!frozen;animate()};
 $('scale').innerHTML=['0–150','151–250','251–350','351–449','450+'].map((v,i)=>'<span style="color:'+shades[i]+'">■ '+v+'</span>').join('');
 function aquarium(high){
  const tank=$('tank');
  const weekly=players.map(p=>sum(p.games.filter(g=>g[0]>=data.monday).map(g=>g[1])));
  const lead=Math.max(0,...weekly);
  const list=[...school].sort((a,b)=>b.total-a.total||Number(!!b.games.length)-Number(!!a.games.length)||a.label.localeCompare(b.label));
  tank.style.height=list.length*68+70+'px';
  let art='<svg id="reef" viewBox="0 0 600 74" preserveAspectRatio="none" shape-rendering="crispEdges">';
  for(let i=0;i<60;i++){
   const y=46+Math.round(10*Math.sin(i*.42));
   art+='<path fill="#10304a" d="M'+i*10+' '+y+'h10v36h-10z"/>';
   if(i%6===0)art+='<path fill="'+(i%4?'#167483':'#614579')+'" d="M'+i*10+' '+y+'v-26h3v14h4v-8h3v11h-7v12z"/>';
   art+='<path fill="#06182b" d="M'+i*10+' '+(y+7+i%4*3)+'h10v30h-10z"/>';
  }
  art+='</svg>';
  for(let i=0;i<(compact?14:32);i++)art+='<i class="foam" style="left:'+i*37%100+'%;width:'+(3+i%7)+'px;aspect-ratio:1;animation-delay:-'+(i*3.31%14)+'s"></i>';
  tank.innerHTML=art;
  list.forEach((p,i)=>{
   const b=document.createElement('button'),level=document.createElement('div');
   const rank=p.games.length?1+list.filter(q=>q.total>p.total).length:0;
   level.className='level';level.dataset.swimmerName=p.label;level.classList.toggle('isMine',p.label===pinned);
   level.style.setProperty('--medal',['#ffda72','#e5ebff','#ffb381'][rank-1]||'#99bfd4');
   const status=!p.last?'No scores':p.gap>=4?'Inactive':p.gap?'Pending':'Submitted';
   const stage=stageFor(league.people[p.id]);
   const crown=lead>0&&weekly[p.id]===lead;
   const size=26+17*Math.sqrt(p.total/high);
   b.className='fish';b.dataset.id=p.id;
   const period=Math.max(7,Math.min(26,(tank.clientWidth-210)/19))*(1+(i*7%11)*.045);
   b.style.cssText='--period:'+period+'s;--phase:-'+period*((i*.382+.17)%1)+'s';
   level.innerHTML='<b>'+(rank?'#'+rank:'—')+'</b><span>'+(rank?p.total.toLocaleString()+' pts':'—')+'<small>'+status+'</small></span><div class="channel"></div>';
   b.title=p.label+' · '+stage.name+' · '+status+' · '+fmt(p.mean)+' avg · '+p.total+' pts'+(crown?' · Weekly leader':'');
   b.setAttribute('aria-label',b.title);
   b.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 22" width="'+size+'" shape-rendering="crispEdges" style="opacity:'+(p.gap>=4 ? .52 : 1)+'">'+
    (crown?'<path fill="#ffd45b" d="M7 0l3 2 2-2 2 2 3-2v4H7z"/>':'')+
    (stage.index?evolvedSprite(stage,tint(p.mean)):
    '<g><path fill="'+tint(p.mean)+'" d="M0 5h7v1H0zm7 1h3v2H7zM2 8h14v1h3v2h2v3h2v4h-3v2h-4v-3h2v-3h-5v2h-2v-2H9v3H7v-3H4v-2H2z"/>'+
    '<path fill="#fff8" d="M3 8h12v1H3zm12 1h3v1h-3z"/><path fill="#031627" d="M5 10h2v2H5zm7-1h1v5h-1zm4 1h1v4h-1zm3 3h2v1h-2z"/><path fill="#05203955" d="M4 13h14v1H4zm14 1h3v2h-3z"/></g>')+'</svg>'+
    '<span>'+p.label+'</span>';
   level.querySelector('.channel').append(b);
   tank.append(level);
  });
  if(!list.length)tank.textContent='Waiting for the roster';
  animate();
 }
 function stop(){
  cancelAnimationFrame(frame);frame=0;
  $('pool').classList.remove('running');$('replay').textContent='▶ Replay';
 }
 function race(high){
  const clock=$('clock'),pool=$('pool');
  const lanes=school.filter(p=>p.games.length);
  pool.innerHTML=lanes.length?'':'<div class="empty">No scores yet for this period.</div>';
  const ids=[...new Set(lanes.flatMap(p=>p.games.map(g=>g[2])))].sort((a,b)=>a-b);
  const entries=lanes.map((p,index)=>{
   const lane=document.createElement('button');
   lane.className='lane';lane.dataset.id=p.id;lane.classList.toggle('isMine',p.label===pinned);
   lane.innerHTML='<b><span class="place"></span>'+p.label+'</b><span class="water"><i class="wake"></i><svg class="racer" viewBox="0 0 30 22" shape-rendering="crispEdges"><path fill="#baffff" d="M0 9h6v2H0zm2 6h9v2H2z"/><path fill="var(--ink)" d="M5 12h5V9h10V6h7v7h-6v2H5z"/><path fill="#031527" d="M24 9h4v2h-4z"/><path class="stroke" fill="#ffe6c2" d="M16 10V4h7v3h-4v3z"/></svg></span><strong style="color:var(--ink)"></strong>';
   pool.append(lane);
   const totals=[0],scores=new Map(p.games.map(g=>[g[2],g[1]]));
   for(const id of ids)totals.push(totals.at(-1)+(scores.get(id)||0));
   return {lane,totals,p,y:index,speed:0,target:index,place:lane.querySelector('.place'),points:lane.querySelector('strong'),
    wake:lane.querySelector('.wake'),sprite:lane.querySelector('svg')};
  });
  clock.max=ids.length;clock.value=ids.length;
  clock.disabled=$('replay').disabled=!ids.length;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  // Critically damped motion carries velocity through consecutive overtakes.
  // Keep the DOM in rank order, then offset each lane to its current visual position.
  let glide=0,lastMove=0;
  function position(e){
   e.lane.style.transform='translate3d(0,'+((e.y-e.target)*100)+'%,0)';
  }
  function move(now){
   glide=0;
   if(!pool.contains(entries[0]?.lane))return;
   const dt=Math.max(0,Math.min(.04,(now-lastMove)/1000));
   lastMove=now;
   let moving=false;
   for(const e of entries){
    if(e.y===e.target&&!e.speed)continue;
    const distance=e.y-e.target,omega=9,decay=Math.exp(-omega*dt);
    const impulse=e.speed+omega*distance;
    const delta=(distance+impulse*dt)*decay-distance;
    const limit=12*dt;
    e.y+=Math.max(-limit,Math.min(limit,delta));
    e.speed=Math.max(-12,Math.min(12,(e.speed-omega*impulse*dt)*decay));
    if(reduced.matches||(Math.abs(e.y-e.target)<.002&&Math.abs(e.speed)<.03)){
     e.y=e.target;e.speed=0;
    }else moving=true;
    position(e);
   }
   if(moving)glide=requestAnimationFrame(move);
  }
  function paint(v=+clock.value){
   const k=Math.floor(v);
   const lap=(ids.length?(v?'Through #'+ids[Math.ceil(v)-1]:'At the blocks')+' · ':'')+tabs[range].textContent+' · '+entries.length+' swimmers';
   if($('lap').textContent!==lap)$('lap').textContent=lap;
   for(const e of entries){
    const a=e.totals[k],b=e.totals[k+1]??a;
    e.score=a+(b-a)*(v-k);
    e.val=Math.round(e.score);
   }
   entries.sort((a,b)=>v?b.val-a.val:b.totals[1]-a.totals[1]||a.p.label.localeCompare(b.p.label));
   if(entries.some((e,i)=>e.target!==i)){
    const focused=document.activeElement;
    entries.forEach((e,i)=>{
     if(pool.children[i]!==e.lane)pool.insertBefore(e.lane,pool.children[i]);
     e.target=i;
     if(reduced.matches){e.y=i;e.speed=0}
     position(e);
    });
    if(focused?.parentNode===pool&&document.activeElement!==focused)focused.focus({preventScroll:true});
    if(!glide&&!reduced.matches){lastMove=performance.now();glide=requestAnimationFrame(move)}
   }
   let rank=0;
   entries.forEach(({lane,p,val,score,points,wake,sprite,place},i)=>{
    if(!i||val!==entries[i-1].val)rank=i+1;
    const x=score/high,number=v?'#'+rank:'—';
    if(place.textContent!==number||points.textContent!==String(val)){
     if(place.textContent!==number){
      place.textContent=number;
      lane.style.setProperty('--ink',v&&rank<=3?['#ffce58','#d4e4ed','#ff9565'][rank-1]:'#50e7df');
      lane.style.zIndex=entries.length-rank+1;
     }
     points.textContent=val;
     lane.title=number+' · '+p.label+' · '+val+' points';
    }
    wake.style.transform='scaleX('+x+')';
    sprite.style.transform='translateX(calc('+x*100+'cqw - '+x*100+'%))';
   });
  }
  clock.oninput=()=>{stop();paint()};
  $('replay').onclick=()=>{
   if(frame){stop();$('replay').textContent='▶ Resume';return}
   if(+clock.value>=ids.length)clock.value=0;
   const initial=+clock.value;
   if(!initial)paint(0);
   const duration=Math.min(60000,2600+ids.length*1850);
   let elapsed=!initial&&!reduced.matches?-850:0,last=performance.now();
   pool.classList.add('running');$('replay').textContent='Ⅱ Pause';
   function tick(now){
    elapsed+=Math.max(0,Math.min(50,now-last));last=now;
    const v=Math.min(ids.length,initial+Math.max(0,elapsed)*ids.length/duration);
    clock.value=v;
    paint(v);
    if(v<ids.length)frame=requestAnimationFrame(tick);else stop();
   }
   frame=requestAnimationFrame(tick);
  };
  paint();
 }

 const canvas=$('terrain'),focus=$('focusFish'),timeline=$('timeline');
 let timer=0,drag=null,paintFrame=0;
 function halt(){
  clearInterval(timer);timer=0;$('grow').textContent='▶ Replay';
 }
 function landscape(ids,mode){
  const roster=[...school].sort((a,b)=>a.label.localeCompare(b.label));
  const n=mode==='rare'?7:mode==='dist'?14:roster.length;
  const names=Array.from({length:n},(_,j)=>mode==='dist'?(j*50+'–'+(j===13?700:j*50+49)):mode==='rare'?'Q'+(j+1):mode==='players'?roster[j].label:'Place '+(j+1));
  const index=new Map(ids.map(id=>[id,[]]));
  for(const p of roster)for(const g of p.games)index.get(g[2])?.push({p,v:g[1]});
  const raw=ids.map(id=>{
   const games=index.get(id),stats=data.questionStats?.[id];
   const row=Array(n).fill(null);
   if(mode==='dist'){
    for(let j=0;j<n;j++)row[j]={v:0};
    for(const g of games)if(g.v>=0&&g.v<=700)row[Math.min(13,Math.floor(g.v/50))].v++;
   }else if(mode==='rare'){
    if(stats?.count)stats.totals.forEach((total,j)=>row[j]={v:total/stats.count,count:stats.count});
   }else if(mode==='rank'){
    games.sort((a,b)=>b.v-a.v).forEach((g,j)=>row[j]=g);
   }else{
    for(const g of games)row[roster.indexOf(g.p)]=g;
   }
   return row;
  });
  return {raw,n,names};
 }
 // Evaluate a separable Gaussian on a fine grid. Missing observations carry no weight.
 function weights(n,steps,sigma){
  return Array.from({length:steps+1},(_,i)=>{
   const pos=(i/steps)*n-.5;
   if(!sigma)return [[Math.min(n-1,Math.round(pos)),1]];
   const a=[];
   for(let j=Math.max(0,Math.floor(pos-3*sigma));j<=Math.min(n-1,Math.ceil(pos+3*sigma));j++)
    a.push([j,Math.exp(-.5*((pos-j)/sigma)**2)]);
   return a;
  });
 }
 function surfaceGrid(raw,n,blur,W,H){
  const wx=weights(raw.length,W,[0,.37,.65,1.12][blur]),wy=weights(n,H,[0,.48,.88,1.6][blur]);
  const cols=wx.map(list=>Array.from({length:n},(_,j)=>{
   let v=0,m=0;
   for(const [i,k] of list)if(raw[i][j]){v+=k*raw[i][j].v;m+=k}
   return [v,m];
  }));
  return wy.map((list,y)=>cols.map((col,x)=>{
   const ix=Math.min(raw.length-1,Math.floor(x*raw.length/W)),iy=Math.min(n-1,Math.floor(y*n/H));
   if(!raw[ix][iy])return null;
   let v=0,m=0;
   for(const [j,k] of list){v+=k*col[j][0];m+=k*col[j][1]}
   return m?v/m:null;
  }));
 }
 const palette=[[9,34,57],[18,105,149],[49,221,208],[168,135,255],[255,206,103]];
 function shade(t){
  const q=Math.min(3.9999,t*4),i=Math.floor(q);
  return 'rgb('+palette[i].map((a,k)=>Math.round(a+(palette[i+1][k]-a)*(q-i))).join(',')+')';
 }
 function terrain(){
  if(leaguePage!=='Dashboard'||!$('depths').open){halt();return}
  const w=canvas.clientWidth,h=canvas.clientHeight,r=Math.min(devicePixelRatio,compact?1.5:2);
  canvas.width=w*r;canvas.height=h*r;
  const ctx=canvas.getContext('2d');ctx.scale(r,r);
  const end=history.length?+timeline.value:0;
  offset=Math.max(0,end-14);
  const ids=history.slice(offset,end),mode=$('land').value,blur=$('blurLevel').selectedIndex,cam=$('viewAngle').selectedIndex;
  $('older').disabled=!offset;$('newer').disabled=end>=history.length;
  $('through').textContent=end?'#'+ids.at(-1):'—';
  $('grow').disabled=timeline.disabled=history.length<2;
  $('personTool').hidden=mode!=='players';
  $('bearing').disabled=$('tilt').disabled=cam!==0;
  const axes={dist:'Score band · Height by player count',rare:'Question 1–7 · Height by mean answer points',players:'Player · Height by score',rank:'Daily finishing position · Height by score'};
  $('axisInfo').textContent='Puzzle × '+axes[mode]+(cam===0?' · Drag to rotate':'');
  const {raw,n,names}=landscape(ids,mode),nx=ids.length;
  plotPoints=[];
  const count=raw.filter(row=>row.some(Boolean)).length;
  $('low').textContent='0';$('high').textContent='';
  if(!count){
   $('readout').textContent=mode==='rare'?'Rarity needs a verified seven-emoji row. Older scores may only have totals.':'No scores in this period.';
   ctx.fillStyle='#9cdadf';ctx.textAlign='center';ctx.font='14px monospace';ctx.fillText('No data in this view',w/2,h/2);
   return;
  }
  $('readout').textContent='#'+ids[0]+' – #'+ids.at(-1)+' · Tap for raw values'+(mode==='rare'?' · '+count+'/'+nx+' puzzles with answer order':'');
  const W=70,H=Math.max(56,n*3),grid=surfaceGrid(raw,n,blur,W,H);
  const peak=Math.max(.01,...grid.map(row=>Math.max(...row)));
  $('high').textContent=fmt(peak)+(mode==='dist'?' players':' pts')+(blur?' · smoothed':'');
  if(cam===2){$('low').textContent='#'+ids[0];$('high').textContent='#'+ids.at(-1)}
  const angle=cam===2?-Math.PI/2:cam===1?0:$('bearing').value*Math.PI/180;
  const elevation=cam===1?Math.PI/2:cam===2?0:$('tilt').value*Math.PI/180;
  const c=Math.cos(angle),s=Math.sin(angle),sin=Math.sin(elevation),cos=Math.cos(elevation);
  const depth=cam===2?1:.82,amp=.46;
  const scale=Math.min((w-54)/(Math.abs(c)+Math.abs(s)*depth),(h-68)/((Math.abs(s)+Math.abs(c)*depth)*sin+amp*cos))*$('zoom').value/100;
  const project=(i,j,v)=>{
   const x=i-.5,z=(j-.5)*depth;
   return [w/2+scale*(x*c-z*s),h/2+scale*((x*s+z*c)*sin+(.5-v/peak)*amp*cos)];
  };
  const path=pts=>{ctx.beginPath();for(const [x,y] of pts)ctx.lineTo(x,y)};
  const line=(pts,color,size=1)=>{path(pts);ctx.strokeStyle=color;ctx.lineWidth=size;ctx.stroke()};
  const fill=(pts,color)=>{path(pts);ctx.closePath();ctx.fillStyle=color;ctx.fill()};
  const base=(x,y)=>project(x,y,0);
  fill([base(0,0),base(1,0),base(1,1),base(0,1)],'#061828');
  for(let i=0;i<=10;i++){
   line([base(i/10,0),base(i/10,1)],'#21506a',.6);
   line([base(0,i/10),base(1,i/10)],'#21506a',.6);
  }
  // In profile each puzzle is a separate silhouette, with the newest in front.
  if(cam===2){
   for(let i=0;i<nx;i++){
    const x=Math.round((i+.5)*W/nx);
    let run=[];
    const finish=()=>{
     if(!run.length)return;
     const color=shade(nx===1?1:.22+.78*i/(nx-1));
     ctx.globalAlpha=.06;
     fill([...run,[run.at(-1)[0],base(0,0)[1]],[run[0][0],base(0,0)[1]]],color);
     ctx.globalAlpha=1;line(run,color,i===nx-1?2.4:1.15);run=[];
    };
    grid.forEach((row,y)=>{if(row[x]==null)finish();else run.push(project(x/W,y/H,row[x]))});
    finish();
   }
  }else{
   const pts=grid.map((row,j)=>row.map((v,i)=>v==null?null:project(i/W,j/H,v)));
   for(let j=0;j<H;j++)for(let k=0;k<W;k++){
    const i=s<0?W-1-k:k;
    const quad=[pts[j][i],pts[j][i+1],pts[j+1][i+1],pts[j+1][i]];
    if(quad.some(q=>!q))continue;
    const v=(grid[j][i]+grid[j][i+1]+grid[j+1][i+1]+grid[j+1][i])/4;
    const color=shade(v/peak);
    fill(quad,color);ctx.lineWidth=.8;ctx.strokeStyle=color;ctx.stroke();
    if(j%4===0)line([quad[0],quad[1]],'#dbffff70',.7);
    if(i%5===0)line([quad[0],quad[3]],'#c0faff55',.65);
   }
  }
  raw.forEach((row,i)=>row.forEach((cell,j)=>{
   if(!cell)return;
   const x=(i+.5)/nx,z=(j+.5)/n;
   const v=grid[Math.round(z*H)][Math.round(x*W)]??cell.v;
   const top=project(x,z,v);
   const label='#'+ids[i]+' · '+names[j]+(mode==='rank'?' · '+cell.p.label:'')+' · '+fmt(cell.v)+(mode==='dist'?(cell.v===1?' player':' players'):mode==='rare'?' avg pts · '+cell.count+' rows':' pts');
   if(mode==='players'&&focus.value!==''){
    if(cell.p.id!==+focus.value)return;
    ctx.beginPath();ctx.arc(...top,4,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#072438';ctx.lineWidth=1;ctx.stroke();
   }
   plotPoints.push({top,label});
  }));
  ctx.font='11px monospace';ctx.textAlign='center';ctx.fillStyle='#d9f9ff';ctx.shadowColor='#03142a';ctx.shadowBlur=4;
  function label(text,[x,y],dy){
   const m=ctx.measureText(text).width/2+4;
   ctx.fillText(text,Math.max(m,Math.min(w-m,x)),Math.max(14,Math.min(h-6,y+dy)));
  }
  if(cam!==2)for(const i of new Set([0,nx-1]))label('#'+ids[i],base((i+.5)/nx,1),17);
  const side=s>=0?0:1;
  for(const j of new Set([0,Math.floor(n/2),n-1])){
   const name=mode==='dist'?(j===13?'700':String(j*50)):names[j];
   const pos=mode==='dist'?(j===13?1:j/n):(j+.5)/n;
   const point=base(side,pos);
   if(cam!==2)point[0]+=side?15:-15;
   label(name,point,cam===2?17:-5);
  }
  if(cam===2)$('axisInfo').textContent=axes[mode]+' · One line per puzzle, newest in gold';
 }
 function queuePaint(){
  if(!paintFrame)paintFrame=requestAnimationFrame(()=>{paintFrame=0;terrain()});
 }
 function inspect(e){
  const rect=canvas.getBoundingClientRect();let best=38;
  for(const {top,label} of plotPoints){
   const d=Math.hypot(e.clientX-rect.left-top[0],e.clientY-rect.top-top[1]);
   if(d<best){best=d;$('readout').textContent=label}
  }
 }
 canvas.onpointerdown=e=>{
  drag=[e.clientX,e.clientY,+$('bearing').value,+$('tilt').value];
  canvas.setPointerCapture(e.pointerId);
 };
 canvas.onpointermove=e=>{
  if(!drag){inspect(e);return}
  if($('viewAngle').selectedIndex!==0)return;
  $('bearing').value=drag[2]+(e.clientX-drag[0])*.4;
  $('tilt').value=drag[3]-(e.clientY-drag[1])*.3;
  queuePaint();
 };
 canvas.onpointerup=e=>{
  if(drag&&Math.hypot(e.clientX-drag[0],e.clientY-drag[1])<6){
   if(paintFrame){cancelAnimationFrame(paintFrame);paintFrame=0;terrain()}
   inspect(e);
  }
  drag=null;
 };
 canvas.onpointercancel=()=>drag=null;
 for(const id of ['bearing','tilt','zoom'])$(id).oninput=queuePaint;
 for(const id of ['land','blurLevel','viewAngle','focusFish'])$(id).onchange=terrain;
 timeline.oninput=()=>{halt();terrain()};
 $('older').onclick=()=>{halt();timeline.value=Math.max(14,+timeline.value-14);terrain()};
 $('newer').onclick=()=>{halt();timeline.value=Math.min(history.length,+timeline.value+14);terrain()};
 $('grow').onclick=()=>{
  if(timer){halt();$('grow').textContent='▶ Resume';return}
  if(+timeline.value>=history.length)timeline.value=1;
  terrain();$('grow').textContent='Ⅱ Pause';
  timer=setInterval(()=>{
   timeline.value=+timeline.value+1;terrain();
   if(+timeline.value>=history.length)halt();
  },Math.max(240,Math.min(900,18000/history.length)));
 };
 $('pool').onclick=$('tank').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  stop();returnTo=b;openPlayer(+b.dataset.id);
 };
 return (ranked,high)=>{
  stop();
  if(!ranked){halt();return}
  school=ranked;
  history=[...new Set(school.flatMap(p=>p.games.map(g=>g[2])))].sort((a,b)=>a-b);
  halt();timeline.max=Math.max(1,history.length);timeline.value=timeline.max;
  const name=focus.selectedOptions[0]?.textContent;
  focus.replaceChildren(new Option('All swimmers',''));
  school.forEach(p=>focus.add(new Option(p.label,p.id,false,p.label===name)));
  race(high);aquarium(high);terrain();
 };
}
// Local preferences never go into the score archive or the Teams requests.
function getPreference(key){
 try{return localStorage.getItem('krillion.'+key)||''}catch{return ''}
}
function setPreference(key,value){
 try{if(value)localStorage.setItem('krillion.'+key,value);else localStorage.removeItem('krillion.'+key)}catch{}
}
function preferredIndex(list,label){
 return label?list.findIndex(p=>p.label===label):-1;
}
function scoreChanges(previous,current){
 const byName=new Map(previous.map(p=>[p.label,new Map(p.games.map(g=>[g[2],g[1]]))]));
 return new Set(current.filter(p=>p.games.some(g=>byName.get(p.label)?.get(g[2])!==g[1])).map(p=>p.label));
}
function seedPins(){
 const pin=$('pin');
 if(!pin?.replaceChildren)return;
 pin.replaceChildren(new Option('My swimmer',''));
 for(const p of [...players].sort((a,b)=>a.label.localeCompare(b.label)))pin.add(new Option(p.label,p.label));
 pin.value=preferredIndex(players,pinned)>=0?pinned:'';
 pin.classList.toggle('chosen',!!pin.value);
}
function paintPersonal(){
 const box=$('personal'),p=players[preferredIndex(players,pinned)];
 box.hidden=!p;
 if(!p)return;
 const current=p.games.find(g=>g[0]===today);
 const weekly=players.map(q=>sum(q.games.filter(g=>g[0]>=data.monday).map(g=>g[1])));
 const total=weekly[p.id],played=p.games.some(g=>g[0]>=data.monday);
 $('personalName').textContent=p.label+' · '+(current?current[1]+' pts today':'No score today');
 $('personalScore').textContent=played?'#'+(1+weekly.filter(v=>v>total).length)+' this week · '+total.toLocaleString()+' pts':'Waiting for this week’s first score';
}
function trackTab(container){
 const active=container.querySelector('button[aria-pressed="true"]');
 if(!active||!active.offsetWidth)return;
 for(const [key,value] of Object.entries({x:active.offsetLeft,y:active.offsetTop,w:active.offsetWidth,h:active.offsetHeight}))
  container.style.setProperty('--nav-'+key,value+'px');
 container.classList.add('tracked');
}
function repositionTabs(){
 trackTab($('leagueNav'));
 if(leaguePage==='Dashboard')trackTab(document.querySelector('.tabs'));
}
function animateNumber(el,start=0){
 const label=el.textContent;
 const match=/^(#?)([0-9,]+(?:[.][0-9]+)?)(%| pts| [/] [0-9]+)?$/.exec(label);
 if(!match||!canMove())return;
 const value=Number(match[2].replaceAll(',',''));
 if(!Number.isFinite(value)||value===start)return;
 const decimals=match[2].includes('.')?1:0;
 const format=new Intl.NumberFormat('en-US',{maximumFractionDigits:decimals,minimumFractionDigits:decimals,useGrouping:match[2].includes(',')});
 const begin=performance.now();
 let last=label;
 function step(now){
  if(!el.isConnected||el.textContent!==last)return;
  const t=Math.min(1,Math.max(0,(now-begin)/540));
  last=t===1||!canMove()?label:match[1]+format.format(start+(value-start)*(1-(1-t)**3))+(match[3]||'');
  el.textContent=last;
  if(t<1&&canMove())requestAnimationFrame(step);
 }
 requestAnimationFrame(step);
}
function revealPanel(panel,dir=1){
 if(!canMove()||!panel?.animate)return;
 panel.getAnimations().forEach(a=>a.cancel());
 panel.animate([{opacity:.22,transform:'translate('+dir*12+'px,6px)'},{opacity:1,transform:'none'}],
  {duration:310,easing:'cubic-bezier(.17,.75,.22,1)'});
}
function animateProfile(origin){
 if(!canMove()||!origin?.getBoundingClientRect||!profile.animate)return;
 const a=origin.getBoundingClientRect(),b=profile.getBoundingClientRect();
 const dx=a.x+a.width/2-b.x-b.width/2,dy=a.y+a.height/2-b.y-b.height/2;
 profile.animate([{transform:'translate('+dx+'px,'+dy+'px) scale(.18)',opacity:.12,borderRadius:'60px'},
 {transform:'translate(0,0) scale(1)',opacity:1,borderRadius:'18px'}],{duration:360,easing:'cubic-bezier(.2,.82,.2,1)'});
 profile.querySelectorAll('.metrics b').forEach(el=>animateNumber(el));
}
function decorateLeague(){
 if(!hasScreen)return;
 repositionTabs();
 const panel=$('leaguePanel');
 if(panel.hidden)return;
 panel.querySelectorAll('.standing').forEach((el,i)=>{
  el.classList.toggle('isMine',players[+el.dataset.profile]?.label===pinned);
  if(i<8&&leaguePage!=='Odds'){
   animateNumber(el.querySelector('strong'));
   if(el.querySelector('.number')?.textContent.startsWith('#'))animateNumber(el.querySelector('.number'));
  }
 });
 if(canMove()){
  const ceremony=panel.querySelector('.ceremony');
  if(ceremony)for(let i=0;i<(compact?10:23);i++){
   const star=document.createElement('i');
   star.className='spark';
   star.style.cssText='--sx:'+(i*41%96)+'%;--lag:'+(i*17%50+18)+'0ms;--spec:'+['#78fff2','#ffd683','#e1f3ff'][i%3];
   ceremony.append(star);
  }
  panel.querySelectorAll('.readouts b,.reactor strong').forEach(el=>animateNumber(el));
 }
}
function decorateHome(){
 if(!hasScreen)return;
 paintPersonal();repositionTabs();
 $('stats').querySelectorAll('strong').forEach((el,i)=>{
  const start=$('stats').dataset['previous'+i];
  animateNumber(el,Number(start)||0);
  $('stats').dataset['previous'+i]=parseFloat(el.textContent)||0;
 });
}
function positions(){
 const old=new Map();
 if(!hasScreen||!canMove())return old;
 for(const el of document.querySelectorAll('.lane,.level,.standing')){
  const label=el.dataset.swimmerName||players[+(el.dataset.id??el.dataset.profile)]?.label;
  if(label)old.set(el.classList[0]+':'+label,el.getBoundingClientRect().top);
 }
 return old;
}
function showChanges(old,changed){
 if(!hasScreen||!canMove())return;
 const moving=[];
 for(const el of document.querySelectorAll('.lane,.level,.standing')){
  const label=el.dataset.swimmerName||players[+(el.dataset.id??el.dataset.profile)]?.label;
  if(!label)continue;
  const y=old.get(el.classList[0]+':'+label);
  if(y!=null)moving.push([el,y-el.getBoundingClientRect().top]);
  if(changed.has(label)&&el.animate)el.animate([{boxShadow:'inset 0 0 0 2px #64fff2',backgroundColor:'#15525d'},{boxShadow:'inset 0 0 0 2px transparent'}],{duration:1900});
 }
 for(const [el,d] of moving)if(Math.abs(d)>1&&el.animate)el.animate([{translate:'0 '+d+'px'},{translate:'0 0'}],{duration:640,easing:'cubic-bezier(.22,.72,.18,1)'});
}
function replaceSnapshot(next){
 if(!next||!Array.isArray(next.players)||!next.today)throw Error('Missing score snapshot');
 const old=positions(),changed=scoreChanges(players,next.players);
 const selectedName=players[selected]?.label;
 data=next;
 loadDashboard();
 selected=preferredIndex(players,selectedName);
 if(selected<0)selected=preferredIndex(players,pinned);
 draw();
 showChanges(old,changed);
 return changed.size;
}
function setupPersonal(){
 $('pin').onchange=e=>{
  pinned=e.target.value;
  setPreference('swimmer',pinned);
  selected=preferredIndex(players,pinned);
  $('pin').classList.toggle('chosen',!!pinned);
  draw();
 };
 $('personalOpen').onclick=e=>{
  const id=preferredIndex(players,pinned);
  if(id>=0){returnTo=e.currentTarget;openPlayer(id)}
 };
 const touch=$('touchMode');
 if(typeof navigator.vibrate==='function'&&matchMedia('(pointer: coarse)').matches){
  touch.hidden=false;
  let enabled=getPreference('touch')==='on';
  touch.setAttribute('aria-pressed',enabled);
  touch.onclick=()=>{enabled=!enabled;touch.setAttribute('aria-pressed',enabled);setPreference('touch',enabled?'on':'')};
  document.addEventListener('click',e=>{if(enabled&&e.isTrusted&&e.target.closest('button,summary'))navigator.vibrate(9)});
 }
}
function setupSea(){
 const sun=$('sunlit'),light=$('halo');
 document.body.classList.toggle('compact',compact);
 for(let i=0;i<(compact?10:26);i++){
  const particle=document.createElement('i');
  particle.style.cssText='left:'+(i*31%101)+'%;width:'+(1+i%3)+'px;aspect-ratio:1;--life:'+(15+i%11)+'s;--lag:-'+(i*1.89%18)+'s';
  $('plankton').append(particle);
 }
 let pending=0;
 function depth(){
  pending=0;
  const max=Math.max(1,document.documentElement.scrollHeight-innerHeight);
  sun.style.opacity=String(Math.max(.09,1-.91*Math.min(1,Math.max(0,scrollY/max))));
 }
 function queue(){if(!pending)pending=requestAnimationFrame(depth)}
 addEventListener('scroll',queue,{passive:true});
 if(typeof ResizeObserver==='function')new ResizeObserver(queue).observe(document.querySelector('main'));
 queue();
 let glow=0;
 function illuminate(e){
  if(!canMove()||e.target.closest('dialog'))return;
  light.style.transform='translate3d('+(e.clientX-200)+'px,'+(e.clientY-200)+'px,0)';
  light.style.opacity='1';
  clearTimeout(glow);glow=setTimeout(()=>light.style.opacity='0',1000);
 }
 document.addEventListener('pointerdown',illuminate,{passive:true});
 if(!compact)document.addEventListener('pointermove',illuminate,{passive:true});
 if(typeof IntersectionObserver==='function'){
  const observer=new IntersectionObserver(entries=>{for(const entry of entries)entry.target.classList.toggle('resting',!entry.isIntersecting)},{rootMargin:'100px'});
  observer.observe($('tank'));
 }
 document.addEventListener('visibilitychange',()=>document.body.classList.toggle('sleeping',document.hidden));
}
// Read saved public data only. Never initiate a Teams refresh on a timer.
function watchSavedScores(){
 let reading=false;
 const busy=()=>document.hidden||leaguePage!=='Dashboard'||profile.open||$('audit').open||$('refresh').disabled||
  $('pool').classList.contains('running')||$('depths').open||+$('clock').value<+$('clock').max||
  document.activeElement?.matches('select:focus-visible,input:focus-visible,.lane:focus-visible,.fish:focus-visible');
 async function check(){
  if(reading||busy())return;
  const previous=data,version=refreshVersion;
  const controller=new AbortController();
  const deadline=setTimeout(()=>controller.abort(),12000);
  reading=true;
  try{
   const res=await fetch('/dashboard/snapshot',{cache:'no-store',signal:controller.signal});
   if(!res.ok)return;
   const next=await res.json();
   if(busy()||data!==previous||version!==refreshVersion||!Array.isArray(next.players))return;
   const identical=next.today===today&&next.size===data.size&&JSON.stringify(next.players)===JSON.stringify(players,(k,v)=>k==='id'?undefined:v)&&
    JSON.stringify(next.questionStats)===JSON.stringify(data.questionStats);
   if(identical){
    if(next.sync!==data.sync){data.sync=next.sync;showSync()}
    return;
   }
   const n=replaceSnapshot(next);
   $('refreshStatus').textContent=n?'Saved scores updated for '+n+' swimmer'+(n===1?'':'s')+'.':'Dashboard updated.';
  }catch{ /* Preserve the last complete snapshot if offline. */ }
  finally{clearTimeout(deadline);reading=false}
 }
 setInterval(check,60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
}
function setupTraces(){
 let current=null,index=0,tip=null,timeout=0;
 function clear(){clearTimeout(timeout);tip?.remove();tip=null;current=null}
 function show(svg,i){
  const points=svg.querySelectorAll('[data-trace]');
  if(!points.length)return;
  if(current!==svg)clear();
  current=svg;index=Math.max(0,Math.min(points.length-1,i));
  const item=points[index],host=svg.parentElement;
  host.classList.add('traceBox');
  if(!tip){
   tip=document.createElement('div');tip.className='traceTip';tip.setAttribute('role','status');host.append(tip);
  }
  tip.textContent=item.dataset.trace;
  const bounds=svg.getBoundingClientRect(),outer=host.getBoundingClientRect();
  const marker=bounds.left-outer.left+bounds.width*Number(item.dataset.x);
  const left=Math.max(0,Math.min(host.clientWidth-tip.offsetWidth,marker-tip.offsetWidth/2));
  tip.style.left=left+'px';
  tip.style.top=(bounds.top-outer.top)+'px';
  tip.style.setProperty('--pointer',(marker-left)+'px');
  tip.style.setProperty('--height',Math.max(0,bounds.height-tip.offsetHeight-20)+'px');
  clearTimeout(timeout);timeout=setTimeout(clear,4000);
 }
 function inspect(e){
  const svg=e.target.closest('svg.trace');
  if(!svg||e.pointerType==='touch'&&e.type==='pointermove'&&!e.buttons)return;
  if(svg.closest('#mcResult')&&mcTimer!==null)return;
  const rect=svg.getBoundingClientRect();
  const x=(e.clientX-rect.left)/rect.width;
  let d=Infinity,i=0;
  svg.querySelectorAll('[data-trace]').forEach((p,k)=>{
   const delta=Math.abs(x-Number(p.dataset.x));
   if(delta<d){i=k;d=delta}
  });
  if(current!==svg||i!==index)show(svg,i);
 }
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('svg.trace'))clear();else inspect(e)},{passive:true});
 document.addEventListener('pointermove',inspect,{passive:true});
 document.addEventListener('pointerout',e=>{
  if(current&&e.pointerType==='mouse'&&current.contains(e.target)&&!current.contains(e.relatedTarget))clear();
 });
 document.addEventListener('keydown',e=>{
  if(!e.target.matches('svg.trace'))return;
  if(e.key==='Escape'&&current){clear();e.preventDefault();return}
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  show(e.target,e.key==='Home'?0:e.key==='End'?Infinity:current!==e.target?0:index+(e.key==='ArrowRight'?1:-1));
 });
 document.addEventListener('focusout',e=>{if(current===e.target)clear()});
}
const renderOcean=typeof document.createElement==='function'?mountOcean():null;

let width=innerWidth,resizeTimer;
window.onresize=()=>{
 if(width===innerWidth)return;
 width=innerWidth;
 clearTimeout(resizeTimer);
 resizeTimer=setTimeout(()=>{
  if(leaguePage==='Dashboard')draw();
  else if(hasScreen)repositionTabs();
 },120);
};
if(hasScreen){setupSea();setupTraces();setupPersonal();watchSavedScores()}
draw();
</script></html>`;
}
