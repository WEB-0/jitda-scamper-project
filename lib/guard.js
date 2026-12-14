// 들어온 요청을 믿기 전에 확인하는 곳: 기록의 꼴, 수업 코드, 요청 횟수.

import { timingSafeEqual } from "node:crypto";
import { LENS_KEYS } from "../public/scamper.js";
import { LENS_VALUES, NUDGE_VALUES } from "./messages.js";

export const LIMITS = {
  problem: 300,
  idea: 400,
  say: 400,
  coach: 1500,
  events: 80,
};

export class RequestError extends Error {
  /** @param {number} status @param {string} code 화면이 안내 문구를 고르는 데 쓰는 이름 */
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function text(value, max, code) {
  if (typeof value !== "string") throw new RequestError(400, code);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new RequestError(400, code);
  return trimmed;
}

/** 화면이 보낸 기록을 확인해 깨끗한 사본으로 돌려준다. 맞지 않으면 RequestError. */
export function parseSession(body) {
  if (!body || typeof body !== "object") throw new RequestError(400, "bad_request");

  const problem = text(body.problem, LIMITS.problem, "bad_card");
  const idea = text(body.idea, LIMITS.idea, "bad_card");

  if (!Array.isArray(body.events)) throw new RequestError(400, "bad_request");
  if (body.events.length > LIMITS.events) throw new RequestError(400, "too_long");

  let revision = 0;
  const events = body.events.map((ev) => {
    if (!ev || typeof ev !== "object") throw new RequestError(400, "bad_request");
    switch (ev.t) {
      case "coach":
        return {
          t: "coach",
          text: text(ev.text, LIMITS.coach, "bad_request"),
          lens: LENS_VALUES.includes(ev.lens) ? ev.lens : "none",
          nudge: NUDGE_VALUES.includes(ev.nudge) ? ev.nudge : "none",
        };
      case "say":
        return { t: "say", text: text(ev.text, LIMITS.say, "bad_request") };
      case "lens":
        if (!LENS_KEYS.includes(ev.lens)) throw new RequestError(400, "bad_request");
        return { t: "lens", lens: ev.lens };
      case "revise":
        revision += 1;
        return {
          t: "revise",
          n: revision,
          text: text(ev.text, LIMITS.idea, "bad_request"),
          lens: LENS_KEYS.includes(ev.lens) ? ev.lens : null,
        };
      default:
        throw new RequestError(400, "bad_request");
    }
  });

  // 코치는 학생 쪽 차례에만 답한다.
  const last = events[events.length - 1];
  if (last && last.t === "coach") throw new RequestError(400, "bad_request");

  return { problem, idea, events };
}

/** 수업 코드가 정해져 있으면 맞는지 본다. 앞뒤 공백과 대소문자는 따지지 않는다. */
export function codeMatches(expected, given) {
  if (!expected) return true;
  if (typeof given !== "string") return false;
  const a = Buffer.from(expected.trim().toLowerCase());
  const b = Buffer.from(given.trim().toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 메모리에 세는 간단한 횟수 제한. 한 학생이 연달아 보내는 것과 하루 총량을 막는다.
 * 서버가 여러 대로 나뉘는 환경에서는 대마다 따로 세므로 대략적인 안전장치다.
 */
export function createLimiter({
  perStudent = 12,
  windowMs = 60_000,
  perDay = 4000,
  now = Date.now,
} = {}) {
  const hits = new Map();
  let day = "";
  let dayCount = 0;

  return {
    /** @returns {"ok" | "slow_down" | "daily_limit"} */
    check(id) {
      const t = now();

      const today = new Date(t).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        dayCount = 0;
      }
      if (dayCount >= perDay) return "daily_limit";

      const recent = (hits.get(id) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= perStudent) {
        hits.set(id, recent);
        return "slow_down";
      }
      recent.push(t);
      hits.set(id, recent);
      dayCount += 1;

      // 오래 조용한 학생의 기록은 치운다.
      if (hits.size > 5000) {
        for (const [key, list] of hits) {
          if (list.every((at) => t - at >= windowMs)) hits.delete(key);
        }
      }
      return "ok";
    },
  };
}
