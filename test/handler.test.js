import { test } from "node:test";
import assert from "node:assert/strict";

process.env.CLASS_CODE = "tech-3";
const { getConfig, postChat } = await import("../lib/handler.js");
const { CoachError } = await import("../lib/coach.js");

const body = { code: "tech-3", sid: "s1", problem: "우산이 뒤섞인다", idea: "칸을 나눈다", events: [] };
const reply = { reply: "칸은 몇 개예요?", lens: "none", nudge: "none" };

test("수업 코드가 맞으면 코치의 답을 돌려준다", async () => {
  let seen;
  const result = await postChat(body, { ask: async (session) => ((seen = session), reply) });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json, reply);
  assert.deepEqual(seen, { problem: body.problem, idea: body.idea, events: [] });
});

test("수업 코드가 틀리면 코치에게 묻지 않는다", async () => {
  let asked = false;
  const result = await postChat({ ...body, code: "nope" }, { ask: async () => ((asked = true), reply) });
  assert.equal(result.status, 401);
  assert.deepEqual(result.json, { error: "bad_code" });
  assert.equal(asked, false);
});

test("코치 쪽 오류는 화면이 알아들을 이름으로 바꾼다", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const busy = await postChat({ ...body, sid: "s2" }, { ask: async () => { throw new CoachError(429, "busy"); } });
    assert.deepEqual([busy.status, busy.json], [429, { error: "busy" }]);

    const crash = await postChat({ ...body, sid: "s3" }, { ask: async () => { throw new Error("boom"); } });
    assert.deepEqual([crash.status, crash.json], [500, { error: "coach_error" }]);
  } finally {
    console.error = quiet;
  }
});

test("코치가 답을 거절하면 아이디어로 돌아가자는 말을 대신 보낸다", async () => {
  const result = await postChat({ ...body, sid: "s4" }, { ask: async () => { throw new CoachError(200, "declined"); } });
  assert.equal(result.status, 200);
  assert.equal(result.json.lens, "none");
  assert.match(result.json.reply, /아이디어/);
});

test("설정은 키의 값이 아니라 있는지만 알려 준다", () => {
  const { json } = getConfig();
  assert.deepEqual(Object.keys(json).sort(), ["codeRequired", "ready"]);
  assert.equal(json.codeRequired, true);
});
