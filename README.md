# 🤖 Claude Telegram Bot

A self-hosted **Telegram bot powered by the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk)** — the same agent runtime behind Claude Code. Chat with Claude from Telegram using **text, voice, photos, and video**. Claude can *see* your images, run shell tools to process media, and **send files back** to you.

Runs locally on **macOS, Linux, and Windows**.

---

## ✨ Features

- 💬 **Text chat** with Claude, with a persistent conversation session.
- 🎤 **Voice messages** — transcribed to text with **ElevenLabs Scribe** (`scribe_v2`).
- 🖼️ **Photos** — Claude *sees* the image (analyze, describe, OCR, edit, convert…).
- 🎬 **Video** — inspect metadata, extract frames, convert, trim (via `ffmpeg`).
- 📤 **Sends media back** — any file Claude produces is delivered to your chat.
- ⚡ **`/model`** — switch between **Opus / Sonnet / Haiku** with inline buttons.
- 🔐 **`/mode`** — switch permission mode: **bypassPermissions / plan / auto**.
- 🆕 **`/new`** — start a fresh session.
- 🛡️ **Single-user lock** — only your chat ID is served; everyone else is ignored.
- 💭 Sends an instant **“Thinking…”** message, then **edits it in place** with the answer.

---

## 🧠 How it works

```
 Telegram  ──►  node-telegram-bot-api (polling)  ──►  bot.ts
                                                       │
        text / voice(→Scribe) / photo / video ─────────┤
                                                       ▼
                                            ClaudeAgent.ask()  ──►  Claude Agent SDK  query()
                                                       │                     │
                                            send_media (MCP tool) ◄──────────┘  (Claude can push files back)
                                                       ▼
 Telegram  ◄──  reply text + any output files
```

- **Input:** incoming media is saved to a local `media/` folder; the file path is handed to Claude. Claude reads images directly and uses CLI tools (`ffmpeg`, ImageMagick, `sips` on macOS) for processing.
- **Output:** an in-process **MCP tool** named `send_media` lets Claude send any file back to your chat.

---

## 📋 Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js 18+** | [nodejs.org/download](https://nodejs.org/en/download) — or `nvm`, `winget install OpenJS.NodeJS`, `brew install node`, `apt install nodejs`. |
| **Claude authentication** | Either be signed in to **Claude Code** on this machine, or provide an `ANTHROPIC_API_KEY`. |
| **ffmpeg** *(optional, for video)* | Needed for video processing. Images work without it. Install instructions below. |

### Installing ffmpeg (optional — enables video)

| OS | Command |
|---|---|
| **macOS** | `brew install ffmpeg` |
| **Windows** | `winget install Gyan.FFmpeg`  (or `choco install ffmpeg`, or `scoop install ffmpeg`) |
| **Linux (Debian/Ubuntu)** | `sudo apt install ffmpeg` |
| **Linux (Fedora)** | `sudo dnf install ffmpeg` |
| **Linux (Arch)** | `sudo pacman -S ffmpeg` |

> Images also benefit from **ImageMagick** (`magick`) on Windows/Linux; macOS has `sips` built in.

---

## 🚀 Setup

```bash
# 1. Clone
git clone https://github.com/shayansdq/claude-telegram-bot.git
cd claude-telegram-bot

# 2. Install dependencies
npm install

# 3. Create your .env from the template
#    macOS / Linux:
cp .env.example .env
#    Windows (PowerShell):
#    Copy-Item .env.example .env

# 4. Open .env and fill in the REQUIRED values (see the table below)
```

---

## 🔑 Configuration (`.env`)

Open `.env` and fill in every **REQUIRED** value. **Never commit this file** — it is git-ignored.

| Variable | Required | What it is / how to get it |
|---|:---:|---|
| `TELEGRAM_BOT_TOKEN` | ✅ | Create a bot with [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token (looks like `123456789:AAE...`). |
| `TELEGRAM_ALLOWED_CHAT_ID` | ✅ | Your numeric Telegram chat ID — the **only** chat allowed. Start the bot, message it, and read `Ignored message from chat <id>` in the console; or ask [@userinfobot](https://t.me/userinfobot). |
| `ELEVENLABS_API_KEY` | ✅ | From [elevenlabs.io](https://elevenlabs.io) → Profile → API Keys. Used to transcribe voice messages. |
| `ANTHROPIC_API_KEY` | ⬜ Optional | Leave **blank** if you're signed in to Claude Code. Set it only to authenticate via API key instead ([console.anthropic.com](https://console.anthropic.com)). |

---

## ▶️ Running

### Quick start (foreground)
```bash
npm start
```
Runs while the terminal is open; `Ctrl+C` stops it. You should see:
```
🤖 Bot started (model: Opus, mode: Bypass). Serving chat ID <your id>.
```

### Always-on (recommended) — with [pm2](https://pm2.keymetrics.io/)
Keeps the bot running in the background, restarts on crash, and can auto-start on boot.
```bash
npm install -g pm2

pm2 start npm --name claude-bot -- start
pm2 save        # remember the process
pm2 startup     # prints one command — run it to auto-start on boot
```
Manage it:
```bash
pm2 logs claude-bot       # live logs
pm2 restart claude-bot    # restart (after editing code)
pm2 stop claude-bot       # stop
pm2 list                  # status
```

### Production build (optional)
```bash
npm run build      # compiles TypeScript to dist/
node dist/index.js
```

> ⚠️ **Run only ONE instance at a time.** Two pollers on the same bot token cause a Telegram **409 Conflict** and neither will work.

---

## 💬 Usage

Open Telegram and message your bot.

| You send | What happens |
|---|---|
| **Text** | Claude replies (the "Thinking…" message is edited in place). |
| **Voice** | Transcribed via ElevenLabs Scribe, then answered. |
| **Photo** (optional caption) | Claude *sees* the image and acts on your caption. |
| **Video** (optional caption) | Claude inspects/processes it with `ffmpeg`. |
| **File** (document) | Claude inspects/processes it. |

**Commands**

| Command | Action |
|---|---|
| `/new` | Start a fresh conversation session. |
| `/model` | Switch model: **Opus / Sonnet / Haiku** (inline buttons). |
| `/mode` | Switch permission mode (below). |
| `/help` | Show usage. |

**Example captions to try on a photo:**
- “What is in this image?”
- “Make it grayscale and send it back.”
- “Resize this to 512px wide and return it.”

**On a video:**
- “How long is this and what resolution?”
- “Extract the first frame and send it to me.”

### Permission modes (`/mode`)

| Mode | Behavior |
|---|---|
| **bypassPermissions** (default) | Claude can run tools freely — needed for editing/processing media. |
| **plan** | Claude only *plans*; it doesn't run tools or change files. |
| **auto** | Auto-accepts edits; other tools may be restricted. |

> Media editing and `send_media` work best in **bypassPermissions** mode.

---

## 🗂️ Project structure

```
src/
  index.ts        Entry point → startBot()
  config.ts       Loads & validates .env
  claude.ts       ClaudeAgent — wraps the Agent SDK query(), holds model/mode/session
  transcribe.ts   ElevenLabs Scribe (voice → text)
  media.ts        Media download/send, the send_media MCP tool, media prompts
  bot.ts          Telegram wiring: commands, inline keyboards, message routing
```

---

## 🧩 Extending

The code is structured for easy additions:
- **Voice replies** → add a text-to-speech step after `agent.ask()` in `bot.ts`.
- **Project / folder switching** → `ClaudeAgent.cwd` already exists; add a `/project` command.
- **More tools** → add tools to the in-process MCP server in `media.ts` (`createTelegramMcp`).

---

## 🛠️ Troubleshooting

| Symptom | Fix |
|---|---|
| **Bot doesn't respond / polling errors** | Network/firewall issue reaching `api.telegram.org`. If Telegram is blocked in your region, connect a VPN/proxy. The bot retries automatically once connectivity returns. |
| **409 Conflict** in logs | Another instance is already polling the same token. Stop the others (`pm2 stop`, close extra terminals). |
| **Voice/transcription fails** | Check `ELEVENLABS_API_KEY` and your ElevenLabs quota. |
| **Video does nothing** | Install `ffmpeg` (see table above) and restart the bot. |
| **“larger than 20 MB”** | Telegram limits **bot downloads** to ~20 MB — send a smaller file. |
| **Claude replies fail / auth error** | Sign in to Claude Code on this machine, or set `ANTHROPIC_API_KEY` in `.env`. |

---

## 🔒 Security

- **Never commit `.env`** — it holds your secrets and is git-ignored by default.
- If a token/key is ever exposed, **rotate it**: regenerate the bot token via @BotFather (`/revoke`) and the ElevenLabs key in your dashboard.
- The bot only serves the single `TELEGRAM_ALLOWED_CHAT_ID`; all other chats are ignored.
- In `bypassPermissions` mode Claude can run shell commands on your machine — run it on a machine you trust.

---

## 📄 License

[MIT](LICENSE) © Shayan Sadeghi
