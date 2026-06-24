import { query, type McpServerConfig } from '@anthropic-ai/claude-agent-sdk';

/** User-facing model key -> Claude model id. */
export const MODELS = {
  opus: 'claude-opus-4-8',
  sonnet: 'claude-sonnet-4-6',
  haiku: 'claude-haiku-4-5',
} as const;

export type ModelKey = keyof typeof MODELS;

/**
 * User-facing permission-mode key -> Agent SDK permissionMode.
 * The literal values are validated against the SDK's expected `permissionMode`
 * type where they're passed to `query()` below.
 */
export const MODES = {
  bypassPermissions: 'bypassPermissions',
  plan: 'plan',
  auto: 'acceptEdits',
} as const;

export type ModeKey = keyof typeof MODES;

export const MODEL_KEYS = Object.keys(MODELS) as ModelKey[];
export const MODE_KEYS = Object.keys(MODES) as ModeKey[];

export interface ClaudeAgentOptions {
  model?: ModelKey;
  mode?: ModeKey;
  cwd?: string;
  /** In-process / external MCP servers exposed to Claude (e.g. the Telegram send_media tool). */
  mcpServers?: Record<string, McpServerConfig>;
  /** Extra instructions appended to Claude Code's default system prompt. */
  appendSystemPrompt?: string;
}

/**
 * Holds the conversational state for a single chat and drives Claude through
 * the Agent SDK's `query()` function. One instance == one logical session.
 *
 * Future features hook in cleanly here:
 *   - project switch: change `cwd` and call `reset()`.
 *   - image input: extend `ask()` to accept a structured prompt with image blocks.
 */
export class ClaudeAgent {
  model: ModelKey;
  mode: ModeKey;
  cwd: string;
  private readonly mcpServers?: Record<string, McpServerConfig>;
  private readonly appendSystemPrompt?: string;
  private sessionId: string | null = null;

  constructor(opts: ClaudeAgentOptions = {}) {
    this.model = opts.model ?? 'opus';
    this.mode = opts.mode ?? 'bypassPermissions';
    this.cwd = opts.cwd ?? process.cwd();
    this.mcpServers = opts.mcpServers;
    this.appendSystemPrompt = opts.appendSystemPrompt;
  }

  setModel(model: ModelKey): void {
    if (!(model in MODELS)) throw new Error(`Unknown model: ${model}`);
    this.model = model;
  }

  setMode(mode: ModeKey): void {
    if (!(mode in MODES)) throw new Error(`Unknown mode: ${mode}`);
    this.mode = mode;
  }

  /** Start a fresh session (used by /new). */
  reset(): void {
    this.sessionId = null;
  }

  /** Send a prompt to Claude and return its final text answer. */
  async ask(prompt: string): Promise<string> {
    let finalText = '';

    const response = query({
      prompt,
      options: {
        model: MODELS[this.model],
        permissionMode: MODES[this.mode],
        cwd: this.cwd,
        resume: this.sessionId ?? undefined,
        mcpServers: this.mcpServers,
        systemPrompt: this.appendSystemPrompt
          ? { type: 'preset', preset: 'claude_code', append: this.appendSystemPrompt }
          : undefined,
      },
    });

    for await (const message of response) {
      switch (message.type) {
        case 'system':
          if (message.subtype === 'init') this.sessionId = message.session_id;
          break;
        case 'result':
          this.sessionId = message.session_id;
          finalText =
            message.subtype === 'success'
              ? message.result
              : `⚠️ Run ended: ${message.subtype}`;
          break;
        default:
          break;
      }
    }

    return finalText;
  }
}
