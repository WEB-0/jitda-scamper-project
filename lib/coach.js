// 코치에게 한 번 묻고 {reply, lens, nudge}를 받아 온다.

import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "./prompt.js";
import { REPLY_SCHEMA, buildMessages, parseReply } from "./messages.js";

export const DEFAULT_MODEL = "claude-opus-5-5";

// 이 모델들은 안전 분류기가 요청을 거절했을 때 서버가 다른 모델로 다시 물어 줄 수 있다.
const HAS_SERVER_FALLBACK = /^claude-(opus-5|sonnet-5-5|fable-5)/;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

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

let sharedClient;
function defaultClient() {
  // 키는 환경 변수 ANTHROPIC_API_KEY에서 읽는다.
  sharedClient ??= new Anthropic({ timeout: 45_000, maxRetries: 1 });
  return sharedClient;
}

function firstText(response) {
  for (const block of response.content) {
    if (block.type === "text") return block.text;
  }
  return "";
}

/**
 * @param {{problem: string, idea: string, events: object[]}} session 검증을 마친 기록
 * @param {{client?: Anthropic, model?: string}} [options]
 * @returns {Promise<{reply: string, lens: string, nudge: string}>}
 */
export async function askCoach(session, options = {}) {
  const client = options.client ?? defaultClient();
  const model = options.model || process.env.COACH_MODEL || DEFAULT_MODEL;

  const params = {
    model,
    max_tokens: MAX_TOKENS,
    // 지침은 모든 학생이 함께 쓰는 캐시로, 대화는 학생마다 이어지는 캐시로 둔다.
    cache_control: { type: "ephemeral" },
    system: [
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
    ],
    output_config: {
      effort: "low",
      format: { type: "json_schema", schema: REPLY_SCHEMA },
    },
    messages: buildMessages(session),
  };

  let response;
  try {
    response = HAS_SERVER_FALLBACK.test(model)
      ? await client.beta.messages.create({
          ...params,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
        })
      : await client.messages.create(params);
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new CoachError(500, "not_ready", error);
    }
    if (error instanceof Anthropic.PermissionDeniedError) {
      throw new CoachError(500, "not_ready", error);
    }
    if (error instanceof Anthropic.NotFoundError) {
      throw new CoachError(500, "not_ready", error);
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new CoachError(429, "busy", error);
    }
    if (error instanceof Anthropic.BadRequestError) {
      throw new CoachError(500, "coach_error", error);
    }
    if (error instanceof Anthropic.APIConnectionError) {
      throw new CoachError(503, "busy", error);
    }
    if (error instanceof Anthropic.APIError) {
      throw new CoachError(error.status === 529 ? 503 : 502, "busy", error);
    }
    throw error;
  }

  if (response.stop_reason === "refusal") {
    throw new CoachError(200, "declined");
  }

  const reply = parseReply(firstText(response));
  if (!reply) {
    throw new CoachError(502, "coach_error", new Error(`읽을 수 없는 답 (stop_reason: ${response.stop_reason})`));
  }
  return reply;
}
