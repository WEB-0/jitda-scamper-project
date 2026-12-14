import test from "node:test";
import assert from "node:assert/strict";
import { askCoach, CoachError } from "../lib/coach.js";

const session = { problem: "우산꽂이가 좁다", idea: "칸을 나눈다", events: [] };
const ok = (content) => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }] }), { status: 200 });
const good = JSON.stringify({ lens: "none", reply: "칸은 몇 개가 필요할까요?", nudge: "none" });

test("Upstage에 지침과 대화를 보내고 답을 읽는다", async () => {
  const calls = [];
  const reply = await askCoach(session, {
    apiKey: "k",
    fetch: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return ok(good); },
  });
  assert.equal(reply.reply, "칸은 몇 개가 필요할까요?");
  assert.equal(calls[0].url, "https://api.upstage.ai/v1/chat/completions");
  assert.equal(calls[0].init.headers.Authorization, "Bearer k");
  assert.equal(calls[0].body.model, "solar-pro-4");
  assert.equal(calls[0].body.messages[0].role, "system");
  assert.equal(calls[0].body.messages.at(-1).role, "user");
});

test("형식 지정을 받지 않으면 빼고 다시 묻는다", async () => {
  const bodies = [];
  const reply = await askCoach(session, {
    apiKey: "k",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? new Response("{}", { status: 400 }) : ok("답: " + good);
    },
  });
  assert.equal(reply.nudge, "none");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].response_format, undefined);
});

test("키가 틀리면 not_ready, 붐비면 busy", async () => {
  const fails = (status) => askCoach(session, { apiKey: "k", fetch: async () => new Response("x", { status }) });
  await assert.rejects(fails(401), (e) => e instanceof CoachError && e.code === "not_ready");
  await assert.rejects(fails(429), (e) => e instanceof CoachError && e.code === "busy");
  await assert.rejects(askCoach(session, { apiKey: "" }), (e) => e.code === "not_ready");
});
