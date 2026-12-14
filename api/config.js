// Vercel 서버리스 함수. 화면이 수업 코드 칸을 보여 줄지 정하는 데 쓴다.

import { getConfig } from "../lib/handler.js";

export default function handler(req, res) {
  const { status, json } = getConfig();
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(json);
}
