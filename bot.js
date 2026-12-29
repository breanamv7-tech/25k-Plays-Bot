// J25k Picks – offer bot
// 1) Members who join through the AD invite get the 2-day free trial offer right away.
// 2) Everyone else (organic joins) gets the discounted day pass offer right away.
// 3) Organic members who haven't bought a day pass (or a plan) 48 hours later get the 2-day free trial offer.
// 4) Every DM a member sends the bot shows up in a private staff channel, one thread per member.
// 5) Anything staff type in that thread is sent back to the member as a DM from the bot.
// 6) Optional: Whop webhooks report real charges, failed payments, cancellations and revenue.

require("dotenv").config();
const {
  Client, Events, GatewayIntentBits, Partials, ChannelType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
} = require("discord.js");

const {
  DISCORD_TOKEN, TRIAL_URL,
  PRICE_AFTER_TRIAL = "$175/month (Monthly) or $55/week (Weekly)",
  TRIAL_LABEL = "Monthly $175/mo · 2 Days Free",
  TRIAL_URL_2, TRIAL_LABEL_2 = "Weekly $55/wk · 2 Days Free",
  AD_INVITE_CODE, PAID_ROLE_ID, WELCOME_CHANNEL_ID, STAFF_CHANNEL_ID, FREE_ROLE_ID,
  DAYPASS_URL, DAYPASS_PRICE = "$6.99", DAYPASS_REGULAR_PRICE = "$10", DAYPASS_ROLE_ID,
  TRIAL_FOLLOWUP_HOURS = "9999",
  METRICS_CHANNEL_ID, REPORT_TIMEZONE = "America/Denver", REPORT_TIME = "23:55",
  DATA_DIR = "./data",
  WHOP_WEBHOOK_SECRET, WHOP_API_KEY, WHOP_ALERTS = "on",
  WHOP_MONTHLY_IDS, WHOP_WEEKLY_IDS, WHOP_DAYPASS_IDS,
  PORT = "3000",
  WINBACK_URL = "https://whop.com/c/weekly-pass-world-cup/discordwiinback",
  WINBACK_CODE = "DISCORD20", WINBACK_PRICE = "$35", WINBACK_REGULAR_PRICE = "$55", WINBACK_DELAY_HOURS = "2",
  WINBACK_AUTO = "on", WINBACK_IDS,
} = process.env;

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const FOLLOWUP_MS = Number(TRIAL_FOLLOWUP_HOURS) * 60 * 60 * 1000;

// Accepts one role ID or several separated by commas (e.g. monthly,weekly)
const PAID_ROLE_IDS = (PAID_ROLE_ID || "").split(",").map((x) => x.trim()).filter(Boolean);

if (!DISCORD_TOKEN || !TRIAL_URL) {
  console.error("Missing DISCORD_TOKEN or TRIAL_URL in .env");
  process.exit(1);
}

/* ---------------- tiny saved memory (who joined when, what they got) ---------------- */
// On Railway, add a Volume mounted at /data and set DATA_DIR=/data so this survives redeploys.

const STORE_FILE = path.join(DATA_DIR, "members.json");
let store = {};
try { fs.mkdirSync(DATA_DIR, { recursive: true }); store = JSON.parse(fs.readFileSync(STORE_FILE, "utf8")); }
catch { store = {}; }
function saveStore() {
  try {
    const tmp = STORE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store));
    fs.renameSync(tmp, STORE_FILE);
  } catch (e) { console.error("[store] Couldn't save:", e.message); }
}
function rec(id) { return (store[id] ||= {}); }

/* ---------------- daily metrics ---------------- */

const METRICS_FILE = path.join(DATA_DIR, "metrics.json");
let metrics = { days: {}, lastReported: null };
try { metrics = JSON.parse(fs.readFileSync(METRICS_FILE, "utf8")); metrics.days ||= {}; } catch {}
function saveMetrics() {
  try {
    const tmp = METRICS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(metrics));
    fs.renameSync(tmp, METRICS_FILE);
  } catch (e) { console.error("[metrics] Couldn't save:", e.message); }
}
function dayKey(ts = Date.now()) {
  // YYYY-MM-DD in the report timezone
  return new Intl.DateTimeFormat("en-CA", { timeZone: REPORT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
}
function bump(field, n = 1) {
  const d = (metrics.days[dayKey()] ||= {});
  d[field] = (d[field] || 0) + n;
  saveMetrics();
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,     // privileged: turn on "Server Members Intent"
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,   // privileged: turn on "Message Content Intent"
  ],
  partials: [Partials.Channel, Partials.Message], // needed to receive DMs
});

/* ---------------- welcome / trial offer ---------------- */

function trialMessage(member, followUp = false) {
  const intro = followUp
    ? `Hey ${member.user.username}, hope you've been enjoying the free picks.\n\n` +
      "Still deciding? Try the full paid group **free for 2 days**:\n"
    : `Hey ${member.user.username}, you're in. Free picks are posted in the free channels.\n\n` +
      "Want everything? Start a **2-day free trial** of the paid group:\n";
  const embed = new EmbedBuilder()
    .setColor(0x22b866)
    .setTitle(followUp ? "Try J25k Picks free for 2 days 🎟️" : "Welcome to J25k Picks 👋")
    .setDescription(
      intro +
      "• Every pick with the reasoning and unit size\n" +
      "• Access to the private member channels\n\n" +
      "**Pick your plan (both start with 2 days free):**\n" +
      "📅 **Monthly:** $175/month after the trial\n" +
      "🗓️ **Weekly:** $55/week after the trial\n\n" +
      "_Cancel before the 2 days end and you won't be charged._\n\n" +
      "Questions? Just reply to this message."
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(TRIAL_LABEL.slice(0, 80)).setStyle(ButtonStyle.Link).setURL(TRIAL_URL)
  );
  if (TRIAL_URL_2) {
    row.addComponents(
      new ButtonBuilder().setLabel(TRIAL_LABEL_2.slice(0, 80)).setStyle(ButtonStyle.Link).setURL(TRIAL_URL_2)
    );
  }
  return { embeds: [embed], components: [row] };
}

function dayPassMessage(member) {
  const embed = new EmbedBuilder()
    .setColor(0x22b866)
    .setTitle("Welcome to J25k Picks 👋")
    .setDescription(
      `Hey ${member.user.username}, you're in. Free picks are posted in the free channels.\n\n` +
      `Want today's full card? Grab a **day pass for ${DAYPASS_PRICE}** (normally ~~${DAYPASS_REGULAR_PRICE}~~):\n` +
      "• Every pick for the day with the reasoning and unit size\n" +
      "• 24 hours of access to the private member channels\n\n" +
      "_One-time payment. No subscription._\n\n" +
      "Questions? Just reply to this message."
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(`Day Pass ${DAYPASS_PRICE} (reg. ${DAYPASS_REGULAR_PRICE})`.slice(0, 80)).setStyle(ButtonStyle.Link).setURL(DAYPASS_URL)
  );
  return { embeds: [embed], components: [row] };
}

const hasAnyRole = (member, ids) => ids.some((id) => id && member.roles.cache.has(id));

const METRIC_FOR = { "trial offer": "trialSent", "day pass offer": "daypassSent", "48h trial follow-up": "followupSent" };

// DM a member; if their DMs are closed, optionally post in the welcome channel instead.
// One line in the #dm-inbox channel each time an offer goes out (or can't be delivered).
// Turn off with INBOX_OFFER_LOG=off. Replies still open a thread like before.
const OFFER_TEXT = {
  "trial offer": "📤 **2-day free trial** sent",
  "day pass offer": `📤 **${DAYPASS_PRICE} day pass** sent`,
  "48h trial follow-up": "📤 **48h follow-up (2-day free trial)** sent",
};
async function inboxNote(line) {
  if (!STAFF_CHANNEL_ID || process.env.INBOX_OFFER_LOG === "off") return;
  const staff = await client.channels.fetch(STAFF_CHANNEL_ID).catch(() => null);
  if (staff) await staff.send({ content: line, allowedMentions: { parse: [] } }).catch((e) => console.error(`[inbox] Couldn't post: ${e.message}`));
}

async function logOfferToInbox(member, label, delivered) {
  if (!STAFF_CHANNEL_ID || process.env.INBOX_OFFER_LOG === "off") return;
  const staff = await client.channels.fetch(STAFF_CHANNEL_ID).catch(() => null);
  if (!staff) return;
  const src = store[member.id]?.source === "ad" ? "ad invite" : "organic join";
  const line = delivered
    ? `${OFFER_TEXT[label] || `📤 ${label} sent`} to ${member} · ${member.user.username} (${src})`
    : `🔒 ${member} · ${member.user.username} has DMs off, so the ${label} wasn't delivered (${src})`;
  await staff.send({ content: line, allowedMentions: { parse: [] } }).catch((e) => console.error(`[inbox] Couldn't log offer: ${e.message}`));
}

async function sendOffer(member, payload, label, fallbackToChannel = true) {
  try {
    await member.send(payload);
    console.log(`[dm] ${label} sent to ${member.user.tag}`);
    bump(METRIC_FOR[label] || "otherSent");
    await logOfferToInbox(member, label, true);
    return true;
  } catch {
    bump("dmsClosed");
    await logOfferToInbox(member, label, false);
    if (fallbackToChannel) {
      const ch = member.guild.channels.cache.get(WELCOME_CHANNEL_ID);
      if (ch) await ch.send({ content: `${member}`, ...payload }).catch(() => {});
      console.log(`[dm] ${member.user.tag} has DMs off, ${label} posted in welcome channel`);
    } else {
      console.log(`[dm] ${member.user.tag} has DMs off, ${label} skipped`);
    }
    return false;
  }
}

const inviteUses = new Map(); // invite code -> use count

async function cacheInvites(guild) {
  try {
    const invites = await guild.invites.fetch();
    invites.forEach((inv) => inviteUses.set(inv.code, inv.uses));
  } catch (e) {
    console.warn(`Can't read invites in ${guild.name} (give the bot "Manage Server"):`, e.message);
  }
}

client.on("inviteCreate", (inv) => inviteUses.set(inv.code, inv.uses));
client.on("inviteDelete", (inv) => inviteUses.delete(inv.code));

client.on("guildMemberAdd", async (member) => {
  if (member.user.bot) return;
  console.log(`[join] ${member.user.tag} joined, checking which invite they used...`);

  let usedCode = null;
  // Time-limited so a slow invite lookup can never block the offer.
  const invites = await Promise.race([
    member.guild.invites.fetch(),
    new Promise((_, rej) => setTimeout(() => rej(new Error("timed out after 10s")), 10_000)),
  ]).catch((e) => { console.warn(`[join] Couldn't read invites: ${e.message}`); return null; });
  if (invites) {
    invites.forEach((inv) => { if (inv.uses > (inviteUses.get(inv.code) || 0)) usedCode = inv.code; });
    invites.forEach((inv) => inviteUses.set(inv.code, inv.uses));
  }
  const fromAd = !AD_INVITE_CODE || usedCode === AD_INVITE_CODE;
  console.log(`[join] ${member.user.tag} via ${usedCode || "unknown invite"} (${fromAd ? "ad" : "organic"})`);

  const r = rec(member.id);
  r.joinedAt = Date.now();
  r.source = fromAd ? "ad" : "organic";
  bump(fromAd ? "joinsAd" : "joinsOrganic");
  r.offers = [];
  delete r.boughtDayPass; delete r.trialFollowUpSent;
  saveStore();

  setTimeout(async () => {
    const fresh = await member.fetch().catch(() => null);
    const src = fromAd ? "ad invite" : `organic join via ${usedCode || "unknown invite"}`;
    if (!fresh) {                                         // left already
      console.log(`[join] ${member.user.tag} left before the offer was sent`);
      delete store[member.id]; saveStore();
      return inboxNote(`🚶 ${member.user.username} left within 30s, no offer sent (${src})`);
    }
    if (hasAnyRole(fresh, PAID_ROLE_IDS)) {               // already paying (monthly or weekly)
      console.log(`[join] ${member.user.tag} already has a paid role, no offer`);
      return inboxNote(`✅ ${fresh} · ${fresh.user.username} joined already on a paid plan, no offer sent (${src})`);
    }

    if (fromAd) {
      await sendOffer(fresh, trialMessage(fresh), "trial offer");
      rec(fresh.id).offers.push("trial");
    } else if (DAYPASS_URL) {
      await sendOffer(fresh, dayPassMessage(fresh), "day pass offer");
      rec(fresh.id).offers.push("daypass");
    } else {
      console.warn("[dm] DAYPASS_URL is not set, so organic joins get no welcome offer.");
    }
    saveStore();
  }, 30_000);
});

// Track day pass / plan purchases (Whop gives the role when they buy)
/* ---------------- keep the free member role ---------------- */
// Whop removes the free role when someone's day pass / weekly / monthly ends.
// If anyone loses FREE_ROLE_ID, the bot gives it back a few seconds later.
const FREE_ROLE_IDS = (FREE_ROLE_ID || "").split(",").map((x) => x.trim()).filter(Boolean);
const restores = new Map(); // member id -> timestamps of recent restores (stops a tug-of-war with Whop)

function keepFreeRole(before, after) {
  for (const roleId of FREE_ROLE_IDS) {
    if (!before.roles.cache.has(roleId) || after.roles.cache.has(roleId)) continue;
    setTimeout(async () => {
      const fresh = await after.guild.members.fetch(after.id).catch(() => null);
      if (!fresh || fresh.roles.cache.has(roleId)) return;   // left the server, or already has it back
      const recent = (restores.get(fresh.id) || []).filter((t) => Date.now() - t < 3600e3);
      if (recent.length >= 3) {
        return console.warn(`[free-role] ${fresh.user.tag} keeps losing the free role; stopped re-adding for an hour.`);
      }
      try {
        await fresh.roles.add(roleId, "Free member role removed by Whop; restoring it");
        restores.set(fresh.id, [...recent, Date.now()]);
        bump("freeRoleRestored");
        console.log(`[free-role] Gave the free role back to ${fresh.user.tag}`);
      } catch (e) {
        console.error(`[free-role] Couldn't give the free role back to ${fresh.user.tag}: ${e.message}. ` +
          "The bot needs Manage Roles, and its role must be ABOVE the free role in Server Settings -> Roles.");
      }
    }, 5_000);
  }
}

client.on("guildMemberUpdate", (before, after) => {
  keepFreeRole(before, after);
  const gained = (id) => id && !before.roles.cache.has(id) && after.roles.cache.has(id);
  const r = store[after.id];
  const origin = !r ? "Other" : (r.offers || []).includes("trial-followup") ? "Followup" : r.source === "ad" ? "Ad" : "Organic";
  if (gained(DAYPASS_ROLE_ID)) {
    rec(after.id).boughtDayPass = true; saveStore();
    bump("daypassBought"); bump(`daypassFrom${origin}`);
    console.log(`[buy] ${after.user.tag} bought a day pass (${origin})`);
  }
  const planIdx = PAID_ROLE_IDS.findIndex(gained);       // PAID_ROLE_ID order: monthly first, weekly second
  if (planIdx !== -1) {
    rec(after.id).paid = true; saveStore();
    const plan = planIdx === 0 ? "Monthly" : planIdx === 1 ? "Weekly" : "Other";
    bump(`plan${plan}`); bump(`planFrom${origin}`);
    console.log(`[buy] ${after.user.tag} started ${plan} (${origin})`);
  }
});

client.on("guildMemberRemove", (member) => {
  if (store[member.id]) { delete store[member.id]; saveStore(); }
});

// Every 10 minutes: organic members who joined 48h+ ago, never bought a day pass
// or a plan, and haven't had the follow-up yet -> send the 2-day trial offer once.
async function runFollowUps() {
  const now = Date.now();
  for (const [id, r] of Object.entries(store)) {
    if (r.joinedAt && now - r.joinedAt > 14 * 24 * 60 * 60 * 1000) { delete store[id]; continue; } // tidy old records
    if (r.source !== "organic" || r.trialFollowUpSent || r.boughtDayPass || r.paid) continue;
    if (!r.joinedAt || now - r.joinedAt < FOLLOWUP_MS) continue;

    let member = null;
    for (const guild of client.guilds.cache.values()) {
      member = await guild.members.fetch(id).catch(() => null);
      if (member) break;
    }
    r.trialFollowUpSent = true;                           // mark first so it can never double-send
    if (!member) { delete store[id]; continue; }          // left the server
    if (hasAnyRole(member, PAID_ROLE_IDS)) { r.paid = true; continue; }
    if (hasAnyRole(member, [DAYPASS_ROLE_ID])) { r.boughtDayPass = true; continue; }

    await sendOffer(member, trialMessage(member, true), "48h trial follow-up", false);
    (r.offers ||= []).push("trial-followup");
  }
  saveStore();
}

/* ---------------- metrics report ---------------- */

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const usd = (cents) => `$${((cents || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function sumDays(keys) {
  const t = {};
  for (const k of keys) for (const [f, v] of Object.entries(metrics.days[k] || {})) t[f] = (t[f] || 0) + v;
  return t;
}
function lastNDays(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(dayKey(Date.now() - i * 86400000));
  return [...new Set(out)];
}
function buildReport(title, m) {
  const g = (f) => m[f] || 0;
  const plans = g("planMonthly") + g("planWeekly") + g("planOther");
  const e = new EmbedBuilder()
    .setColor(0x22b866)
    .setTitle(title)
    .addFields(
      { name: "👋 Joins", value:
        `Ads: **${g("joinsAd")}**\nOrganic: **${g("joinsOrganic")}**` +
        (FREE_ROLE_IDS.length ? `\nFree role given back: ${g("freeRoleRestored")}` : ""), inline: true },
      { name: "📤 Offers sent", value:
        `Trial (ads): **${g("trialSent")}**\nDay pass: **${g("daypassSent")}**\n48h trial follow-up: **${g("followupSent")}**\nDMs closed: ${g("dmsClosed")}`, inline: true },
      { name: "💬 Conversations", value:
        `New: **${g("newConversations")}**\nMessages: ${g("dmReplies")}`, inline: true },
      { name: "🎟️ Day passes bought", value:
        `Total: **${g("daypassBought")}**\nFrom day pass DM: ${g("daypassFromOrganic")}\nAd joiners: ${g("daypassFromAd")}\nOther: ${g("daypassFromOther") + g("daypassFromFollowup")}`, inline: true },
      { name: "📅 Plans started (trials)", value:
        `Total: **${plans}** (Monthly ${g("planMonthly")} · Weekly ${g("planWeekly")})\nFrom ads: ${g("planFromAd")}\nFrom 48h follow-up: ${g("planFromFollowup")}\nOrganic: ${g("planFromOrganic")} · Other: ${g("planFromOther")}`, inline: true },
      { name: "📈 Conversion", value:
        `Ad trial DM → plan: **${pct(g("planFromAd"), g("trialSent"))}**\n` +
        `Day pass DM → day pass: **${pct(g("daypassFromOrganic"), g("daypassSent"))}**\n` +
        `Follow-up → plan: **${pct(g("planFromFollowup"), g("followupSent"))}**`, inline: true },
    );
  if (WHOP_WEBHOOK_SECRET) {
    const newPaid = g("paidNewMonthly") + g("paidNewWeekly") + g("paidNewOther");
    e.addFields(
      { name: "💵 Revenue (Whop)", value:
        `Total: **${usd(g("revCents"))}**\nMonthly: ${usd(g("revMonthlyCents"))}\nWeekly: ${usd(g("revWeeklyCents"))}\nDay pass: ${usd(g("revDaypassCents"))}` +
        (g("revOtherCents") ? `\nOther: ${usd(g("revOtherCents"))}` : ""), inline: true },
      { name: "✅ Trial → paid (Whop)", value:
        `New paying: **${newPaid}** (Monthly ${g("paidNewMonthly")} · Weekly ${g("paidNewWeekly")})\n` +
        `From ads: ${g("paidFromAd")} · Follow-up: ${g("paidFromFollowup")}\nOrganic: ${g("paidFromOrganic")} · Unmatched: ${g("paidFromOther")}\n` +
        `Renewals: ${g("renewals")} · Day pass charges: ${g("paidDaypass")}`, inline: true },
      { name: "⚠️ Churn (Whop)", value:
        `Failed payments: **${g("failed")}** (${usd(g("failedCents"))})\n` +
        (WINBACK_URL ? `Win-back DMs: ${g("winbackSent")} · Won back: **${g("winbackBought")}**\n` : "") +
        `Trial cancels: **${g("trialCancels")}**\nPaid cancels: ${g("paidCancels")}\nMemberships ended: ${g("ended")}`, inline: true },
    );
  }
  return e.setFooter({ text: WHOP_WEBHOOK_SECRET
    ? `"Plans started" = trial starts (Discord role). Whop numbers = real charges. Times: ${REPORT_TIMEZONE}`
    : `Plans count when Whop gives the Monthly/Weekly role (trial start), not when the card is charged. Times: ${REPORT_TIMEZONE}` });
}

async function postReport(channelId, title, m) {
  const ch = await client.channels.fetch(channelId).catch((e) => { console.error(`[metrics] Can't see METRICS_CHANNEL_ID: ${e.message}`); return null; });
  if (ch) await ch.send({ embeds: [buildReport(title, m)] }).catch((e) => console.error(`[metrics] Couldn't post: ${e.message}`));
}

function localHM(ts = Date.now()) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: REPORT_TIMEZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(ts);
}

// Checked every minute: posts the daily report once, at REPORT_TIME in REPORT_TIMEZONE.
async function maybeDailyReport() {
  if (!METRICS_CHANNEL_ID) return;
  const today = dayKey();
  if (metrics.lastReported === today) return;
  if (localHM() < REPORT_TIME) return;
  metrics.lastReported = today; saveMetrics();
  await postReport(METRICS_CHANNEL_ID, `📊 Daily report · ${today}`, metrics.days[today] || {});
  console.log(`[metrics] Daily report posted for ${today}`);
}

/* ---------------- DM relay to staff channel ---------------- */

// One thread per member in the staff channel. The member's user ID is in the
// thread name, so the bot finds it again after restarts without a database.
async function getThread(user, create = true) {
  const staff = await client.channels.fetch(STAFF_CHANNEL_ID).catch((e) => {
    console.error(`[inbox] Can't open STAFF_CHANNEL_ID ${STAFF_CHANNEL_ID}: ${e.message}. ` +
      "Check the ID, and add the bot to the private channel's permissions.");
    return null;
  });
  if (!staff) return null;
  const tag = `(${user.id})`;
  const active = await staff.threads.fetchActive().catch(() => null);
  let thread = active?.threads.find((t) => t.name.endsWith(tag));
  if (!thread) {
    const archived = await staff.threads.fetchArchived({ limit: 100 }).catch(() => null);
    thread = archived?.threads.find((t) => t.name.endsWith(tag));
    if (thread) await thread.setArchived(false).catch(() => {});
  }
  if (!thread && create) {
    // Public thread inside the private staff channel: every staff member who can see
    // the channel sees every conversation, with no extra permissions needed.
    thread = await staff.threads.create({
      name: `${user.username} ${tag}`.slice(0, 100),
      type: ChannelType.PublicThread,
      autoArchiveDuration: 10080,
      reason: "DM conversation",
    }).catch((e) => {
      console.error(`[inbox] Couldn't create a thread in #${staff.name}: ${e.message}. ` +
        "Give the bot View Channel, Send Messages, Create Public Threads and Send Messages in Threads there.");
      return null;
    });
    if (thread) console.log(`[inbox] Opened thread for ${user.tag}`);
  }
  return thread;
}

function describeOffers(id) {
  const r = store[id];
  if (!r || !r.offers || !r.offers.length) return "No offer on record for them.";
  const names = { trial: "the 2-day free trial", daypass: `the ${DAYPASS_PRICE} day pass`, "trial-followup": "the 48h trial follow-up" };
  const src = r.source === "ad" ? "Joined from the ads." : r.source === "organic" ? "Joined organically." : "";
  return `${src} Offers sent: ${r.offers.map((o) => names[o] || o).join(", ")}.`;
}

async function logToThread(user, text) {
  if (!STAFF_CHANNEL_ID) { console.warn("[inbox] STAFF_CHANNEL_ID is not set, so DM conversations aren't being copied."); return; }
  const thread = await getThread(user);
  if (thread) await thread.send(text).catch((e) => console.error(`[inbox] Couldn't post in thread: ${e.message}`));
}

client.on("messageCreate", async (msg) => {
  if (msg.author.bot) return;

  // Metrics commands, typed in the metrics channel: !today  !yesterday  !week  !month
  if (METRICS_CHANNEL_ID && msg.channelId === METRICS_CHANNEL_ID && msg.content.startsWith("!")) {
    const cmd = msg.content.trim().toLowerCase();
    const day = 86400000;
    if (cmd === "!today") return postReport(METRICS_CHANNEL_ID, `📊 Today so far · ${dayKey()}`, metrics.days[dayKey()] || {});
    if (cmd === "!yesterday") { const k = dayKey(Date.now() - day); return postReport(METRICS_CHANNEL_ID, `📊 Yesterday · ${k}`, metrics.days[k] || {}); }
    if (cmd === "!week") return postReport(METRICS_CHANNEL_ID, "📊 Last 7 days", sumDays(lastNDays(7)));
    if (cmd === "!month") return postReport(METRICS_CHANNEL_ID, "📊 Last 30 days", sumDays(lastNDays(30)));
    // !winback [days]  = preview,  !winback send [days] = send. Days defaults to 14.
    const wb = cmd.match(/^!winback(\s+send)?(?:\s+(\d+))?$/);
    if (wb) return winbackCommand(msg, !!wb[1], Math.min(Math.max(Number(wb[2] || 14), 1), 60));
    if (cmd === "!help") return msg.reply("Commands: `!today` `!yesterday` `!week` `!month`" + (WINBACK_URL ? " `!winback 2` (preview, last 2 days) `!winback send 2`" : "") + ". The daily report posts automatically at " + REPORT_TIME + " (" + REPORT_TIMEZONE + ").");
  }

  // Member -> bot DM: copy it into their staff thread
  if (msg.channel.type === ChannelType.DM) {
    if (!STAFF_CHANNEL_ID) return;
    const files = [...msg.attachments.values()].map((a) => a.url);
    const body = (msg.content || "") + (files.length ? `\n${files.join("\n")}` : "");
    if (!body) console.warn("[inbox] Got a DM with no text. Turn on Message Content Intent in the Developer Portal.");
    // Threads open only when someone replies. On their first reply, add a header for context.
    const existing = await getThread(msg.author, false);
    bump("dmReplies");
    if (!existing) {
      bump("newConversations");
      const thread = await getThread(msg.author, true);
      if (thread) await thread.send(
        `📩 **New reply from ${msg.author.username}** (<@${msg.author.id}>)\n` +
        `${describeOffers(msg.author.id)} Type here to answer them; start with \`//\` for a staff-only note.`
      ).catch(() => {});
    }
    await logToThread(msg.author, `💬 **${msg.author.username}:** ${body || "(no text)"}`);
    return;
  }

  // Staff typing in a member's thread: send it to the member as a DM
  if (msg.channel.isThread() && msg.channel.parentId === STAFF_CHANNEL_ID) {
    if (msg.content.startsWith("//")) return;                 // start a message with // to leave a private staff note
    const id = msg.channel.name.match(/\((\d+)\)$/)?.[1];
    if (!id) return;
    try {
      const user = await client.users.fetch(id);
      const files = [...msg.attachments.values()].map((a) => a.url);
      await user.send({ content: msg.content || undefined, files });
      await msg.react("✅");
    } catch {
      await msg.react("❌");
      await msg.reply("Couldn't deliver. They may have left the server or turned off DMs.");
    }
  }
});

/* ---------------- Whop webhooks (real payments) ---------------- */
// Whop POSTs a signed event to https://<your-railway-domain>/whop/webhook.
// Verification follows Whop's docs: HMAC-SHA256 over "{webhook-id}.{webhook-timestamp}.{raw body}",
// key = the whole ws_... secret as UTF-8 text, header "webhook-signature: v1,<base64>".

const WHOP_FILE = path.join(DATA_DIR, "whop.json");
let whop = { seen: [], memberships: {} };
try { whop = JSON.parse(fs.readFileSync(WHOP_FILE, "utf8")); whop.seen ||= []; whop.memberships ||= {}; } catch {}
function saveWhop() {
  try {
    const tmp = WHOP_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(whop));
    fs.renameSync(tmp, WHOP_FILE);
  } catch (e) { console.error("[whop] Couldn't save:", e.message); }
}

function verifyWhop(headers, raw) {
  const id = headers["webhook-id"], ts = headers["webhook-timestamp"], sigHeader = headers["webhook-signature"];
  if (!id || !ts || !sigHeader) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // older than 5 min = replay
  const expected = crypto.createHmac("sha256", Buffer.from(WHOP_WEBHOOK_SECRET, "utf8"))
    .update(`${id}.${ts}.${raw}`).digest("base64");
  return String(sigHeader).split(" ").some((part) => {
    const sig = part.startsWith("v1,") ? part.slice(3) : part;
    const a = Buffer.from(sig), b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

// Whop sends money as {amount: "175.00", ...} on current versions; older versions may send a number.
function dollars(v) {
  if (v == null) return 0;
  if (typeof v === "object") return parseFloat(v.amount) || 0;
  return parseFloat(v) || 0;
}
const idList = (v) => (v || "").split(",").map((x) => x.trim()).filter(Boolean);
const IDS = { Monthly: idList(WHOP_MONTHLY_IDS), Weekly: idList(WHOP_WEEKLY_IDS), Daypass: idList(WHOP_DAYPASS_IDS) };

// Which offer a payment/membership is for: product or plan IDs if set, otherwise the price.
function kindOf(productId, planId, amount) {
  for (const [k, list] of Object.entries(IDS)) if (list.includes(productId) || list.includes(planId)) return k;
  if (Math.abs(amount - 175) < 0.01) return "Monthly";
  if (Math.abs(amount - 55) < 0.01) return "Weekly";
  if (amount > 0 && amount <= 10) return "Daypass";
  return "Other";
}

// Uses WHOP_API_KEY (Railway variable only) to find the member's Discord ID, so a sale can be
// matched to "joined from ads" / "48h follow-up" / "organic".
let lastLookupError = "";
async function whopMembership(membershipId) {
  if (!WHOP_API_KEY || !membershipId) return null;
  try {
    const res = await fetch(`https://api.whop.com/api/v1/memberships/${encodeURIComponent(membershipId)}`, {
      headers: { Authorization: `Bearer ${WHOP_API_KEY}`, "Api-Version-Date": "2026-12-14" },
    });
    if (!res.ok) {
      lastLookupError = `HTTP ${res.status}${res.status === 403 ? ", API key needs member:basic:read" : res.status === 401 ? ", API key is wrong or deleted" : ""}`;
      console.error(`[whop] Membership lookup failed: ${lastLookupError} ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return null;
    }
    return await res.json();
  } catch (e) { console.error("[whop] Membership lookup failed:", e.message); return null; }
}
function discordIdOf(m) {
  const acc = (m?.external_accounts || []).find((a) => a.platform === "discord");
  return acc ? String(acc.external_id).replace(/^discord_/, "") : null;
}
function originOf(discordId) {
  const r = discordId && store[discordId];
  if (!r) return "Other";
  return (r.offers || []).includes("trial-followup") ? "Followup" : r.source === "ad" ? "Ad" : "Organic";
}

async function whopAlert(text) {
  if (WHOP_ALERTS === "off" || !METRICS_CHANNEL_ID) return;
  const ch = await client.channels.fetch(METRICS_CHANNEL_ID).catch(() => null);
  if (ch) await ch.send(text).catch((e) => console.error(`[whop] Couldn't post alert: ${e.message}`));
}
const ORIGIN_TEXT = { Ad: "joined from ads", Followup: "after the 48h follow-up", Organic: "organic join", Other: "not matched to a Discord join" };

async function handleWhopEvent(ev) {
  const type = ev.type || ev.action;
  const d = ev.data || {};
  const membershipId = d.membership_id || d.membership?.id || (type?.startsWith("membership.") ? d.id : null);
  const productId = d.product_id || d.product?.id;
  const planId = d.variant_id || d.plan_id || d.plan?.id;
  const mem = membershipId ? (whop.memberships[membershipId] ||= {}) : {};

  if (type === "payment.succeeded") {
    const amount = dollars(d.usd_total) || dollars(d.total) || dollars(d.final_amount) || dollars(d.subtotal);
    if (amount <= 0) return; // $0 trial checkouts aren't revenue
    const cents = Math.round(amount * 100);
    const isWinback = WINBACK_URL && (idList(WINBACK_IDS).some((x) => x === productId || x === planId) ||
      (!WINBACK_IDS && Math.abs(amount - dollars(WINBACK_PRICE.replace(/[^0-9.]/g, ""))) < 0.01));
    if (isWinback) bump("winbackBought");
    const kind = isWinback ? "Weekly" : kindOf(productId, planId, amount);
    bump("revCents", cents);
    bump(`rev${kind}Cents`, cents);
    if (kind === "Daypass") { bump("paidDaypass"); saveWhop(); return; }

    const membership = await whopMembership(membershipId);
    const discordId = discordIdOf(membership);
    // First paid charge on a membership we haven't seen paid = trial converted (or a new straight purchase).
    const createdAt = Date.parse(membership?.created_at || "");
    const isNew = !mem.paid && (d.billing_reason === "subscription_create" ||
      (Number.isFinite(createdAt) && Date.now() - createdAt < 14 * 86400000));
    mem.paid = true;
    saveWhop();
    if (!isNew) { bump("renewals"); return; }
    const origin = originOf(discordId);
    bump(`paidNew${kind === "Monthly" || kind === "Weekly" ? kind : "Other"}`);
    bump(`paidFrom${origin}`);
    if (discordId && store[discordId]) { store[discordId].charged = true; saveStore(); }
    await whopAlert(`💰 **New paying member:** ${kind} · ${usd(cents)}${discordId ? ` · <@${discordId}>` : ""} (${ORIGIN_TEXT[origin]})`);
  }

  else if (type === "payment.failed") {
    const amount = dollars(d.usd_total) || dollars(d.total) || dollars(d.final_amount) || dollars(d.subtotal);
    bump("failed");
    bump("failedCents", Math.round(amount * 100));
    const reason = d.failure_message || d.decline_code || "no reason given";
    if (WINBACK_URL && WINBACK_AUTO !== "off" && (membershipId || d.user?.id)) {
      whop.winbackPending ||= {};
      whop.winbackPending[d.user?.id || membershipId] ||= { due: Date.now() + Number(WINBACK_DELAY_HOURS) * 3600e3, recovery: d.recovery_url || null,
        membershipId, userId: d.user?.id || null, failedAt: d.created_at || new Date().toISOString() };
      saveWhop();
    }
    await whopAlert(`⚠️ **Payment failed:** ${usd(Math.round(amount * 100))} (${reason})${d.user?.username ? ` · Whop user ${d.user.username}` : ""}`);
  }

  else if (type === "membership.updated" || type === "membership.activated") {
    const status = d.status;
    if (d.cancel_at_period_end && !mem.cancelFlagged) {
      mem.cancelFlagged = true;
      bump(status === "trialing" ? "trialCancels" : "paidCancels");
      const membership = await whopMembership(membershipId);
      const discordId = discordIdOf(membership);
      await whopAlert(`🚪 **${status === "trialing" ? "Trial canceled" : "Subscription canceled"}**` +
        `${discordId ? ` · <@${discordId}>` : ""}${d.product?.title ? ` · ${d.product.title}` : ""}. Access stays until the period ends.`);
    }
    if (d.cancel_at_period_end === false && mem.cancelFlagged) mem.cancelFlagged = false; // they un-canceled
    if ((status === "canceled" || status === "expired") && !mem.ended) { mem.ended = true; bump("ended"); }
    saveWhop();
  }
}

function startWhopServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || !req.url.startsWith("/whop/webhook")) {
      res.writeHead(200, { "content-type": "text/plain" }); return res.end("J25k bot is running");
    }
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on("end", () => {
      if (!verifyWhop(req.headers, raw)) {
        console.warn("[whop] Rejected a webhook with a bad signature (check WHOP_WEBHOOK_SECRET).");
        res.writeHead(401); return res.end("bad signature");
      }
      res.writeHead(200); res.end("ok"); // answer fast; Whop retries if we take > 5s
      const id = req.headers["webhook-id"];
      if (whop.seen.includes(id)) return; // Whop can send the same event twice
      whop.seen.push(id); if (whop.seen.length > 1000) whop.seen = whop.seen.slice(-1000);
      saveWhop();
      let ev; try { ev = JSON.parse(raw); } catch { return; }
      handleWhopEvent(ev).catch((e) => console.error("[whop] Error handling event:", e.message));
    });
  });
  server.listen(Number(PORT), () => console.log(`[whop] Listening for Whop webhooks on port ${PORT} at /whop/webhook`));
}

/* ---------------- win-back DMs for failed payments ---------------- */
// After a payment fails, the member gets a discounted weekly pass offer (plus a link to fix their card
// when Whop provides one). Skipped if they've paid again since, already got one in the last 30 days,
// or aren't in the server.

function winbackMessage(user, recoveryUrl) {
  const embed = new EmbedBuilder()
    .setColor(0x22b866)
    .setTitle("Your J25k Picks payment didn't go through")
    .setDescription(
      `Hey ${user.username}, looks like your last payment didn't go through, so your access ended.\n\n` +
      `If you want back in, here's **$20 off the weekly pass: ${WINBACK_PRICE}** (normally ~~${WINBACK_REGULAR_PRICE}~~).\n\n` +
      (WINBACK_CODE ? `🎟️ Use code **${WINBACK_CODE}** at checkout.\n\n` : "") +
      `• Every pick with the reasoning and unit size\n• Access to the private member channels\n\n` +
      `Questions? Just reply to this message.`
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(WINBACK_URL).setLabel(WINBACK_CODE ? `Weekly pass · code ${WINBACK_CODE}` : `Weekly pass ${WINBACK_PRICE} (reg. ${WINBACK_REGULAR_PRICE})`)
  );
  if (recoveryUrl) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(recoveryUrl).setLabel("Update payment method"));
  return { embeds: [embed], components: [row] };
}

async function whopGet(pathAndQuery) {
  const res = await fetch(`https://api.whop.com/api/v1${pathAndQuery}`, {
    headers: { Authorization: `Bearer ${WHOP_API_KEY}`, "Api-Version-Date": "2026-12-14" },
  });
  if (!res.ok) throw new Error(`Whop said HTTP ${res.status}${res.status === 403 ? " (API key is missing a permission)" : ""}`);
  return res.json();
}

// Finds the buyer's Discord ID from any of their memberships with this business.
async function discordFromUser(userId) {
  if (!userId) return null;
  const body = await whopGet(`/memberships?${new URLSearchParams({ user_id: userId, first: "50" })}`).catch((e) => {
    console.error(`[winback] Couldn't list memberships for ${userId}: ${e.message}`); return null;
  });
  for (const m of body?.data || []) { const id = discordIdOf(m); if (id) return id; }
  return null;
}

// Did this buyer pay successfully after the failure? (fixed their card or bought again)
async function paidSince(userId, sinceIso) {
  if (!userId || !sinceIso) return false;
  const body = await whopGet(`/payments?${new URLSearchParams({ user_id: userId, substatuses: "succeeded", created_after: sinceIso, first: "10" })}`).catch(() => null);
  return (body?.data || []).some((p) => (dollars(p.usd_total) || dollars(p.total)) > 0);
}

// f = { membershipId, userId, failedAt, recovery }. Returns "sent", or why it was skipped.
async function sendWinback(f, dryRun = false) {
  const membership = f.membershipId ? await whopMembership(f.membershipId) : null;
  if (membership && ["active", "trialing", "completed"].includes(membership.status)) return "paid again";
  if (await paidSince(f.userId, f.failedAt)) return "paid again";
  const discordId = discordIdOf(membership) || await discordFromUser(f.userId || membership?.user_id || membership?.user?.id);
  if (!discordId) return "no Discord linked in Whop";
  whop.winbackSent ||= {};
  if (Date.now() - (whop.winbackSent[discordId] || 0) < 30 * 86400e3) return "already sent";
  let inServer = false;
  for (const g of client.guilds.cache.values()) if (await g.members.fetch(discordId).catch(() => null)) inServer = true;
  if (!inServer) return "not in server";
  if (dryRun) return "would send";
  const user = await client.users.fetch(discordId).catch(() => null);
  if (!user) return "not in server";
  try {
    await user.send(winbackMessage(user, f.recovery));
  } catch {
    await inboxNote(`🔒 <@${discordId}> · ${user.username} has DMs off, so the win-back offer wasn't delivered`);
    return "DMs off";
  }
  whop.winbackSent[discordId] = Date.now(); saveWhop();
  bump("winbackSent");
  console.log(`[winback] Sent to ${user.tag}`);
  await inboxNote(`📤 **Win-back ${WINBACK_PRICE} weekly** sent to <@${discordId}> · ${user.username} (failed payment)`);
  return "sent";
}

async function runWinbacks() {
  const pending = whop.winbackPending || {};
  for (const [key, p] of Object.entries(pending)) {
    if (Date.now() < p.due) continue;
    delete pending[key]; saveWhop();
    const result = await sendWinback({ membershipId: p.membershipId || key, userId: p.userId, failedAt: p.failedAt, recovery: p.recovery })
      .catch((e) => `error: ${e.message}`);
    if (result !== "sent") console.log(`[winback] Skipped ${key}: ${result}`);
  }
}

// Failed payments from the last N days, one entry per buyer (Whop API: GET /payments?substatuses=failed)
async function recentFailures(days) {
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  const byBuyer = new Map();
  let after = null;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ substatuses: "failed", created_after: since, first: "100" });
    if (after) q.set("after", after);
    const body = await whopGet(`/payments?${q}`);
    for (const pay of body.data || []) {
      const userId = pay.user?.id || pay.user_id || null;
      const membershipId = pay.membership_id || pay.membership?.id || null;
      const key = userId || membershipId || pay.id;
      const failedAt = pay.created_at || since;
      const prev = byBuyer.get(key);
      if (!prev || failedAt > prev.failedAt) byBuyer.set(key, { membershipId, userId, failedAt, recovery: null }); // keep their latest failure
    }
    if (!body.page_info?.has_next_page) break;
    after = body.page_info.end_cursor;
  }
  return [...byBuyer.values()];
}

let winbackRunning = false;
async function winbackCommand(msg, send, days = 14) {
  if (!WINBACK_URL) return msg.reply("Set `WINBACK_URL` in Railway first.");
  if (!WHOP_API_KEY) return msg.reply("Set `WHOP_API_KEY` in Railway first.");
  if (winbackRunning) return msg.reply("Already running, give it a minute.");
  winbackRunning = true;
  try {
    await msg.reply(`Checking failed payments from the last ${days} days...`);
    const failures = await recentFailures(days);
    const tally = {};
    for (const f of failures) {
      const r = await sendWinback(f, !send).catch((e) => `error: ${e.message}`);
      tally[r] = (tally[r] || 0) + 1;
      if (send) await new Promise((r2) => setTimeout(r2, 1500)); // go slow so Discord doesn't flag the bot
    }
    const lines = Object.entries(tally).map(([k, v]) => `${k}: **${v}**`).join("\n") || "No failed payments found.";
    await msg.reply(`${send ? "📤 Win-back results" : "👀 Preview (nothing sent yet)"} for ${failures.length} people with failed payments:\n${lines}` +
      (send ? "" : `\n\nType \`!winback send ${days}\` to send it to everyone marked **would send**.`));
  } catch (e) {
    await msg.reply(`Couldn't check Whop: ${e.message}`);
  } finally { winbackRunning = false; }
}

/* ---------------- start ---------------- */

// Connection health, so the logs show if Discord drops the bot.
client.on(Events.ShardDisconnect, (e) => console.warn(`[gateway] Disconnected from Discord (code ${e?.code})`));
client.on(Events.ShardReconnecting, () => console.warn("[gateway] Reconnecting to Discord..."));
client.on(Events.ShardResume, () => console.log("[gateway] Reconnected"));
client.on(Events.Error, (e) => console.error("[gateway] Error:", e.message));
process.on("unhandledRejection", (e) => console.error("[error]", e?.message || e));

client.once(Events.ClientReady, async () => {
  for (const guild of client.guilds.cache.values()) {
    await cacheInvites(guild);
    // Load the member list so the bot can see which roles someone had before a change.
    await guild.members.fetch().then((m) => console.log(`[members] Loaded ${m.size} members in ${guild.name}`))
      .catch((e) => console.warn(`[members] Couldn't load the member list: ${e.message}`));
  }
  if (FREE_ROLE_IDS.length) console.log(`[free-role] Keeping the free role on everyone (${FREE_ROLE_IDS.join(", ")})`);
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`[store] ${Object.keys(store).length} members on record (${STORE_FILE})`);
  if (AD_INVITE_CODE && !DAYPASS_URL) console.warn("[setup] DAYPASS_URL is not set: organic joins won't get the day pass offer.");
  if (AD_INVITE_CODE && !DAYPASS_ROLE_ID) console.warn("[setup] DAYPASS_ROLE_ID is not set: the bot can't tell who bought a day pass.");
  runFollowUps();
  setInterval(runFollowUps, 10 * 60 * 1000);
  if (WINBACK_URL) { setInterval(runWinbacks, 10 * 60 * 1000); console.log(`[winback] On: ${WINBACK_PRICE} weekly offer ${WINBACK_DELAY_HOURS}h after a failed payment${WINBACK_AUTO === "off" ? " (automatic DMs off, !winback only)" : ""}`); }
  if (METRICS_CHANNEL_ID) {
    console.log(`[metrics] Daily report at ${REPORT_TIME} ${REPORT_TIMEZONE}. Type !today in the metrics channel any time.`);
    setInterval(maybeDailyReport, 60 * 1000);
  } else console.warn("[metrics] METRICS_CHANNEL_ID is not set, so no daily report.");
  if (!STAFF_CHANNEL_ID) console.warn("[inbox] STAFF_CHANNEL_ID is not set.");
  else {
    const ch = await client.channels.fetch(STAFF_CHANNEL_ID).catch((e) => { console.error(`[inbox] Can't see staff channel: ${e.message}`); return null; });
    if (ch) console.log(`[inbox] DM inbox ready: #${ch.name}`);
  }
  if (WHOP_WEBHOOK_SECRET) {
    startWhopServer();
    if (!WHOP_API_KEY) console.warn("[whop] WHOP_API_KEY is not set: sales will count, but can't be matched to ad/organic joins.");
  } else console.log("[whop] WHOP_WEBHOOK_SECRET is not set, so Whop payment tracking is off.");
});

client.login(DISCORD_TOKEN);
