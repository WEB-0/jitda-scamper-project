// 작업실의 기록(카드와 사건들)을 코치에게 보낼 대화로 바꾸고, 코치의 답을 읽는다.
// 브라우저와 서버 어디서나 돌도록 다른 모듈에 기대지 않는다.

import { LENS_KEYS, lensLabel } from "../public/scamper.js";

export const LENS_VALUES = [...LENS_KEYS, "none"];
export const NUDGE_VALUES = ["none", "revise", "wrap_up"];

export const REPLY_SCHEMA = {
  type: "object",
  properties: {
    lens: { type: "string", enum: LENS_VALUES },
    reply: { type: "string" },
    nudge: { type: "string", enum: NUDGE_VALUES },
  },
  required: ["lens", "reply", "nudge"],
  additionalProperties: false,
};

const APP = "〔작업실〕";

/** 학생이 친 글에서 앱 신호 표시를 지운다. 신호를 흉내 낼 수 없게 하려는 것. */
export function cleanStudentText(text) {
  return String(text).replace(/[〔〕]/g, "").trim();
}

function rev(n) {
  return `REV ${String(n).padStart(2, "0")}`;
}

/**
 * @param {{problem: string, idea: string, events: Array<object>}} session 검증을 마친 기록
 * @returns {Array<{role: "user"|"assistant", content: string}>} 항상 user 차례로 끝난다
 */
export function buildMessages(session) {
  const messages = [
    {
      role: "user",
      content: [
        `${APP} 학생이 아이디어 카드를 들고 작업실에 들어왔다.`,
        `해결하려는 문제: ${cleanStudentText(session.problem)}`,
        `처음 아이디어(${rev(0)}): ${cleanStudentText(session.idea)}`,
      ].join("\n"),
    },
  ];

  for (const ev of session.events) {
    if (ev.t === "coach") {
      // 코치가 냈던 답과 같은 꼴로 되돌려 준다.
      messages.push({
        role: "assistant",
        content: JSON.stringify({ lens: ev.lens, reply: ev.text, nudge: ev.nudge }),
      });
    } else if (ev.t === "say") {
      messages.push({ role: "user", content: cleanStudentText(ev.text) });
    } else if (ev.t === "lens") {
      messages.push({
        role: "user",
        content: `${APP} 학생이 관점 카드를 골랐다: ${lensLabel(ev.lens)}`,
      });
    } else if (ev.t === "revise") {
      const helped = ev.lens ? lensLabel(ev.lens) : "따로 고르지 않음";
      messages.push({
        role: "user",
        content: [
          `${APP} 학생이 아이디어 카드를 고쳐 썼다. (${rev(ev.n)}, 도움이 된 관점: ${helped})`,
          `고친 아이디어: ${cleanStudentText(ev.text)}`,
        ].join("\n"),
      });
    }
  }
  return messages;
}

/**
 * 코치가 낸 글에서 {lens, reply, nudge}를 꺼낸다. 꼴이 맞지 않으면 null.
 * 앞뒤에 다른 글이 붙어 와도 첫 { 부터 마지막 } 까지를 읽어 본다.
 */
export function parseReply(raw) {
  if (typeof raw !== "string") return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      value = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return normalizeReply(value);
}

export function normalizeReply(value) {
  if (!value || typeof value !== "object") return null;
  const reply = typeof value.reply === "string" ? value.reply.trim() : "";
  if (!reply) return null;
  return {
    reply,
    lens: LENS_VALUES.includes(value.lens) ? value.lens : "none",
    nudge: NUDGE_VALUES.includes(value.nudge) ? value.nudge : "none",
  };
}
