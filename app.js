// 스캠퍼 랩의 화면 동작.
// 기록은 이 브라우저에만 저장하고, 코치에게는 문제·아이디어·대화만 보낸다(이름은 보내지 않는다).

import { LENSES, LENS_BY_KEY } from "./scamper.js";

const STORE_KEY = "jitda-scamper/1";
const MAX_EVENTS = 80;
const MAX_SAY = 400;

const EXAMPLE = {
  problem: "교실 우산꽂이가 좁아서 비 오는 날 우산이 뒤섞이고 바닥이 젖는다",
  idea: "우산마다 번호표를 달고 칸이 나뉜 우산꽂이를 만든다",
};

const TROUBLE = {
  network: "연결이 끊겼어요. 인터넷을 확인하고 다시 보내 보세요.",
  busy: "지금 캠퍼에게 질문이 몰렸어요. 잠깐 뒤에 다시 보내 보세요.",
  slow_down: "너무 빨리 보내고 있어요. 조금 쉬었다가 다시 보내 보세요.",
  daily_limit: "오늘 캠퍼가 받을 수 있는 질문이 다 찼어요. 선생님께 알려 주세요.",
  not_ready: "캠퍼가 아직 준비되지 않았어요. 선생님께 알려 주세요.",
  too_long: "대화가 많이 길어졌어요. 이제 기록지로 정리해 봐요.",
  coach_error: "답을 받지 못했어요. 다시 보내 볼까요?",
};

const $ = (id) => document.getElementById(id);

/** 작은 DOM 도우미. 글은 언제나 textContent로만 넣는다. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child);
  }
  return node;
}

function revText(n) {
  return `REV ${String(n).padStart(2, "0")}`;
}

function revBadge(n) {
  return el("span", { class: n === 0 ? "rev rev--zero" : "rev", text: revText(n) });
}

/** "C 결합하기"를 글자만 도드라지게 그린다. */
function lensNodes(key, short = false) {
  const lens = LENS_BY_KEY[key];
  return [el("b", { text: lens.key }), ` ${short ? lens.short : lens.name}`];
}

function today() {
  return new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
}

// ── 기록 ───────────────────────────────

function randomId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fresh() {
  return {
    sid: randomId(),
    code: "",
    name: "",
    problem: "",
    idea: "",
    events: [],
    reflect: { best: "", left: "" },
    date: today(),
  };
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved && typeof saved.problem === "string" && Array.isArray(saved.events)) {
      return { ...fresh(), ...saved, reflect: { best: "", left: "", ...saved.reflect } };
    }
  } catch {
    // 저장소를 쓸 수 없으면 새로 시작한다.
  }
  return null;
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // 저장하지 못해도 이번 수업 동안은 화면에 남아 있다.
  }
}

function forget() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // 지울 것이 없다.
  }
}

const saved = load();
let state = fresh();
let busy = false; // 코치의 답을 기다리는 중
let trouble = null; // 마지막 요청이 실패한 까닭
let troubleText = null; // 코치 연결 쪽에서 직접 준 안내 문구가 있으면 그것을 보여 준다
let openLens = null; // 펼쳐 둔 관점 카드
let pickedLens = null; // 고쳐 쓰기에서 고른 관점
let codeRequired = false;

function revisions() {
  const list = [{ n: 0, text: state.idea, lens: null }];
  for (const ev of state.events) {
    if (ev.t === "revise") list.push({ n: list.length, text: ev.text, lens: ev.lens });
  }
  return list;
}

function currentIdea() {
  return revisions().at(-1);
}

function usedLenses() {
  return new Set(state.events.filter((ev) => ev.t === "revise" && ev.lens).map((ev) => ev.lens));
}

/** 지금 이야기하고 있는 관점: 마지막으로 고른 관점 카드나 코치가 묻고 있는 관점. */
function activeLens() {
  for (let i = state.events.length - 1; i >= 0; i -= 1) {
    const ev = state.events[i];
    if (ev.t === "lens") return ev.lens;
    if (ev.t === "coach") return ev.lens !== "none" ? ev.lens : null;
    if (ev.t === "revise") return null;
  }
  return null;
}

function awaitingCoach() {
  const last = state.events.at(-1);
  return !last || last.t !== "coach";
}

function isFull() {
  return state.events.length >= MAX_EVENTS - 1;
}

// ── 코치에게 묻기 ───────────────────────────────

async function viaServer(payload) {
  let response;
  try {
    response = await fetch("api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw { code: "network" };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // 아래에서 오류로 다룬다.
  }
  if (!response.ok || !data || data.error || typeof data.reply !== "string") {
    throw { code: data?.error || "coach_error" };
  }
  return data;
}

// 다른 방식으로 코치를 연결한 페이지는 window.JITDA_ASK를 미리 정해 둔다.
const transport = window.JITDA_ASK || viaServer;

async function askCoach() {
  if (busy) return;
  busy = true;
  trouble = null;
  troubleText = null;
  renderStudio();
  try {
    const reply = await transport({
      code: state.code,
      sid: state.sid,
      problem: state.problem,
      idea: state.idea,
      events: state.events.map((ev) => {
        if (ev.t === "coach") return { t: ev.t, text: ev.text, lens: ev.lens, nudge: ev.nudge };
        if (ev.t === "say") return { t: ev.t, text: ev.text };
        if (ev.t === "lens") return { t: ev.t, lens: ev.lens };
        return { t: ev.t, text: ev.text, lens: ev.lens };
      }),
    });
    state.events.push({
      t: "coach",
      text: String(reply.reply),
      lens: LENS_BY_KEY[reply.lens] ? reply.lens : "none",
      nudge: reply.nudge === "revise" || reply.nudge === "wrap_up" ? reply.nudge : "none",
    });
    save();
  } catch (error) {
    trouble = error?.code || "coach_error";
    troubleText = typeof error?.text === "string" ? error.text : null;
  }
  busy = false;

  if (trouble === "bad_code") {
    trouble = null;
    show("start");
    fillStartForm();
    startError("수업 코드가 맞지 않아요. 선생님이 알려 준 코드를 다시 확인해 보세요.");
    return;
  }
  renderStudio();
}

function pushAndAsk(event) {
  if (busy || isFull()) return;
  state.events.push(event);
  save();
  askCoach();
}

// ── 화면 바꾸기 ───────────────────────────────

function show(view) {
  document.body.dataset.view = view;
  $("view-start").hidden = view !== "start";
  $("view-studio").hidden = view !== "studio";
  $("view-sheet").hidden = view !== "sheet";
  $("bar-actions").hidden = view === "start";
  $("btn-sheet").hidden = view !== "studio";
  closeResetConfirm();
  if (view === "studio") renderStudio();
  if (view === "sheet") {
    renderRecord();
    $("view-sheet").scrollTop = 0;
  }
}

function setPane(pane) {
  document.body.dataset.pane = pane;
  $("tab-talk").setAttribute("aria-selected", String(pane === "talk"));
  $("tab-card").setAttribute("aria-selected", String(pane === "card"));
  if (pane === "talk") scrollLog();
}

// ── 1. 시작 ───────────────────────────────

function startError(message) {
  const box = $("start-error");
  box.textContent = message || "";
  box.hidden = !message;
}

function fillStartForm() {
  $("in-code").value = state.code;
  $("in-name").value = state.name;
  $("in-problem").value = state.problem;
  $("in-idea").value = state.idea;
  $("field-code").hidden = !codeRequired;
}

function renderResume() {
  const usable = saved && saved.problem && saved.idea;
  $("resume").hidden = !usable;
  if (!usable) return;
  const count = saved.events.filter((ev) => ev.t === "revise").length;
  $("resume-text").textContent = `${saved.problem.slice(0, 60)}${saved.problem.length > 60 ? "…" : ""} · ${revText(count)}`;
}

$("btn-resume").addEventListener("click", () => {
  state = saved;
  show("studio");
});

$("btn-discard").addEventListener("click", () => {
  forget();
  $("resume").hidden = true;
  $("in-problem").focus();
});

$("btn-example").addEventListener("click", () => {
  $("in-problem").value = EXAMPLE.problem;
  $("in-idea").value = EXAMPLE.idea;
  startError("");
  $("in-idea").focus();
});

$("start-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const code = $("in-code").value.trim();
  const problem = $("in-problem").value.trim();
  const idea = $("in-idea").value.trim();

  if (codeRequired && !code) {
    startError("수업 코드를 적어 주세요.");
    $("in-code").focus();
    return;
  }
  if (!problem) {
    startError("해결하려는 문제를 적어 주세요.");
    $("in-problem").focus();
    return;
  }
  if (!idea) {
    startError("지금 생각하고 있는 아이디어를 적어 주세요. 짧아도 괜찮아요.");
    $("in-idea").focus();
    return;
  }

  startError("");
  state = { ...fresh(), code, name: $("in-name").value.trim(), problem, idea };
  save();
  setPane("talk");
  show("studio");
  askCoach();
});

// ── 2. 작업실: 아이디어 카드 ───────────────────────────────

function renderCard() {
  const revs = revisions();
  const now = revs.at(-1);
  const used = usedLenses();

  $("card-problem").textContent = state.problem;
  $("card-idea").textContent = now.text;
  $("card-rev").replaceWith(Object.assign(revBadge(now.n), { id: "card-rev" }));
  $("tab-rev").replaceWith(Object.assign(revBadge(now.n), { id: "tab-rev" }));

  const history = $("card-history");
  history.replaceChildren();
  if (revs.length === 1) {
    history.append(
      el("li", { class: "history__empty", text: "아직 고친 적이 없어요. 이야기하다 생각이 바뀌면 ‘아이디어 고치기’로 직접 고쳐 써요." }),
    );
  } else {
    for (const r of [...revs].reverse()) {
      history.append(
        el(
          "li",
          { class: "history__item" },
          revBadge(r.n),
          r.n === 0
            ? el("span", { class: "history__lens history__lens--zero", text: "처음 아이디어" })
            : el("span", { class: "history__lens" }, r.lens ? lensNodes(r.lens) : "관점을 고르지 않음"),
          el("p", { class: "history__text", text: r.text }),
        ),
      );
    }
  }

  $("tb-name").textContent = state.name || "—";
  $("tb-date").textContent = state.date;
  $("tb-lenses").replaceChildren(
    ...LENSES.map((lens) =>
      el("span", {
        class: used.has(lens.key) ? "stamp stamp--on" : "stamp",
        title: `${lens.name}${used.has(lens.key) ? " (이 관점으로 고쳤어요)" : ""}`,
        text: lens.key,
      }),
    ),
  );

  $("btn-revise-save").disabled = busy;
}

function openRevise() {
  const now = currentIdea();
  pickedLens = activeLens();
  $("revise-form").hidden = false;
  $("btn-revise").hidden = true;
  $("in-revise").value = now.text;
  $("revise-rev").textContent = revText(now.n + 1);
  $("revise-error").hidden = true;
  renderLensPick();
  setPane("card");
  const box = $("in-revise");
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  box.scrollIntoView({ block: "center" });
}

function closeRevise() {
  $("revise-form").hidden = true;
  $("btn-revise").hidden = false;
}

function renderLensPick() {
  $("revise-lenses").replaceChildren(
    ...LENSES.map((lens) =>
      el(
        "button",
        {
          type: "button",
          class: "lenspick__btn",
          "aria-pressed": String(pickedLens === lens.key),
          onclick: () => {
            pickedLens = pickedLens === lens.key ? null : lens.key;
            renderLensPick();
          },
        },
        lensNodes(lens.key, true),
      ),
    ),
  );
}

$("btn-revise").addEventListener("click", openRevise);
$("btn-revise-cancel").addEventListener("click", closeRevise);

$("revise-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("in-revise").value.trim();
  const error = $("revise-error");
  if (!text) {
    error.textContent = "고친 아이디어를 적어 주세요.";
    error.hidden = false;
    return;
  }
  if (text === currentIdea().text) {
    error.textContent = "아직 달라진 곳이 없어요. 바꾸고 싶은 부분을 고쳐 써 보세요.";
    error.hidden = false;
    return;
  }
  if (busy) return;
  closeRevise();
  setPane("talk");
  pushAndAsk({ t: "revise", text, lens: pickedLens });
});

// ── 2. 작업실: 대화 ───────────────────────────────

function renderLog() {
  const log = $("log");
  const items = [];
  let revision = 0;
  const lastCoach = state.events.findLastIndex((ev) => ev.t === "coach");

  state.events.forEach((ev, index) => {
    if (ev.t === "coach") {
      const isLatest = index === lastCoach && index === state.events.length - 1;
      items.push(
        el(
          "div",
          { class: "msg msg--coach" },
          el(
            "div",
            { class: "msg__who" },
            "캠퍼",
            ev.lens !== "none" && el("span", { class: "tag" }, lensNodes(ev.lens)),
          ),
          el("p", { class: "msg__text", text: ev.text }),
          isLatest && ev.nudge === "revise" &&
            el("button", { type: "button", class: "btn btn--rev btn--small", text: "아이디어 고치기", onclick: openRevise }),
          isLatest && ev.nudge === "wrap_up" &&
            el("button", { type: "button", class: "btn btn--line btn--small", text: "기록지 만들기", onclick: () => show("sheet") }),
        ),
      );
    } else if (ev.t === "say") {
      items.push(el("div", { class: "msg msg--me" }, el("p", { class: "msg__text", text: ev.text })));
    } else if (ev.t === "lens") {
      items.push(el("div", { class: "note" }, el("span", {}, lensNodes(ev.lens), " 관점 카드를 골랐어요")));
    } else if (ev.t === "revise") {
      revision += 1;
      items.push(
        el(
          "div",
          { class: "note note--rev" },
          el("div", { class: "note__head" }, revBadge(revision), "아이디어 카드를 고쳐 썼어요"),
          el("p", { class: "note__text", text: ev.text }),
        ),
      );
    }
  });

  if (busy) {
    items.push(
      el(
        "div",
        { class: "wait", role: "status" },
        el("span", { class: "wait__dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")),
        "캠퍼가 읽고 있어요",
      ),
    );
  } else if (trouble || awaitingCoach()) {
    items.push(
      el(
        "div",
        { class: "trouble", role: "alert" },
        el("span", { text: troubleText || TROUBLE[trouble] || "캠퍼의 답을 아직 받지 못했어요." }),
        trouble !== "too_long" && trouble !== "daily_limit" &&
          el("button", { type: "button", class: "btn btn--line btn--small", text: "다시 보내기", onclick: askCoach }),
      ),
    );
  } else if (isFull()) {
    items.push(
      el(
        "div",
        { class: "trouble" },
        el("span", { text: TROUBLE.too_long }),
        el("button", { type: "button", class: "btn btn--line btn--small", text: "기록지 만들기", onclick: () => show("sheet") }),
      ),
    );
  }

  log.replaceChildren(...items);
  scrollLog();
}

function scrollLog() {
  const log = $("log");
  requestAnimationFrame(() => {
    log.scrollTop = log.scrollHeight;
  });
}

function renderRail() {
  const used = usedLenses();
  const now = activeLens();
  $("rail").replaceChildren(
    ...LENSES.map((lens) => {
      const classes = ["tile"];
      if (now === lens.key) classes.push("tile--now");
      if (used.has(lens.key)) classes.push("tile--used");
      const status = [now === lens.key && "지금 이야기하는 관점", used.has(lens.key) && "이 관점으로 고친 적 있음"]
        .filter(Boolean)
        .join(", ");
      return el(
        "button",
        {
          type: "button",
          class: classes.join(" "),
          "aria-expanded": String(openLens === lens.key),
          "aria-controls": "lens-card",
          "aria-label": `${lens.key} ${lens.name}${status ? ` (${status})` : ""}`,
          onclick: () => {
            openLens = openLens === lens.key ? null : lens.key;
            renderDeck();
          },
        },
        el("span", { class: "tile__letter", text: lens.key }),
        el("span", { class: "tile__name", text: lens.short }),
      );
    }),
  );
}

function renderLensCard() {
  const box = $("lens-card");
  const lens = LENS_BY_KEY[openLens];
  box.hidden = !lens;
  if (!lens) return;
  box.replaceChildren(
    el("span", { class: "lenscard__letter", text: lens.key, "aria-hidden": "true" }),
    el("span", { class: "lenscard__name", text: lens.name }),
    el("button", {
      type: "button",
      class: "lenscard__close",
      "aria-label": "관점 카드 닫기",
      text: "×",
      onclick: () => {
        openLens = null;
        renderDeck();
      },
    }),
    el("p", { class: "lenscard__ask", text: lens.ask }),
    el(
      "div",
      { class: "lenscard__body" },
      el("div", {}, el("span", { class: "label", text: "이렇게 물어봐요" }), el("ul", {}, ...lens.stems.map((s) => el("li", { text: s })))),
      el("div", {}, el("span", { class: "label", text: "실제로 이렇게 바뀐 물건" }), el("p", { text: lens.example })),
    ),
    el("button", {
      type: "button",
      class: "btn btn--ink btn--small lenscard__go",
      text: "이 관점으로 질문 받기",
      disabled: busy || isFull() || awaitingCoach(),
      onclick: () => {
        const key = openLens;
        openLens = null;
        pushAndAsk({ t: "lens", lens: key });
      },
    }),
  );
}

function renderDeck() {
  renderRail();
  renderLensCard();

  const blocked = busy || isFull() || awaitingCoach();
  const box = $("in-say");
  const length = box.value.trim().length;
  $("btn-say").disabled = blocked || length === 0;
  for (const quick of document.querySelectorAll(".quick__btn")) quick.disabled = blocked;

  const count = $("say-count");
  const typed = box.value.length;
  count.textContent = typed >= MAX_SAY - 60 ? `${typed} / ${MAX_SAY}` : "";
  count.classList.toggle("quick__count--over", typed >= MAX_SAY);
}

function renderStudio() {
  renderCard();
  renderLog();
  renderDeck();
}

function sendSay(text) {
  const clean = text.trim().slice(0, MAX_SAY);
  if (!clean || busy || isFull() || awaitingCoach()) return;
  const box = $("in-say");
  box.value = "";
  growSay();
  pushAndAsk({ t: "say", text: clean });
}

function growSay() {
  const box = $("in-say");
  box.style.height = "auto";
  box.style.height = `${Math.min(box.scrollHeight + 2, 140)}px`;
}

$("say-form").addEventListener("submit", (event) => {
  event.preventDefault();
  sendSay($("in-say").value);
});

$("in-say").addEventListener("input", () => {
  growSay();
  renderDeck();
});

$("in-say").addEventListener("keydown", (event) => {
  // 한글을 조합하는 중의 Enter는 글자를 확정하는 것이라 보내지 않는다.
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  sendSay($("in-say").value);
});

for (const quick of document.querySelectorAll(".quick__btn")) {
  quick.addEventListener("click", () => sendSay(quick.dataset.say));
}

$("tab-talk").addEventListener("click", () => setPane("talk"));
$("tab-card").addEventListener("click", () => setPane("card"));

// ── 3. 기록지 ───────────────────────────────

function recordSection(n, title, ...body) {
  return el(
    "section",
    { class: "record__sec" },
    el("span", { class: "record__n", text: String(n).padStart(2, "0") }),
    el("div", { class: "record__body" }, el("h2", {}, title), ...body),
  );
}

function reflectField(id, label, key) {
  const print = el("p", { class: "reflect__print", text: state.reflect[key] });
  return el(
    "div",
    { class: "reflect" },
    el("label", { for: id, text: label }),
    el("textarea", {
      id,
      rows: "3",
      maxlength: "400",
      oninput: (event) => {
        state.reflect[key] = event.target.value;
        print.textContent = event.target.value;
        save();
      },
    }),
    print,
  );
}

function renderRecord() {
  const revs = revisions();
  const final = revs.at(-1);
  const used = usedLenses();
  const withChat = $("chk-log").checked;

  const head = el(
    "header",
    { class: "record__head" },
    el(
      "div",
      { class: "record__title" },
      el("h1", { text: "스캠퍼 아이디어 기록지" }),
      el("p", { text: "문제해결활동 · 아이디어 고쳐 쓰기" }),
    ),
    el(
      "dl",
      { class: "titleblock" },
      el("div", { class: "titleblock__cell" }, el("dt", { text: "이름" }), el("dd", { text: state.name || " " })),
      el("div", { class: "titleblock__cell" }, el("dt", { text: "날짜" }), el("dd", { text: state.date })),
      el("div", { class: "titleblock__cell" }, el("dt", { text: "고친 횟수" }), el("dd", { text: `${revs.length - 1}번` })),
      el(
        "div",
        { class: "titleblock__cell" },
        el("dt", { text: "쓴 관점" }),
        el(
          "dd",
          { class: "titleblock__lenses" },
          ...LENSES.map((lens) => el("span", { class: used.has(lens.key) ? "stamp stamp--on" : "stamp", text: lens.key })),
        ),
      ),
    ),
  );

  const steps =
    revs.length > 1
      ? el(
          "table",
          { class: "steps-table" },
          el("thead", {}, el("tr", {}, el("th", { text: "차례" }), el("th", { text: "도움이 된 관점" }), el("th", { text: "고친 아이디어" }))),
          el(
            "tbody",
            {},
            ...revs.slice(1).map((r) =>
              el(
                "tr",
                {},
                el("td", {}, revBadge(r.n)),
                el("td", { text: r.lens ? `${r.lens} ${LENS_BY_KEY[r.lens].name}` : "—" }),
                el("td", { text: r.text }),
              ),
            ),
          ),
        )
      : el("p", { class: "record__empty", text: "아직 고친 기록이 없어요. 작업실로 돌아가 아이디어 카드를 고쳐 써 보세요." });

  const sections = [
    recordSection(1, "해결하려는 문제", el("p", { class: "record__text", text: state.problem })),
    recordSection(2, ["처음 아이디어 ", revBadge(0)], el("p", { class: "record__text", text: state.idea })),
    recordSection(3, "고친 과정", steps),
    recordSection(4, ["마지막 아이디어 ", revBadge(final.n)], el("p", { class: "record__final", text: final.text })),
    recordSection(
      5,
      "돌아보기",
      reflectField("in-best", "가장 도움이 된 관점과 그 까닭", "best"),
      reflectField("in-left", "아직 풀지 못한 점, 더 해 보고 싶은 것", "left"),
    ),
  ];

  if (withChat) {
    let revision = 0;
    const lines = state.events.map((ev) => {
      if (ev.t === "coach") return el("p", {}, el("b", { text: "캠퍼" }), ev.text);
      if (ev.t === "say") return el("p", {}, el("b", { text: "나" }), ev.text);
      if (ev.t === "lens") return el("p", { class: "record__mark", text: `— ${ev.lens} ${LENS_BY_KEY[ev.lens].name} 관점 카드를 골랐다` });
      revision += 1;
      return el("p", { class: "record__mark", text: `— ${revText(revision)} 아이디어 카드를 고쳐 썼다` });
    });
    const chat = recordSection(6, "캠퍼와 나눈 이야기", el("div", { class: "record__chat" }, ...lines));
    chat.classList.add("record__sec--chat");
    sections.push(chat);
  }

  $("record").replaceChildren(head, ...sections);
  $("in-best").value = state.reflect.best;
  $("in-left").value = state.reflect.left;
  $("copy-done").textContent = "";
}

function recordAsText() {
  const revs = revisions();
  const final = revs.at(-1);
  const lines = [
    "스캠퍼 아이디어 기록지",
    `이름: ${state.name || ""}   날짜: ${state.date}`,
    "",
    "1. 해결하려는 문제",
    state.problem,
    "",
    `2. 처음 아이디어 (${revText(0)})`,
    state.idea,
    "",
    "3. 고친 과정",
    ...(revs.length > 1
      ? revs.slice(1).map((r) => `${revText(r.n)} [${r.lens ? `${r.lens} ${LENS_BY_KEY[r.lens].name}` : "관점 없음"}] ${r.text}`)
      : ["(고친 기록 없음)"]),
    "",
    `4. 마지막 아이디어 (${revText(final.n)})`,
    final.text,
    "",
    "5. 돌아보기",
    `가장 도움이 된 관점과 그 까닭: ${state.reflect.best}`,
    `아직 풀지 못한 점, 더 해 보고 싶은 것: ${state.reflect.left}`,
  ];
  if ($("chk-log").checked) {
    let revision = 0;
    lines.push("", "6. 캠퍼와 나눈 이야기");
    for (const ev of state.events) {
      if (ev.t === "coach") lines.push(`캠퍼: ${ev.text}`);
      else if (ev.t === "say") lines.push(`나: ${ev.text}`);
      else if (ev.t === "lens") lines.push(`— ${ev.lens} ${LENS_BY_KEY[ev.lens].name} 관점 카드를 골랐다`);
      else {
        revision += 1;
        lines.push(`— ${revText(revision)} 아이디어 카드를 고쳐 썼다`);
      }
    }
  }
  return lines.join("\n");
}

async function copyRecord() {
  const text = recordAsText();
  let done = false;
  try {
    await navigator.clipboard.writeText(text);
    done = true;
  } catch {
    const box = el("textarea", { style: "position:fixed;opacity:0" });
    box.value = text;
    document.body.append(box);
    box.select();
    try {
      done = document.execCommand("copy");
    } catch {
      done = false;
    }
    box.remove();
  }
  $("copy-done").textContent = done ? "복사했어요. 과제 제출 칸에 붙여 넣으세요." : "복사하지 못했어요. 인쇄 · PDF로 저장을 써 보세요.";
}

$("btn-sheet").addEventListener("click", () => show("sheet"));
$("btn-back").addEventListener("click", () => show("studio"));
$("chk-log").addEventListener("change", renderRecord);
$("btn-copy").addEventListener("click", copyRecord);
$("btn-print").addEventListener("click", () => window.print());

// ── 새로 시작 ───────────────────────────────

function closeResetConfirm() {
  $("reset-confirm").hidden = true;
  $("btn-reset").hidden = false;
}

$("btn-reset").addEventListener("click", () => {
  $("reset-confirm").hidden = false;
  $("btn-reset").hidden = true;
  $("btn-sheet").hidden = true;
  $("btn-reset-no").focus();
});

$("btn-reset-no").addEventListener("click", () => {
  closeResetConfirm();
  $("btn-sheet").hidden = document.body.dataset.view !== "studio";
});

$("btn-reset-yes").addEventListener("click", () => {
  const { code, name } = state;
  forget();
  state = { ...fresh(), code, name };
  busy = false;
  trouble = null;
  openLens = null;
  closeRevise();
  $("resume").hidden = true;
  show("start");
  fillStartForm();
  $("in-problem").focus();
});

// ── 처음 열 때 ───────────────────────────────

async function boot() {
  renderResume();
  fillStartForm();
  show("start");

  if (window.JITDA_ASK) return;
  try {
    const response = await fetch("api/config");
    if (!response.ok) throw new Error("no server");
    const config = await response.json();
    codeRequired = Boolean(config.codeRequired);
    $("field-code").hidden = !codeRequired;
    if (config.ready === false) {
      startError("캠퍼가 아직 준비되지 않았어요. 선생님께 알려 주세요.");
    }
  } catch {
    // 화면만 올라가 있고 코치 서버(api/)가 없는 곳이다.
    startError("캠퍼와 연결되지 않았어요. 선생님께 알려 주세요.");
  }
}

boot();
