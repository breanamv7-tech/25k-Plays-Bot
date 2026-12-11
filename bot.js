// J25k Picks – trial offer bot
// 1) DMs new members (from the ad invite) a 2-day free trial offer.
// 2) Every DM a member sends the bot shows up in a private staff channel, one thread per member.
// 3) Anything staff type in that thread is sent back to the member as a DM from the bot.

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
} = process.env;

// Accepts one role ID or several separated by commas (e.g. monthly,weekly)
const PAID_ROLE_IDS = (PAID_ROLE_ID || "").split(",").map((x) => x.trim()).filter(Boolean);

if (!DISCORD_TOKEN || !TRIAL_URL) {
  console.error("Missing DISCORD_TOKEN or TRIAL_URL in .env");
  process.exit(1);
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

function trialMessage(member) {
  const embed = new EmbedBuilder()
    .setColor(0x22b866)
    .setTitle("Welcome to J25k Picks 👋")
    .setDescription(
      `Hey ${member.user.username}, you're in. Free picks are posted in the free channels.\n\n` +
      "Want everything? Start a **2-day free trial** of the paid group:\n" +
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
  console.log(`[join] ${member.user.tag} via ${usedCode || "unknown invite"}`);

  if (AD_INVITE_CODE && usedCode !== AD_INVITE_CODE) return;

  setTimeout(async () => {
    const fresh = await member.fetch().catch(() => null);
    if (!fresh) return;                                         // left already
    if (PAID_ROLE_IDS.some((id) => fresh.roles.cache.has(id))) return; // already paying (monthly or weekly)
    try {
      await fresh.send(trialMessage(fresh));
      console.log(`[dm] trial offer sent to ${fresh.user.tag}`);
      await logToThread(fresh.user, "📤 **Bot sent the 2-day free trial offer.**");
    } catch {
      const ch = fresh.guild.channels.cache.get(WELCOME_CHANNEL_ID);
      if (ch) await ch.send({ content: `${fresh}`, ...trialMessage(fresh) }).catch(() => {});
      console.log(`[dm] ${fresh.user.tag} has DMs off, posted in welcome channel`);
    }
  }, 30_000);
});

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
  if (!STAFF_CHANNEL_ID) console.warn("[inbox] STAFF_CHANNEL_ID is not set.");
  else {
    const ch = await client.channels.fetch(STAFF_CHANNEL_ID).catch((e) => { console.error(`[inbox] Can't see staff channel: ${e.message}`); return null; });
    if (ch) console.log(`[inbox] DM inbox ready: #${ch.name}`);
  }
});

client.login(DISCORD_TOKEN);
