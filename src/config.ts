import 'dotenv/config';

export interface Config {
  telegramBotToken: string;
  allowedChatId: string;
  elevenLabsApiKey: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(
      `Missing required environment variable "${name}". ` +
        'Copy .env.example to .env and fill it in.',
    );
  }
  return value.trim();
}

export const config: Config = {
  telegramBotToken: required('TELEGRAM_BOT_TOKEN'),
  allowedChatId: required('TELEGRAM_ALLOWED_CHAT_ID'),
  elevenLabsApiKey: required('ELEVENLABS_API_KEY'),
};
