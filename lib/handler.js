// /api/chat 과 /api/config 의 본체. 어느 서버에 올리든 같은 함수를 쓴다.

import { askCoach, CoachError } from "./coach.js";
import { RequestError, codeMatches, createLimiter, parseSession } from "./guard.js";

const limiter = createLimiter({
  perDay: Number(process.env.DAILY_LIMIT) || 4000,
});

// 코치가 답을 거절했을 때 학생에게 대신 보여 줄 말.
const DECLINED_REPLY = {
  reply: "그 이야기는 제가 같이 다루기 어려워요. 아이디어 카드로 돌아가서, 지금 아이디어에서 가장 마음에 걸리는 부분이 어디인지 말해 줄래요?",
  lens: "none",
  nudge: "none",
};

export function getConfig() {
  return {
    status: 200,
    json: {
      ready: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
      codeRequired: Boolean(process.env.CLASS_CODE),
    },
  };
}

/**
 * @param {unknown} body 이미 JSON으로 읽은 요청 본문
 * @param {{ip?: string, ask?: typeof askCoach}} [context]
 * @returns {Promise<{status: number, json: object}>}
 */
export async function postChat(body, context = {}) {
  const ask = context.ask ?? askCoach;
  try {
    if (!codeMatches(process.env.CLASS_CODE, body?.code)) {
      throw new RequestError(401, "bad_code");
    }
    const session = parseSession(body);

    const student = typeof body.sid === "string" && body.sid ? body.sid.slice(0, 64) : `ip:${context.ip ?? "?"}`;
    const verdict = limiter.check(student);
    if (verdict !== "ok") throw new RequestError(429, verdict);

    return { status: 200, json: await ask(session) };
  } catch (error) {
    if (error instanceof RequestError) {
      return { status: error.status, json: { error: error.code } };
    }
    if (error instanceof CoachError) {
      if (error.code === "declined") return { status: 200, json: DECLINED_REPLY };
      // 학생의 글은 남기지 않고 원인만 적는다.
      console.error(`[coach] ${error.code}:`, error.cause?.message ?? "");
      return { status: error.status, json: { error: error.code } };
    }
    console.error("[chat] 예상하지 못한 오류:", error);
    return { status: 500, json: { error: "coach_error" } };
  }
}
