// Vercel 서버리스 함수. 본체는 lib/handler.js에 있다.

import { postChat } from "../lib/handler.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "bad_request" });
  }
  const forwarded = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  const { status, json } = await postChat(req.body, { ip });
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(json);
}
