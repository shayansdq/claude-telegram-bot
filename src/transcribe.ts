import { config } from './config.js';

const SCRIBE_ENDPOINT = 'https://api.elevenlabs.io/v1/speech-to-text';
const SCRIBE_MODEL_ID = 'scribe_v2';

interface ScribeResponse {
  text?: string;
}

/**
 * Transcribe a voice recording with ElevenLabs Scribe (model_id: scribe_v2).
 * Uses Node 18+ global `fetch` / `FormData` / `Blob`.
 *
 * @param audio    Raw audio bytes (Telegram voice notes are OGG/Opus).
 * @param filename File name hint for the multipart upload.
 */
export async function transcribeVoice(
  audio: Buffer,
  filename = 'voice.ogg',
): Promise<string> {
  const form = new FormData();
  form.append('model_id', SCRIBE_MODEL_ID);
  form.append('file', new Blob([audio], { type: 'audio/ogg' }), filename);

  const res = await fetch(SCRIBE_ENDPOINT, {
    method: 'POST',
    headers: { 'xi-api-key': config.elevenLabsApiKey },
    body: form,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ElevenLabs Scribe ${res.status}: ${body}`);
  }

  const data = (await res.json()) as ScribeResponse;
  const text = (data.text ?? '').trim();
  if (!text) throw new Error('Scribe returned an empty transcription.');
  return text;
}
