# 25k-Plays-Bot[README.md](https://github.com/user-attachments/files/36236462/README.md)
# J25k Picks Trial Bot

What it does:
1. When someone joins the Discord through your **ad invite link**, it waits 30 seconds and DMs them the 2-day free trial offer with a button to your Whop checkout.
2. If they reply, their messages show up in a **private staff channel**, one thread per person.
3. Anything you type in that thread is sent back to them as a DM from the bot. Start a message with `//` to leave a note only staff can see.

---

## Step 1: Create the bot in Discord (10 min)

1. Go to https://discord.com/developers/applications and click **New Application**. Name it "J25k Picks".
2. Left menu: **Bot**.
   - Click **Reset Token** and copy the token. This is your `DISCORD_TOKEN`. Treat it like a password.
   - Under **Privileged Gateway Intents**, turn ON **Server Members Intent** and **Message Content Intent**, then save.
3. Left menu: **OAuth2 → URL Generator**.
   - Scopes: tick **bot**.
   - Bot permissions: tick **Manage Server**, **View Channels**, **Send Messages**, **Send Messages in Threads**, **Create Private Threads**, **Manage Threads**, **Read Message History**, **Embed Links**, **Attach Files**, **Add Reactions**.
   - Open the generated link at the bottom and add the bot to the J25k server.

## Step 2: Set up the server (5 min)

1. Turn on Developer Mode: Discord → Settings → Advanced → **Developer Mode**. You can now right-click anything and choose **Copy ID**.
2. Create a channel, for example `#dm-inbox`. Make it **private** (staff and the bot only). Copy its ID: this is `STAFF_CHANNEL_ID`.
3. Copy the ID of your public welcome channel: `WELCOME_CHANNEL_ID`.
4. Copy the ID of the role Whop gives paying members: `PAID_ROLE_ID`.
5. Make the ad invite: right-click the server → **Invite People** → **Edit invite link** → Expire: **Never**, Max uses: **No limit**. The code is the part after `discord.gg/`. That's `AD_INVITE_CODE`. Use this link **only** in GHL.
6. Server Settings → Roles: drag the bot's role **above** the free and paid roles.

## Step 3: Deploy on Railway (10 min, ~$5/month)

1. Put this folder in a **private** GitHub repo. The `.env` file is ignored and won't be uploaded, which is what you want.
2. Go to https://railway.app → **New Project → Deploy from GitHub repo**, and pick the repo.
3. Open the service → **Variables** tab → add every value from `.env.example` with your real values.
4. Railway runs `npm start` automatically. Open **Deployments → View Logs**. You should see `Logged in as J25k Picks#1234`.

(Render.com works the same way: create a **Background Worker**, start command `npm start`, and add the same variables.)

## Step 4: Test

1. From a second Discord account, join using the ad invite link.
2. Within ~30 seconds that account should get the welcome DM, and a thread should appear in `#dm-inbox`.
3. Reply to the DM from the test account. The reply should show up in the thread.
4. Type in the thread from your main account. The test account should get it as a DM, and you'll see a ✅.

## Run it on your own computer instead (for testing)

1. Install Node.js 18 or newer from https://nodejs.org
2. In this folder, copy `.env.example` to `.env` and fill it in.
3. Run:
   ```
   npm install
   npm start
   ```
It only runs while your computer is on, so use Railway for the real thing.

## Notes

- **Bot DMs only:** the bot can only see DMs sent **to the bot**. It can't see members' private DMs with each other or with you.
- **DMs turned off:** some people block DMs from server members. They get the offer in the welcome channel instead.
- **One message per member:** the bot sends one welcome DM per new member. Don't add bulk or repeated DMs, or Discord may flag the bot as spam.
