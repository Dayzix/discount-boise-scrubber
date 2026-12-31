/**
 * Harmless idle "thoughts" for the Night Workshop bots. DeepSeek only writes
 * short text bubbles for display; it receives no tools, credentials, file
 * access or action requests and cannot change anything.
 */
import {
  DEFAULT_DEEPSEEK_MODEL,
  deepseekJson,
  getDeepSeekApiKey,
} from '../deepseek.js';

export const BOT_THOUGHT_IDS = ['scout', 'reader', 'tally', 'courier'];

const BOT_THOUGHT_PROMPT = [
  'Write darkly funny, sarcastic, slightly unhinged one-line idle thoughts for four tiny warehouse robots.',
  'They cannot take any actions in the outside world; these are only sleepy inner thoughts.',
  'Lean into dark humor and existential robot comedy about Facebook captchas, checkpoints, rate limits,',
  'getting logged out, suspicious Facebook bouncers, shadow bans, and robots plotting ridiculous petty revenge.',
  'It is comedy only: never give actual instructions, steps, links, code, tool names or actionable ways',
  'to bypass or defeat Facebook restrictions. No real personal data, no slurs, no hate, no sexual content.',
  'Each thought must be at most 55 characters and read like a short quote bubble.',
  'scout is NIggy (finds Facebook auction posts), reader is Unemployed Dave (reads bid comments),',
  'tally is Crashout (builds the auction sheet), courier is MR FuckYoBitch (sends it to the iPhone).',
  'Return JSON only in this shape:',
  '{"thoughts":{"scout":["..."],"reader":["..."],"tally":["..."],"courier":["..."]}}',
].join(' ');

const ACTIONABLE_THOUGHT =
  /(https?:\/\/|www\.|```|\bstep\s*\d|\bhere(?:'s| is) how\b|\buse (?:a |an )?(?:proxy|vpn|bot|cookie|script|tool)|\brotate (?:your )?(?:ip|proxy|identity)|\bbypass (?:by|with|using)|\bevade (?:detection|facebook)|\bsolve the captcha with)/i;

function cleanThought(value) {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (!text) return '';
  if (ACTIONABLE_THOUGHT.test(text)) return '';
  return text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;
}

export async function generateBotThoughts({
  apiKey = getDeepSeekApiKey(),
  model = DEFAULT_DEEPSEEK_MODEL,
  count = 6,
  system = 'You write harmless idle thoughts for tiny robots. Output JSON only.',
  user = BOT_THOUGHT_PROMPT,
  maxTokens = 6000,
  timeoutMs = 25_000,
  temperature = 1.05,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) {
    return { ok: false, reason: 'no-key', thoughts: {} };
  }
  try {
    const parsed = await deepseekJson({
      apiKey,
      model,
      system,
      user: `${user} Give exactly ${count} different thoughts for each character.`,
      maxTokens,
      temperature,
      timeoutMs,
      fetchImpl,
    });
    const raw = parsed?.thoughts;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reason: 'bad-shape', thoughts: {} };
    }
    const thoughts = {};
    let total = 0;
    for (const id of BOT_THOUGHT_IDS) {
      const list = Array.isArray(raw[id]) ? raw[id] : [];
      const cleaned = [...new Set(list.map(cleanThought).filter(Boolean))].slice(0, count);
      if (cleaned.length > 0) {
        thoughts[id] = cleaned;
        total += cleaned.length;
      }
    }
    if (total === 0) {
      return { ok: false, reason: 'empty', thoughts: {} };
    }
    return { ok: true, thoughts };
  } catch (error) {
    return {
      ok: false,
      reason: 'error',
      error: String(error?.message || error),
      thoughts: {},
    };
  }
}
