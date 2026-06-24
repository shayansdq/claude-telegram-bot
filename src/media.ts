import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import TelegramBot from 'node-telegram-bot-api';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { config } from './config.js';

/** Where incoming/outgoing media lives — also the agent's working directory root. */
export const WORK_DIR = process.cwd();
export const MEDIA_DIR = path.join(WORK_DIR, 'media');

export type MediaKind = 'image' | 'video' | 'file';

export async function ensureMediaDir(): Promise<void> {
  await mkdir(MEDIA_DIR, { recursive: true });
}

/**
 * Download a Telegram file to disk.
 * Note: the Bot API `getFile` download path is limited to ~20 MB.
 */
export async function downloadTelegramFile(
  bot: TelegramBot,
  fileId: string,
  destPath: string,
): Promise<void> {
  let link: string;
  try {
    link = await bot.getFileLink(fileId);
  } catch {
    throw new Error('Could not fetch the file from Telegram (it may be larger than 20 MB).');
  }
  const res = await fetch(link);
  if (!res.ok) throw new Error(`Failed to download file (${res.status}).`);
  const buffer = Buffer.from(await res.arrayBuffer());
  await writeFile(destPath, buffer);
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tiff', '.heic']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);

/** Send a local file back to a chat, picking the right Telegram method by extension. */
export async function sendFileByType(
  bot: TelegramBot,
  chatId: number | string,
  absPath: string,
  caption?: string,
): Promise<void> {
  const ext = path.extname(absPath).toLowerCase();
  const options = caption ? { caption } : undefined;
  if (IMAGE_EXTS.has(ext)) {
    await bot.sendPhoto(chatId, absPath, options);
  } else if (ext === '.gif') {
    await bot.sendAnimation(chatId, absPath, options);
  } else if (VIDEO_EXTS.has(ext)) {
    await bot.sendVideo(chatId, absPath, options);
  } else {
    await bot.sendDocument(chatId, absPath, options);
  }
}

/** Classify a file extension so the prompt can describe it correctly. */
export function classifyExt(ext: string): MediaKind {
  const e = ext.toLowerCase();
  if (IMAGE_EXTS.has(e)) return 'image';
  if (VIDEO_EXTS.has(e) || e === '.gif') return 'video';
  return 'file';
}

/**
 * In-process MCP server exposing a single `send_media` tool so Claude can push
 * files back to the user. The handler closes over the Telegram `bot`.
 */
export function createTelegramMcp(bot: TelegramBot) {
  return createSdkMcpServer({
    name: 'telegram',
    version: '1.0.0',
    tools: [
      tool(
        'send_media',
        'Send a file from disk back to the Telegram user (image, video, GIF, or any document). ' +
          'Use this to deliver any output file you produce.',
        {
          path: z
            .string()
            .describe('Path to the file to send (absolute, or relative to the working directory).'),
          caption: z.string().optional().describe('Optional caption shown with the file.'),
        },
        async (args) => {
          const abs = path.isAbsolute(args.path)
            ? args.path
            : path.resolve(WORK_DIR, args.path);
          await sendFileByType(bot, config.allowedChatId, abs, args.caption);
          return {
            content: [{ type: 'text', text: `Sent ${path.basename(abs)} to the user.` }],
          };
        },
      ),
    ],
  });
}

/** Per-OS hint for which image tools are likely available. */
const IMAGE_TOOL_HINT =
  process.platform === 'darwin'
    ? '`sips` (built into macOS), or `ffmpeg` / ImageMagick (`magick`) if installed'
    : process.platform === 'win32'
      ? '`ffmpeg` or ImageMagick (`magick`), whichever is installed'
      : '`ffmpeg`, ImageMagick (`magick` / `convert`), or other image CLIs installed on the system';

/** Durable, session-wide instructions appended to Claude's system prompt. */
export const MEDIA_SYSTEM_APPEND = [
  'You are operating as a Telegram assistant that can exchange media with the user.',
  'Files the user sends are saved on disk under the `media/` directory; their paths are given to you in the message.',
  'You can VIEW images directly with the Read tool. For media manipulation, prefer cross-platform',
  'command-line tools and check availability first (`which <tool>` on macOS/Linux, `where <tool>` on Windows):',
  `for images, ${IMAGE_TOOL_HINT};`,
  'for video, `ffmpeg` / `ffprobe` (metadata, frame extraction, conversion, trimming).',
  'Write any output files under the `media/` directory.',
  'To deliver a file to the user, call the `send_media` tool with the file path (and an optional caption).',
  'Your final text reply is sent to the user automatically, so you do not need send_media for plain text.',
].join(' ');

/** Per-message prompt describing the file the user just sent. */
export function buildMediaPrompt(
  kind: MediaKind,
  filePath: string,
  caption?: string,
): string {
  const label = kind === 'image' ? 'an image' : kind === 'video' ? 'a video' : 'a file';
  const instruction =
    caption && caption.trim().length > 0
      ? `Their instructions: "${caption.trim()}"`
      : 'They gave no caption. ' +
        (kind === 'image'
          ? 'Describe the image and note anything notable.'
          : kind === 'video'
            ? 'Report its key properties (duration, resolution, format) using ffprobe.'
            : 'Inspect the file and summarize what it is.');

  return [
    `The user sent ${label}, saved at: ${filePath}`,
    instruction,
    'If you produce an output file the user should receive, send it with the send_media tool.',
  ].join('\n');
}
