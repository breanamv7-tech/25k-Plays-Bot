// J25k Picks – offer bot
// 1) Members who join through the AD invite get the 2-day free trial offer right away.
// 2) Everyone else (organic joins) gets the discounted day pass offer right away.
// 3) Organic members who haven't bought a day pass (or a plan) 48 hours later get the 2-day free trial offer.
// 4) Every DM a member sends the bot shows up in a private staff channel, one thread per member.
// 5) Anything staff type in that thread is sent back to the member as a DM from the bot.

require("dotenv").config();
const {
  Client, GatewayIntentBits, Partials, ChannelType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
} = require("discord.js");

const {
  DISCORD_TOKEN, TRIAL_URL,
  PRICE_AFTER_TRIAL = "$175/month (Monthly) or $55/week (Weekly)",
  TRIAL_LABEL = "Monthly $175/mo · 2 Days Free",
  TRIAL_URL_2, TRIAL_LABEL_2 = "Weekly $55/wk · 2 Days Free",
  AD_INVITE_CODE, PAID_ROLE_ID, WELCOME_CHANNEL_ID, STAFF_CHANNEL_ID,
  DAYPASS_URL, DAYPASS_PRICE = "$6.99", DAYPASS_REGULAR_PRICE = "$10", DAYPASS_ROLE_ID,
  TRIAL_FOLLOWUP_HOURS = "48",
  DATA_DIR = "./data",
} = process.env;

const fs = require("fs");
const path = require("path");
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

// DM a member; if their DMs are closed, optionally post in the welcome channel instead.
async function sendOffer(member, payload, label, fallbackToChannel = true) {
  try {
    await member.send(payload);
    console.log(`[dm] ${label} sent to ${member.user.tag}`);
    return true;
  } catch {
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

  let usedCode = null;
  const invites = await member.guild.invites.fetch().catch(() => null);
  if (invites) {
    invites.forEach((inv) => { if (inv.uses > (inviteUses.get(inv.code) || 0)) usedCode = inv.code; });
    invites.forEach((inv) => inviteUses.set(inv.code, inv.uses));
  }
  const fromAd = !AD_INVITE_CODE || usedCode === AD_INVITE_CODE;
  console.log(`[join] ${member.user.tag} via ${usedCode || "unknown invite"} (${fromAd ? "ad" : "organic"})`);

  const r = rec(member.id);
  r.joinedAt = Date.now();
  r.source = fromAd ? "ad" : "organic";
  r.offers = [];
  delete r.boughtDayPass; delete r.trialFollowUpSent;
  saveStore();

  setTimeout(async () => {
    const fresh = await member.fetch().catch(() => null);
    if (!fresh) return;                                   // left already
    if (hasAnyRole(fresh, PAID_ROLE_IDS)) return;         // already paying (monthly or weekly)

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
client.on("guildMemberUpdate", (before, after) => {
  const gained = (id) => id && !before.roles.cache.has(id) && after.roles.cache.has(id);
  if (gained(DAYPASS_ROLE_ID)) {
    rec(after.id).boughtDayPass = true; saveStore();
    console.log(`[buy] ${after.user.tag} bought a day pass`);
  }
  if (PAID_ROLE_IDS.some(gained)) {
    rec(after.id).paid = true; saveStore();
    console.log(`[buy] ${after.user.tag} started a plan`);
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

  // Member -> bot DM: copy it into their staff thread
  if (msg.channel.type === ChannelType.DM) {
    if (!STAFF_CHANNEL_ID) return;
    const files = [...msg.attachments.values()].map((a) => a.url);
    const body = (msg.content || "") + (files.length ? `\n${files.join("\n")}` : "");
    if (!body) console.warn("[inbox] Got a DM with no text. Turn on Message Content Intent in the Developer Portal.");
    // Threads open only when someone replies. On their first reply, add a header for context.
    const existing = await getThread(msg.author, false);
    if (!existing) {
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

/* ---------------- start ---------------- */

client.once("ready", async () => {
  for (const guild of client.guilds.cache.values()) await cacheInvites(guild);
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`[store] ${Object.keys(store).length} members on record (${STORE_FILE})`);
  if (AD_INVITE_CODE && !DAYPASS_URL) console.warn("[setup] DAYPASS_URL is not set: organic joins won't get the day pass offer.");
  if (AD_INVITE_CODE && !DAYPASS_ROLE_ID) console.warn("[setup] DAYPASS_ROLE_ID is not set: the bot can't tell who bought a day pass.");
  runFollowUps();
  setInterval(runFollowUps, 10 * 60 * 1000);
  if (!STAFF_CHANNEL_ID) console.warn("[inbox] STAFF_CHANNEL_ID is not set.");
  else {
    const ch = await client.channels.fetch(STAFF_CHANNEL_ID).catch((e) => { console.error(`[inbox] Can't see staff channel: ${e.message}`); return null; });
    if (ch) console.log(`[inbox] DM inbox ready: #${ch.name}`);
  }
});

client.login(DISCORD_TOKEN);
