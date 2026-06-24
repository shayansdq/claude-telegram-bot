import path from 'node:path';
import TelegramBot from 'node-telegram-bot-api';
import { config } from './config.js';
import {
  ClaudeAgent,
  MODELS,
  MODES,
  MODEL_KEYS,
  MODE_KEYS,
  type ModelKey,
  type ModeKey,
} from './claude.js';
import { transcribeVoice } from './transcribe.js';
import {
  ensureMediaDir,
  downloadTelegramFile,
  createTelegramMcp,
  buildMediaPrompt,
  classifyExt,
  MEDIA_SYSTEM_APPEND,
  MEDIA_DIR,
  type MediaKind,
} from './media.js';

const TELEGRAM_MSG_LIMIT = 4096;

const MODEL_LABELS: Record<ModelKey, string> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
};

const MODE_LABELS: Record<ModeKey, string> = {
  bypassPermissions: 'Bypass',
  plan: 'Plan',
  auto: 'Auto',
};

const HELP_TEXT = [
  '🤖 Claude Agent bot',
  '',
  'Send a text or voice message and I will run it through Claude.',
  '',
  'Commands:',
  '/new — start a fresh session',
  '/model — switch model (Opus / Sonnet / Haiku)',
  '/mode — switch permission mode (bypass / plan / auto)',
  '/help — show this message',
].join('\n');

const bot = new TelegramBot(config.telegramBotToken, { polling: true });
const telegramMcp = createTelegramMcp(bot);
const agent = new ClaudeAgent({
  mcpServers: { telegram: telegramMcp },
  appendSystemPrompt: MEDIA_SYSTEM_APPEND,
});

// ---- Access control ---------------------------------------------------------

function isAllowed(chatId: number | undefined): boolean {
  return chatId !== undefined && String(chatId) === config.allowedChatId;
}

// ---- Sequential task queue --------------------------------------------------
// Prompts run one at a time: the Claude session is resumed in order, so
// overlapping `ask()` calls would tangle the conversation.

let queue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task).catch((err) => console.error('Task error:', err));
}

// ---- Inline keyboards -------------------------------------------------------

function optionKeyboard<K extends string>(
  kind: 'model' | 'mode',
  keys: readonly K[],
  labels: Record<K, string>,
  current: K,
): TelegramBot.InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      keys.map((key) => ({
        text: key === current ? `✅ ${labels[key]}` : labels[key],
        callback_data: `${kind}:${key}`,
      })),
    ],
  };
}

const modelKeyboard = () =>
  optionKeyboard('model', MODEL_KEYS, MODEL_LABELS, agent.model);
const modeKeyboard = () =>
  optionKeyboard('mode', MODE_KEYS, MODE_LABELS, agent.mode);

// ---- Outgoing message helpers ----------------------------------------------

function splitText(text: string, limit = TELEGRAM_MSG_LIMIT): string[] {
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

/** Edit the status message with the answer; spill overflow into new messages. */
async function deliver(
  chatId: number,
  messageId: number,
  text: string,
): Promise<void> {
  const chunks = splitText(text);
  await bot.editMessageText(chunks[0], {
    chat_id: chatId,
    message_id: messageId,
  });
  for (let i = 1; i < chunks.length; i++) {
    await bot.sendMessage(chatId, chunks[i]);
  }
}

// ---- Core flows -------------------------------------------------------------

/** Send "Thinking...", run the prompt, then edit that same message in place. */
async function handlePrompt(chatId: number, prompt: string): Promise<void> {
  const status = await bot.sendMessage(chatId, '🤔 Thinking...');
  try {
    const reply = await agent.ask(prompt);
    await deliver(chatId, status.message_id, reply || '(empty response)');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await bot
      .editMessageText(`❌ ${message}`, {
        chat_id: chatId,
        message_id: status.message_id,
      })
      .catch(() => undefined);
  }
}

async function handleVoice(msg: TelegramBot.Message): Promise<void> {
  const chatId = msg.chat.id;
  const voice = msg.voice;
  if (!voice) return;

  const status = await bot.sendMessage(chatId, '🎤 Transcribing...');
  try {
    const link = await bot.getFileLink(voice.file_id);
    const res = await fetch(link);
    if (!res.ok) throw new Error(`Failed to download voice (${res.status})`);
    const audio = Buffer.from(await res.arrayBuffer());
    const text = await transcribeVoice(audio);
    await bot
      .editMessageText(`🎤 “${text}”`, {
        chat_id: chatId,
        message_id: status.message_id,
      })
      .catch(() => undefined);
    await handlePrompt(chatId, text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await bot
      .editMessageText(`❌ ${message}`, {
        chat_id: chatId,
        message_id: status.message_id,
      })
      .catch(() => undefined);
  }
}

interface MediaInput {
  fileId: string;
  ext: string;
  kind: MediaKind;
}

/** Download an incoming photo/video/file, hand it to Claude, deliver the reply. */
async function handleMedia(
  msg: TelegramBot.Message,
  media: MediaInput,
): Promise<void> {
  const chatId = msg.chat.id;
  const status = await bot.sendMessage(chatId, '📥 Downloading...');
  try {
    const dest = path.join(MEDIA_DIR, `in-${Date.now()}${media.ext}`);
    await downloadTelegramFile(bot, media.fileId, dest);
    await bot
      .editMessageText('🤔 Thinking...', {
        chat_id: chatId,
        message_id: status.message_id,
      })
      .catch(() => undefined);
    const reply = await agent.ask(buildMediaPrompt(media.kind, dest, msg.caption));
    await deliver(chatId, status.message_id, reply || '(done)');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await bot
      .editMessageText(`❌ ${message}`, {
        chat_id: chatId,
        message_id: status.message_id,
      })
      .catch(() => undefined);
  }
}

async function handleCommand(chatId: number, text: string): Promise<void> {
  const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();
  switch (cmd) {
    case '/start':
    case '/help':
      await bot.sendMessage(chatId, HELP_TEXT);
      break;
    case '/new':
      agent.reset();
      await bot.sendMessage(chatId, '🆕 Started a new session.');
      break;
    case '/model':
      await bot.sendMessage(chatId, `Current model: ${MODEL_LABELS[agent.model]}`, {
        reply_markup: modelKeyboard(),
      });
      break;
    case '/mode':
      await bot.sendMessage(chatId, `Current mode: ${MODE_LABELS[agent.mode]}`, {
        reply_markup: modeKeyboard(),
      });
      break;
    default:
      await bot.sendMessage(chatId, `Unknown command: ${cmd}\n\n${HELP_TEXT}`);
  }
}

// ---- Event wiring -----------------------------------------------------------

function registerHandlers(): void {
  bot.on('message', (msg) => {
    if (!isAllowed(msg.chat.id)) {
      console.log(`Ignored message from chat ${msg.chat.id}`);
      return;
    }

    if (msg.voice) {
      enqueue(() => handleVoice(msg));
      return;
    }

    if (msg.photo && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      enqueue(() =>
        handleMedia(msg, { fileId: largest.file_id, ext: '.jpg', kind: 'image' }),
      );
      return;
    }

    if (msg.video) {
      enqueue(() =>
        handleMedia(msg, { fileId: msg.video!.file_id, ext: '.mp4', kind: 'video' }),
      );
      return;
    }

    if (msg.animation) {
      enqueue(() =>
        handleMedia(msg, { fileId: msg.animation!.file_id, ext: '.mp4', kind: 'video' }),
      );
      return;
    }

    if (msg.document) {
      const ext = path.extname(msg.document.file_name ?? '') || '.bin';
      enqueue(() =>
        handleMedia(msg, {
          fileId: msg.document!.file_id,
          ext,
          kind: classifyExt(ext),
        }),
      );
      return;
    }

    const text = msg.text;
    if (!text) return;

    if (text.startsWith('/')) {
      // Commands are lightweight — handle immediately, don't block the queue.
      void handleCommand(msg.chat.id, text);
      return;
    }

    enqueue(() => handlePrompt(msg.chat.id, text));
  });

  bot.on('callback_query', async (cbq) => {
    const chatId = cbq.message?.chat.id;
    const messageId = cbq.message?.message_id;
    if (!isAllowed(chatId) || messageId === undefined) {
      await bot.answerCallbackQuery(cbq.id).catch(() => undefined);
      return;
    }

    const [kind, value] = (cbq.data ?? '').split(':');
    try {
      if (kind === 'model' && value in MODELS) {
        agent.setModel(value as ModelKey);
        await bot.editMessageReplyMarkup(modelKeyboard(), {
          chat_id: chatId,
          message_id: messageId,
        });
        await bot.answerCallbackQuery(cbq.id, {
          text: `Model: ${MODEL_LABELS[value as ModelKey]}`,
        });
      } else if (kind === 'mode' && value in MODES) {
        agent.setMode(value as ModeKey);
        await bot.editMessageReplyMarkup(modeKeyboard(), {
          chat_id: chatId,
          message_id: messageId,
        });
        await bot.answerCallbackQuery(cbq.id, {
          text: `Mode: ${MODE_LABELS[value as ModeKey]}`,
        });
      } else {
        await bot.answerCallbackQuery(cbq.id);
      }
    } catch (err) {
      console.error('Callback error:', err);
      await bot.answerCallbackQuery(cbq.id, { text: 'Error' }).catch(() => undefined);
    }
  });

  bot.on('polling_error', (err) => console.error('Polling error:', err.message));
}

export async function startBot(): Promise<void> {
  await ensureMediaDir();
  registerHandlers();
  console.log(
    `🤖 Bot started (model: ${MODEL_LABELS[agent.model]}, mode: ${MODE_LABELS[agent.mode]}). ` +
      `Serving chat ID ${config.allowedChatId}.`,
  );
}
