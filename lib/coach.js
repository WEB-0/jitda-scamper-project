// 코치에게 한 번 묻고 {reply, lens, nudge}를 받아 온다.
// Upstage Solar의 chat completions(OpenAI와 같은 모양)로 묻는다.

import { SYSTEM_PROMPT } from "./prompt.js";
import { REPLY_SCHEMA, buildMessages, parseReply } from "./messages.js";

export const DEFAULT_MODEL = "solar-pro-4";
const DEFAULT_BASE_URL = "https://api.upstage.ai/v1";
const TIMEOUT_MS = 45_000;

// 코치의 답은 두세 문장이지만, 답하기 전의 생각도 이 한도에 들어가므로 넉넉히 둔다.
const MAX_TOKENS = 4096;

export class CoachError extends Error {
  /** @param {number} status @param {string} code */
  constructor(status, code, cause) {
    super(code, { cause });
    this.status = status;
    this.code = code;
  }
}

async function post(url, key, body, fetchImpl) {
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new CoachError(503, "busy", error);
  }
}

/**
 * @param {{problem: string, idea: string, events: object[]}} session 검증을 마친 기록
 * @param {{model?: string, effort?: string, apiKey?: string, baseUrl?: string, fetch?: typeof fetch}} [options]
 * @returns {Promise<{reply: string, lens: string, nudge: string}>}
 */
export async function askCoach(session, options = {}) {
  const key = options.apiKey ?? process.env.UPSTAGE_API_KEY;
  if (!key) throw new CoachError(500, "not_ready");
  const model = options.model || process.env.COACH_MODEL || DEFAULT_MODEL;
  const base = (options.baseUrl || process.env.UPSTAGE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const url = `${base}/chat/completions`;
  const fetchImpl = options.fetch ?? fetch;

  const plain = {
    model,
    max_tokens: MAX_TOKENS,
    messages: [{ role: "system", content: SYSTEM_PROMPT }, ...buildMessages(session)],
  };
  // 생각 깊이를 정하지 않으면 Solar는 바로 답한다(2~3초). COACH_EFFORT=low 등으로 켜면 더 느려진다.
  const effort = options.effort ?? process.env.COACH_EFFORT;
  const full = {
    ...plain,
    ...(effort ? { reasoning_effort: effort } : {}),
    response_format: {
      type: "json_schema",
      json_schema: { name: "coach_reply", strict: true, schema: REPLY_SCHEMA },
    },
  };

  let response = await post(url, key, full, fetchImpl);
  if (response.status === 400 || response.status === 422) {
    // 모델이 답 형식 지정이나 생각 깊이 설정을 받지 않으면 빼고 다시 묻는다. 형식은 지침에도 적혀 있다.
    response = await post(url, key, plain, fetchImpl);
  }

  if (!response.ok) {
    const detail = new Error(`Upstage ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
    if ([401, 403, 404].includes(response.status)) throw new CoachError(500, "not_ready", detail);
    if (response.status === 429) throw new CoachError(429, "busy", detail);
    if (response.status >= 500) throw new CoachError(503, "busy", detail);
    throw new CoachError(500, "coach_error", detail);
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw new CoachError(502, "coach_error", error);
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === "content_filter") throw new CoachError(200, "declined");

  const reply = parseReply(choice?.message?.content);
  if (!reply) {
    throw new CoachError(502, "coach_error", new Error(`읽을 수 없는 답 (finish_reason: ${choice?.finish_reason})`));
  }
  return reply;
}
