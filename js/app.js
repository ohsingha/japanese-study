"use strict";

const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;
const $ = (id) => document.getElementById(id);

// 저장소를 못 쓰는 환경(일부 사생활 보호 모드)에서도 앱은 동작하게 합니다.
function load(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; }
}
function save(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); }
  catch { notice("이 브라우저에서는 설정과 즐겨찾기를 저장할 수 없어요."); }
}

const settings = { furigana: true, pron: true, hideMeaning: false, weakOnly: false, ...load("jp.settings", {}) };
delete settings.voice; // 목소리는 하나만 씁니다
const favorites = new Set(load("jp.favorites", []));
let category = load("jp.category", "all");           // 주제
let filter = load("jp.filter", "all");               // 필터: all | favorites | them
if (category === "favorites") {                      // 예전에는 즐겨찾기가 주제 탭이었습니다
  [category, filter] = ["all", "favorites"];
  save("jp.category", category);
  save("jp.filter", filter);
}
let topicsOpen = false;
let listening = null;                                // 끝까지 들으면 "본 문장"이 되는 문장
let data = { categories: [], sentences: [] };
let words = [];
let mode = load("jp.mode", "list");                 // list | listen | words
let inbox = load("jp.inbox", []);                   // 아직 정리하지 않은 단어
let current = null;                                 // 듣기 연습 중인 문장
let lastId = null;
let view = "single";                                // 문장 화면: single | list | session | days | day | test
let session = null;                                 // 진행 중인 오늘의 학습
let dayView = null;                                 // 보고 있는 일차
let test = null;                                    // 진행 중인 일차 듣기 테스트
let singleId = null;                                // 한 문장 화면에 보이는 문장
let previousId = null;                              // 방금 본 문장 (바로 다시 뽑지 않습니다)
let audioManifest = {};
const player = new Audio();
let playingButton = null;

let noticeTimer;
function notice(message) {
  $("notice").textContent = message || "";
  $("notice").hidden = !message;
  clearTimeout(noticeTimer);
  if (message) noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 6000);
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function furigana(text) {
  const p = el("p", { className: "ja", lang: "ja" });
  let last = 0;
  for (const m of text.matchAll(RUBY)) {
    p.append(text.slice(last, m.index), el("ruby", {}, m[1], el("rt", {}, m[2])));
    last = m.index + m[0].length;
  }
  p.append(text.slice(last));
  return p;
}

const plain = (text) => text.replace(RUBY, "$1");

function stop() {
  player.pause();
  playingButton?.classList.remove("playing");
  playingButton = null;
}

async function play(id, speed, button, auto = false) {
  stop();
  notice("");
  const version = audioManifest[id]?.[speed];
  if (!version) { notice("음성 파일이 아직 없어요."); return false; }
  const file = speed === "normal" ? id : `${id}-${speed}`;
  player.src = `audio/${file}.mp3?v=${version}`;
  playingButton = button;
  playingId = id;
  button.classList.add("playing");
  try {
    await player.play();
  } catch (e) {
    if (e.name === "AbortError") return; // 다른 버튼을 눌러 바뀐 경우
    stop();
    if (auto && e.name === "NotAllowedError") return; // 누르기 전 자동 재생은 브라우저가 막습니다
    notice("음성을 재생하지 못했어요. 인터넷 연결을 확인해 주세요.");
    return false;
  }
}
let playingId = null;
let onHeard = null;                                 // 지금 화면이 "다 들었다"를 기다릴 때
player.addEventListener("ended", () => {
  stop();
  const done = onHeard;
  onHeard = null;
  done?.();
  if (listening && playingId === listening.id && !seen.has(listening.id)) {
    markSeen(listening);
    if (view === "day") render();
  }
});

function meaning(text) {
  const button = el("button", { type: "button", className: "ko" });
  const cover = (on) => {
    button.classList.toggle("covered", on);
    button.textContent = on ? "눌러서 해석 보기" : text;
  };
  cover(settings.hideMeaning);
  button.addEventListener("click", () => {
    if (settings.hideMeaning) cover(!button.classList.contains("covered"));
  });
  return button;
}

function playRow(audioId) {
  return el("div", { className: "play" }, ...[["normal", "▶ 보통"], ["slow", "🐢 천천히"]].map(([speed, label]) => {
    const b = el("button", { type: "button" }, label);
    b.dataset.speed = speed;
    b.addEventListener("click", () => play(audioId, speed, b));
    return b;
  }));
}

function listenRow(audioId, heard, failed) {
  const controls = playRow(audioId);
  controls.firstChild.textContent = "▶ 다시 듣기";
  const listen = (speed, button, auto) => {
    onHeard = heard;
    play(audioId, speed, button, auto).then((ok) => { if (ok === false) failed(); });
  };
  for (const button of controls.children) {
    const fresh = button.cloneNode(true);
    fresh.addEventListener("click", () => listen(fresh.dataset.speed, fresh));
    button.replaceWith(fresh);
  }
  return { controls, start: () => listen("normal", controls.firstChild, true) };
}

const BY = { them: "👂 듣는 말", me: "🗣 내가 하는 말", both: "👂🗣 둘 다 쓰는 말" };
const byTag = (by) => el("span", { className: `by by-${by}` }, BY[by]);

// 내 대답, 정중한 표현, 예문처럼 카드 안에 덧붙는 문장
function extra(label, part, audioId, by) {
  return el("section", { className: "extra" },
    el("span", { className: "label" }, label),
    ...(by ? [byTag(by)] : []),
    furigana(part.ja),
    el("p", { className: "pron" }, part.pron),
    ...(part.ko ? [meaning(part.ko)] : []),
    playRow(audioId));
}

// 문장에서 익힐 핵심 단어
function keyWord(word) {
  return el("section", { className: "extra" },
    el("span", { className: "label" }, "핵심 단어"),
    furigana(word.word),
    meaning(word.ko));
}

function favButton(id) {
  const fav = el("button", { type: "button", className: "fav" });
  const showFav = () => {
    const on = favorites.has(id);
    fav.textContent = on ? "★" : "☆";
    fav.setAttribute("aria-pressed", on);
    fav.setAttribute("aria-label", on ? "즐겨찾기 해제" : "즐겨찾기 추가");
  };
  showFav();
  fav.addEventListener("click", () => {
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    save("jp.favorites", [...favorites]);
    showFav();
    // 한 문장 화면에서는 ☆을 풀어도 보던 문장을 그대로 둡니다
    if (mode === "list" && view === "list" && filter === "favorites") render();
  });
  return fav;
}

function card(s) {
  return el("article", { className: "card" },
    byTag(s.by),
    el("div", { className: "top" }, furigana(s.ja), favButton(s.id)),
    el("p", { className: "pron" }, s.pron),
    meaning(s.ko),
    playRow(s.id),
    ...(s.key ? [keyWord(s.key)] : []),
    ...(s.reply ? [extra("내 대답", s.reply, `${s.id}-reply`, "me")] : []),
    ...(s.polite ? [extra("정중하게", s.polite, `${s.id}-polite`)] : []),
    ...(s.casual ? [extra("친구끼리라면", s.casual, `${s.id}-casual`)] : []),
    ...(s.note ? [el("p", { className: "note" }, s.note)] : []));
}

function inCategory() {
  return data.sentences.filter((s) =>
    (category === "all" || s.category === category) &&
    (filter === "favorites" ? favorites.has(s.id) : filter === "them" ? s.by !== "me" : true));
}

function emptyText() {
  return el("p", { className: "empty" },
    filter === "favorites" ? "☆을 눌러 즐겨찾기에 담아 보세요." : "문장이 없어요.");
}

/* ---------- 일차·연속 학습 ---------- */

const PER_DAY = 10;
const seen = new Set(load("jp.seen", []));          // 오늘의 학습·일차 보기에서 본 문장
let streak = load("jp.streak", { last: "", count: 0 });

// 데이터 파일 순서대로 10문장씩. 새 문장은 뒤에 붙으므로 앞 일차는 바뀌지 않습니다
const days = () => Array.from({ length: Math.ceil(data.sentences.length / PER_DAY) },
  (_, i) => data.sentences.slice(i * PER_DAY, (i + 1) * PER_DAY));
const dayDone = (list) => list.every((s) => seen.has(s.id));

function dayPosition(s) {
  const i = data.sentences.indexOf(s);
  const day = Math.floor(i / PER_DAY);
  return `${day + 1}일차 · ${(i % PER_DAY) + 1}/${days()[day].length}`;
}

// 어제나 오늘 공부했으면 이어지는 중입니다 (오늘 아직 안 봤어도 어제까지의 숫자를 보여 줍니다)
const streakCount = () => (streak.last === dayString() || streak.last === dayString(-1) ? streak.count : 0);

function showStreak() {
  $("streak").textContent = `🔥 ${streakCount()}일`;
}

function studied() {
  if (streak.last !== dayString()) {
    streak = { last: dayString(), count: streak.last === dayString(-1) ? streak.count + 1 : 1 };
    save("jp.streak", streak);
  }
  showStreak();
}

// 끝까지 듣거나 "다음"을 누른 문장만 본 것으로 칩니다 (화면에 뜬 것만으로는 치지 않습니다)
function markSeen(s) {
  if (seen.has(s.id)) return;
  seen.add(s.id);
  save("jp.seen", [...seen]);
  enroll([s.id]);
  const log = todayLog();
  log.fresh.push(s.id);
  save("jp.reviewLog", log);
}

const DAILY_LIMIT = 30;                            // 하루에 새로 꺼내는 복습 문장 수

// 오늘 판정한 복습(done), 오늘 틀린 것(wrong), 오늘 새로 본 문장(fresh)
function todayLog() {
  const log = load("jp.reviewLog", null);
  if (log?.date !== dayString()) return { date: dayString(), done: [], wrong: [], fresh: [] };
  log.fresh ??= []; // 예전 기록에는 없습니다
  return log;
}

// 오늘 복습할 것: 틀린 것, 오래 밀린 것부터 30개까지. 넘는 것은 날짜를 바꾸지 않고 남겨 둡니다
function todayReviews() {
  const due = quizItems(data.sentences).filter(isDue);
  const log = todayLog();
  // 오늘 틀린 것은 상한과 상관없이 다시 나옵니다 ("몰랐어 = 오늘 다시")
  const again = due.filter((x) => log.wrong.includes(x.id) || log.done.includes(x.id));
  const rest = due.filter((x) => !again.includes(x)).sort((a, b) =>
    isWeak(b) - isWeak(a) || review[a.id].due.localeCompare(review[b.id].due));
  const room = Math.max(DAILY_LIMIT - log.done.length, 0);
  return { queue: [...again, ...rest.slice(0, room)], deferred: Math.max(rest.length - room, 0) };
}

// 판정 하나를 반영합니다
function judge(x, wrong) {
  const log = todayLog();
  if (review[x.id] && isDue(x) && !log.done.includes(x.id)) log.done.push(x.id);
  if (wrong && !log.wrong.includes(x.id)) log.wrong.push(x.id);
  save("jp.reviewLog", log);
  mark(x, wrong);
}

// 본 새 문장은 내일 복습에 넣습니다 (틀림 표시 없이, 기존 기록은 그대로). 맞히면 7일 → 14일 → 30일
function enroll(ids) {
  const added = ids.filter((id) => !review[id] && data.sentences.some((s) => s.id === id));
  for (const id of added) review[id] = { weak: 0, level: 2, due: dayString(1) };
  if (added.length) save("jp.review", review);
}

// 테스트에서 맞히면 7일 뒤로. "다시 연습" 중인 문장은 두 번 규칙을 지키려고 건드리지 않습니다
function passTest(id) {
  const old = review[id];
  const later = dayString(GAPS[2]);
  if (old?.weak || old?.due >= later) return;
  review[id] = { weak: 0, level: Math.max(old?.level ?? 0, 3), due: later };
  save("jp.review", review);
}

// 아직 완료하지 않은 가장 이른 일차에서 안 본 문장. 하루에 PER_DAY개까지
const newSentences = () => (days().find((d) => !dayDone(d)) ?? []).filter((s) => !seen.has(s.id))
  .slice(0, Math.max(PER_DAY - todayLog().fresh.length, 0));

// 판정 뒤에 언제 다시 나오는지 (저장된 복습 날짜 그대로)
function nextText(items) {
  const left = Math.min(...items.map((x) => Math.round((Date.parse(review[x.id].due) - Date.parse(dayString())) / 86400000)));
  return left <= 0 ? "오늘 다시 나와요" : left === 1 ? "내일 다시 나와요" : `${left}일 뒤 다시 나와요`;
}

function judgeRow(onJudge) {
  return el("div", { className: "judge" }, ...[["⭕ 알아들었어", false], ["❌ 몰랐어", true]].map(([label, wrong]) =>
    navButton(label, () => onJudge(wrong))));
}

// 다음으로 넘어가는 버튼은 항상 화면 아래에 고정합니다
const bottomBar = (...nodes) => el("div", { className: "bottom" }, el("div", {}, ...nodes));

// 판정 뒤 다음으로 넘어가기 전에 보여 주는 안내와 버튼
function feedback(text, onNext) {
  return [el("article", { className: "card quiz" }, el("p", { className: "hint" }, text)),
    bottomBar(navButton("다음 ▶", onNext))];
}

// 학습·테스트 중 맨 위: 진행 표시와 그만하기
const studyBar = (progress, onQuit) => el("div", { className: "studybar" },
  el("p", { className: "status" }, progress), navButton("그만하기", onQuit));

/* ---------- 일차 듣기 테스트 ---------- */

const meaningKey = (text) => text.replace(/[\s.,!?…~]/g, "");

// 정답 1개 + 오답 3개. 같은 일차의 뜻을 먼저 쓰고, 모자라면 다른 문장에서 채웁니다
function choicesFor(answer, day) {
  const picked = [answer.ko];
  const used = new Set([meaningKey(answer.ko)]);
  for (const s of [...shuffle(day), ...shuffle(data.sentences)]) {
    if (picked.length === 4) break;
    if (used.has(meaningKey(s.ko))) continue;
    used.add(meaningKey(s.ko));
    picked.push(s.ko);
  }
  return shuffle(picked);
}

function testButton(i, label = "📝 테스트 시작") {
  const b = navButton(label, () => startTest(i));
  b.className = "big start-test";
  return b;
}

function startTest(i) {
  test = { i, queue: shuffle(days()[i]), index: 0, wrong: [] };
  go("test");
  askQuestion();
}

// 새 문제를 낼 때만 보기를 정하고 음성을 자동으로 틉니다
function askQuestion() {
  const s = test.queue[test.index];
  if (s) Object.assign(test, { choices: choicesFor(s, days()[test.i]), picked: null, heard: false });
  render();
  window.scrollTo(0, 0);
  if (s) startListening?.();
}

function answerQuestion(choice) {
  const s = test.queue[test.index];
  stop();
  test.picked = choice;
  studied();
  // 틀리면 오늘 복습에, 맞히면 7일 뒤 복습에 넣습니다
  if (choice !== s.ko) {
    test.wrong.push(s);
    judge({ id: s.id }, true);
  } else {
    passTest(s.id);
  }
  render();
  window.scrollTo(0, 0);
}

function renderTest() {
  const { i, queue, index, wrong, choices, picked } = test;
  const s = queue[index];
  const back = row(navButton("일차로 돌아가기", () => openDay(i)), navButton("일차 목록", () => go("days")));
  if (!s) {
    const missed = wrong.map((w) => el("article", { className: "card" },
      furigana(w.ja), el("p", { className: "pron" }, w.pron), el("p", {}, w.ko), playRow(w.id)));
    return $("list").replaceChildren(
      el("p", { className: "score" }, `${i + 1}일차 테스트 결과 ${queue.length - wrong.length}/${queue.length}`),
      ...(wrong.length ? [] : [el("p", { className: "status" }, "모두 맞혔어요! 🎉")]),
      el("p", { className: "status enrolled" }, "복습: 틀린 문장은 오늘, 맞힌 문장은 7일 뒤 (다시 연습 중이거나 더 뒤로 잡힌 문장은 그대로)"),
      ...missed, testButton(i, "📝 다시 테스트"), back);
  }
  const head = studyBar(`${i + 1}일차 테스트 ${index + 1}/${queue.length}`, () => openDay(i));
  if (picked === null) {
    const list = el("div", { className: "choices" }, ...choices.map((text) => navButton(text, () => answerQuestion(text))));
    const hint = el("p", { className: "hint" });
    const show = () => {
      test.heard = true;
      list.hidden = false;
      hint.textContent = "🎧 뜻을 골라 주세요";
    };
    hint.textContent = "🎧 음성이 끝나면 보기가 나와요";
    list.hidden = true;
    // 음성이 아예 안 나오는 경우에도 막히지 않게 보기를 엽니다
    const { controls, start } = listenRow(s.id, show, show);
    startListening = start;
    if (test.heard) show();
    return $("list").replaceChildren(head,
      el("article", { className: "card quiz" }, hint, controls), list);
  }
  const right = picked === s.ko;
  const next = navButton(index + 1 < queue.length ? "다음 문제 ▶" : "결과 보기", () => {
    test.index += 1;
    askQuestion();
  });
  // 해석 가리기와 상관없이 정답은 바로 보여줍니다
  const hide = settings.hideMeaning;
  settings.hideMeaning = false;
  const answer = card({ ...s, reply: undefined, polite: undefined, casual: undefined });
  settings.hideMeaning = hide;
  $("list").replaceChildren(head,
    el("p", { className: "score" }, right ? "⭕ 정답" : "❌ 오답"),
    ...(right ? [] : [el("p", { className: "status" }, `고른 답: ${picked}`)]),
    answer, bottomBar(next));
}

// 판정 뒤에 보여 주는 정답 카드. 해석 가리기와 상관없이 뜻을 바로 보여줍니다
function shownAnswer(item) {
  const hide = settings.hideMeaning;
  settings.hideMeaning = false;
  const answer = answerCard(item);
  settings.hideMeaning = hide;
  return answer;
}

/* ---------- 문장 ---------- */

function go(next) {
  view = next;
  render();
  window.scrollTo(0, 0);
}

// 한 문장 화면을 엽니다. id가 없으면 지금 주제에서 무작위로 뽑습니다
function openSingle(id = null) {
  previousId = singleId ?? previousId;
  singleId = id;
  go("single");
}

function navButton(label, action) {
  const b = el("button", { type: "button" }, label);
  b.addEventListener("click", () => { notice(""); action(); });
  return b;
}

const row = (...buttons) => el("div", { className: "row" }, ...buttons);

function bigCard(s) {
  const node = card(s);
  node.classList.add("single");
  node.prepend(el("p", { className: "position" }, dayPosition(s)));
  return node;
}

function listCard(s) {
  const node = card(s);
  node.classList.add("pick");
  node.tabIndex = 0;
  node.addEventListener("click", (event) => {
    // 재생·즐겨찾기·가린 해석을 누른 것은 문장 열기가 아닙니다
    if (event.target.closest(settings.hideMeaning ? "button, .play" : "button:not(.ko), .play")) return;
    openSingle(s.id);
  });
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target === node) openSingle(s.id);
  });
  return node;
}

function todayCard() {
  const { queue, deferred } = todayReviews();
  const due = queue.length;
  const fresh = newSentences().length;
  const start = navButton("시작", startSession);
  start.disabled = !due && !fresh;
  return el("section", { className: "today" },
    el("div", {},
      el("strong", {}, "오늘의 학습"),
      el("p", {}, `오늘 복습 ${due}문장 · ${fresh ? `새 문장 ${fresh}개` : days().every(dayDone) ? "모든 일차 완료" : "오늘 새 문장 완료"}`),
      ...(deferred ? [el("p", {}, `하루 ${DAILY_LIMIT}문장을 넘는 ${deferred}개는 내일로 미뤘어요`)] : [])),
    start);
}

function startSession() {
  const steps = [
    ...todayReviews().queue.map((item) => ({ s: item.sentence, item, review: true })),
    ...newSentences().map((s) => ({ s, review: false })),
  ];
  const reviews = steps.filter((x) => x.review).length;
  session = { steps, index: 0, reviews, fresh: steps.length - reviews, feedback: "", heard: false };
  go("session");
  playStep();
}

// 복습 카드는 음성부터 들려줍니다. 자동 재생이 막히면 ▶ 다시 듣기를 누르면 됩니다
let startListening = null;
function playStep() {
  const step = session.steps[session.index];
  if (step?.review) startListening?.();
}

function advance() {
  session.index += 1;
  session.feedback = "";
  session.heard = false;
  render();
  window.scrollTo(0, 0);
  playStep();
}

function renderSession() {
  const { steps, index, reviews, fresh } = session;
  const step = steps[index];
  if (!step) {
    // 이번에 새 문장을 다 본 일차는 바로 테스트할 수 있습니다
    const finished = days().flatMap((d, i) =>
      dayDone(d) && steps.some((x) => !x.review && d.includes(x.s)) ? [testButton(i, `📝 ${i + 1}일차 테스트 시작`)] : []);
    const tomorrow = steps.filter((x) => !x.review && review[x.s.id]?.due === dayString(1)).length;
    return $("list").replaceChildren(el("p", { className: "empty" },
      `오늘의 학습을 마쳤어요! 복습 ${steps.filter((x) => x.review && !x.again).length}문장 · 새 문장 ${fresh}개`),
      ...(tomorrow ? [el("p", { className: "status enrolled" }, `새 문장 ${tomorrow}개는 내일 복습에 들어가요.`)] : []), ...finished, row(navButton("한 문장 보기", () => openSingle())));
  }
  const progress = step.review
    ? `복습 ${index + 1}/${reviews}`
    : `${reviews ? "" : "복습 없음 · "}새 문장 ${index - reviews + 1}/${fresh}`;
  const head = studyBar(progress, () => openSingle());
  if (session.feedback) {
    const answer = shownAnswer(step.item);
    answer.classList.add("show-pron"); // 복습 정답은 한글 발음을 꺼 두었어도 보여 줍니다
    const [message, next] = feedback(session.feedback, advance);
    return $("list").replaceChildren(head, message, answer, next);
  }
  if (!step.review) {
    studied();
    listening = step.s;
    return $("list").replaceChildren(head, bigCard(step.s),
      bottomBar(navButton("다음 ▶", () => { markSeen(step.s); advance(); })));
  }

  // 복습: 원문과 뜻은 숨긴 채로, 다 들은 뒤에 판정합니다
  studied();
  const { item } = step;
  const actions = judgeRow((wrong) => {
    stop();
    judge(item, wrong);
    // 몰랐던 것은 이번 복습 끝에 한 번 더 냅니다
    if (wrong && !step.again) {
      const at = session.steps.findIndex((x, i) => i > session.index && !x.review);
      session.steps.splice(at < 0 ? session.steps.length : at, 0, { ...step, again: true });
      session.reviews += 1;
    }
    session.feedback = nextText([item]);
    render();
    window.scrollTo(0, 0);
  });
  const allow = () => {
    session.heard = true;
    for (const b of actions.children) b.disabled = false;
    hint.textContent = item.by === "me" ? "🎧 따라 말해 보고 판정해 주세요" : "🎧 뜻을 떠올렸으면 판정해 주세요";
  };
  const hint = el("p", { className: "hint" }, "🎧 음성을 끝까지 듣고 판정해 주세요");
  const skip = row(navButton("음성이 안 나와요 · 건너뛰기", advance));
  skip.hidden = true;
  const { controls, start } = listenRow(item.id, allow, () => { skip.hidden = false; });
  startListening = start;
  for (const b of actions.children) b.disabled = true;
  if (session.heard) allow();
  $("list").replaceChildren(head,
    el("article", { className: "card quiz" }, byTag(item.by), hint, controls),
    skip, bottomBar(actions));
}

function renderDays() {
  const buttons = days().map((list, i) => {
    const done = dayDone(list);
    const count = list.filter((s) => seen.has(s.id)).length;
    const b = navButton(`${i + 1}일차 ${done ? "✓" : `${count}/${list.length}`}`, () => openDay(i));
    b.classList.toggle("done", done);
    return b;
  });
  $("list").replaceChildren(row(navButton("한 문장 보기", () => openSingle(singleId))),
    el("div", { className: "days" }, ...buttons));
}

function openDay(i) {
  const order = days()[i];
  const first = order.findIndex((s) => !seen.has(s.id));
  dayView = { i, order, index: Math.max(first, 0), shuffled: false };
  go("day");
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function renderDay() {
  const { i, order, index, shuffled } = dayView;
  const s = order[index];
  studied();
  listening = s;
  const move = (step) => () => { dayView.index += step; render(); window.scrollTo(0, 0); };
  const prev = navButton("◀ 이전", move(-1));
  const last = index === order.length - 1;
  const next = navButton(last ? "✓ 다 봤어요" : "다음 ▶", () => {
    markSeen(s);
    last ? render() : move(1)();
  });
  prev.disabled = index === 0;
  next.disabled = last && seen.has(s.id);
  const mix = navButton("🔀 이 일차 섞기", () => {
    Object.assign(dayView, { order: shuffle(order), index: 0, shuffled: true });
    render();
  });
  $("list").replaceChildren(
    el("p", { className: "status" },
      `${i + 1}일차${dayDone(order) ? " ✓ 완료" : ""} · ${shuffled ? "섞은 순서" : "순서대로"} ${index + 1}/${order.length}`),
    row(mix, navButton("일차 목록", () => go("days"))),
    bigCard(s),
    ...(dayDone(days()[i]) ? [testButton(i)] : []),
    bottomBar(prev, next));
}

function renderSentences() {
  if (view === "session") return renderSession();
  if (view === "days") return renderDays();
  if (view === "day") return renderDay();
  if (view === "test") return renderTest();
  const pool = inCategory();
  const toDays = navButton("📅 일차", () => go("days"));
  if (view === "list") {
    return $("list").replaceChildren(todayCard(), row(navButton("한 문장 보기", () => openSingle(singleId)), toDays),
      ...(pool.length ? pool.map(listCard) : [emptyText()]));
  }
  let sentence = data.sentences.find((s) => s.id === singleId);
  if (!sentence) {
    const others = pool.filter((s) => s.id !== previousId);
    sentence = random(others.length ? others : pool);
    singleId = sentence?.id ?? null;
  }
  if (!sentence) return $("list").replaceChildren(todayCard(), row(toDays), emptyText());
  studied();
  const next = navButton("🎲 다음 랜덤", () => openSingle());
  next.disabled = !pool.some((s) => s.id !== sentence.id);
  $("list").replaceChildren(todayCard(),
    row(navButton("📋 목록 보기", () => go("list")), toDays),
    bigCard(sentence), bottomBar(next));
}

/* ---------- 듣기 연습 ---------- */

// 문제별 기록: { weak: 더 맞혀야 하는 횟수, level: 복습 단계, due: 다음 복습 날짜 }
const GAPS = [1, 3, 7, 14, 30, 60]; // 단계별로 며칠 뒤에 다시 물을지
const dayString = (later = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + later);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// 예전 기록(틀린 점수, 들은 문장)은 처음 한 번 옮겨 옵니다. 예전 기록은 지우지 않습니다.
function loadReview() {
  const saved = load("jp.review", null);
  if (saved) return saved;
  const scores = load("jp.listen", {});
  const moved = {};
  for (const id of new Set([...load("jp.heard", []), ...Object.keys(scores)])) {
    moved[id] = { weak: scores[id] || 0, level: scores[id] ? 0 : 2, due: dayString() };
  }
  return moved;
}
const review = loadReview();

const isNew = (x) => !review[x.id];
const isWeak = (x) => (review[x.id]?.weak || 0) > 0;
const isDue = (x) => !isNew(x) && review[x.id].due <= dayString();
let practiceAhead = false; // 오늘 할 것을 끝낸 뒤 "더 듣기"를 누른 상태

// 문장, 내 대답, 정중한 표현, 반말을 각각 따로 출제합니다
function quizItems(sentences) {
  return sentences.flatMap((s) => [
    { id: s.id, sentence: s, part: s, by: s.by },
    ...["reply", "polite", "casual"].filter((kind) => s[kind]).map((kind) =>
      ({ id: `${s.id}-${kind}`, sentence: s, part: s[kind], kind, by: kind === "reply" ? "me" : s.by })),
  ]);
}

const random = (list) => list[Math.floor(Math.random() * list.length)];

// avoid: 방금 나온 문장. 짝이 되는 표현이 바로 이어지면 답이 보이므로 함께 피합니다
function pick(pool, avoid) {
  const others = pool.filter((x) => x.sentence.id !== avoid);
  const choices = others.length ? others : pool;
  if (settings.weakOnly) {
    // 오늘 아직 안 맞힌 것부터
    const due = choices.filter(isDue);
    return random(due.length ? due : choices) ?? null;
  }
  const due = choices.filter(isDue);
  const fresh = choices.filter(isNew);
  // 복습할 것이 있으면 10번 중 7번은 복습, 나머지는 새 문장
  if (due.length && (!fresh.length || Math.random() < 0.7)) {
    const weak = due.filter(isWeak);
    return random(weak.length ? weak : due);
  }
  if (fresh.length) return random(fresh);
  return practiceAhead ? random(choices) : null;
}

function mark(x, wrong) {
  const old = review[x.id];
  if (wrong) {
    review[x.id] = { weak: 2, level: 0, due: dayString() };
  } else if (!old) {
    review[x.id] = { weak: 0, level: 3, due: dayString(GAPS[2]) }; // 처음부터 알아들으면 7일 뒤
  } else if (old.due <= dayString()) {
    // 복습 날짜가 된 것만 다음 단계로 올립니다 (같은 날 여러 번 눌러도 한 번만)
    const weak = Math.max(old.weak - 1, 0);
    const level = weak ? 0 : Math.min(old.level + 1, GAPS.length);
    review[x.id] = { weak, level, due: dayString(weak ? 1 : GAPS[level - 1]) };
  }
  save("jp.review", review);
}

// 듣기 연습의 정답 카드: 들려준 문장 하나만 보여줍니다
function answerCard({ id, sentence, part, kind, by }) {
  const note = sentence.note
    ? [el("p", { className: "note" }, `원래 문장 설명: ${sentence.note}`)] : [];
  if (kind) {
    const label = { reply: "내 대답", polite: "정중한 표현", casual: "친구끼리 말투" }[kind];
    return el("article", { className: "card" },
      el("span", { className: "label" }, label),
      byTag(by),
      el("div", { className: "top" }, furigana(part.ja), favButton(sentence.id)),
      el("p", { className: "pron" }, part.pron),
      meaning(part.ko),
      playRow(id),
      ...note);
  }
  const { reply, polite, casual, ...alone } = sentence;
  return card(alone);
}

function statusLine(pool) {
  const count = (test) => pool.filter(test).length;
  return el("p", { className: "status" },
    settings.weakOnly
      ? `다시 연습 ${count(isWeak)}개 (전체 ${pool.length}개)`
      : `연습 문항 ${pool.length}개 · 오늘 복습 ${count(isDue)} · 새 문항 ${count(isNew)} · 다시 연습 ${count(isWeak)}`);
}

function renderListen() {
  const all = quizItems(inCategory()).filter((x) => filter !== "them" || x.by !== "me");
  const pool = settings.weakOnly ? all.filter(isWeak) : all;
  current = pick(pool, lastId);
  if (!current) {
    if (!all.length) return $("list").replaceChildren(emptyText());
    if (settings.weakOnly) {
      return $("list").replaceChildren(statusLine(all), el("p", { className: "empty" }, "다시 연습할 문장이 없어요."));
    }
    const more = el("button", { type: "button", className: "big" }, "그래도 더 듣기");
    more.addEventListener("click", () => { practiceAhead = true; renderListen(); });
    return $("list").replaceChildren(statusLine(all),
      el("p", { className: "empty" }, "오늘 복습을 다 했어요. 내일 다시 오세요."), more);
  }
  const item = current;
  lastId = item.sentence.id;

  const reveal = el("button", { type: "button", className: "big" }, "정답 보기");
  const controls = playRow(item.id);
  const question = el("article", { className: "card quiz" },
    byTag(item.by),
    el("p", { className: "hint" }, item.by === "me" ? "🎧 듣고 따라 말해 보세요" : "🎧 듣고 뜻을 떠올려 보세요"),
    controls);
  const status = statusLine(all);
  const revealBar = bottomBar(reveal);
  $("list").replaceChildren(status, question, revealBar);

  reveal.addEventListener("click", () => {
    stop();
    const answers = judgeRow((wrong) => {
      judge(item, wrong);
      studied();
      stop();
      $("list").replaceChildren(...feedback(nextText([item]), () => { renderListen(); window.scrollTo(0, 0); }));
      window.scrollTo(0, 0);
    });
    // 해석 가리기와 상관없이 정답은 바로 보여줍니다
    const hide = settings.hideMeaning;
    settings.hideMeaning = false;
    const answer = answerCard(item);
    settings.hideMeaning = hide;
    const state = review[item.id];
    const remaining = !state?.weak ? [] : [el("p", { className: "remaining" }, state.due > dayString()
      ? `다시 연습 문장 · 오늘은 맞혔어요. 내일부터 다시 맞히면 줄어요 (남은 ${state.weak}번)`
      : `다시 연습 문장 · ${state.weak}번 더 알아들으면 목록에서 빠져요 (하루 한 번씩)`)];
    $("list").replaceChildren(status, ...remaining, answer, bottomBar(answers));
  });

  const first = controls.querySelector("button");
  play(item.id, "normal", first, true);
}

/* ---------- 단어장 ---------- */

const USAGE = {
  daily: "일상에서 자주 써요",
  subculture: "애니·게임에서 주로 써요",
  both: "일상과 애니·게임 모두에서 써요",
  rare: "자주 쓰는 말은 아니에요",
};
const same = (text) => text.normalize("NFKC").replace(/\s+/g, "");

function wordCard(w) {
  return el("article", { className: "card" },
    furigana(w.word),
    el("p", { className: "reading" }, `읽기: ${w.reading}`),
    el("p", { className: "pron" }, w.pron),
    meaning(w.meaning),
    playRow(w.id),
    el("p", { className: "usage" }, USAGE[w.usage] || w.usage),
    ...(w.origin ? [el("p", { className: "note" }, `어원: ${w.origin}`)] : []),
    ...(w.note ? [el("p", { className: "note" }, w.note)] : []),
    extra("예문", w.example, `${w.id}-ex`));
}

// 복사해서 Claude에게 그대로 붙여 넣는 글
const request = () => ["단어장 정리해줘. 정리한 뒤 main에도 반영해줘.", ...inbox.map((t) => `- ${t}`)].join("\n");

async function copyRequest(box) {
  try {
    await navigator.clipboard.writeText(request());
    box.hidden = true;
    notice("복사했어요. Claude Code에 붙여 넣으세요.");
  } catch {
    box.value = request();
    box.hidden = false;
    box.select();
    notice("자동 복사가 안 돼요. 아래 글을 길게 눌러 복사해 주세요.");
  }
}

function renderWords() {
  const input = el("input", { type: "text", placeholder: "들리는 대로 (한글·히라가나)", autocomplete: "off", ariaLabel: "모르는 단어" });
  const form = el("form", { className: "add" }, input, el("button", { type: "submit" }, "추가"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (inbox.some((t) => same(t) === same(text))) return notice("이미 적어 둔 단어예요.");
    if (words.some((w) => [w.heard, plain(w.word)].some((t) => same(t) === same(text)))) {
      return notice("이미 단어장에 정리된 단어예요.");
    }
    inbox.push(text);
    save("jp.inbox", inbox);
    notice("");
    renderWords();
    $("list").querySelector("input").focus();
  });

  const pending = inbox.map((text, i) => {
    const remove = el("button", { type: "button", ariaLabel: `${text} 삭제` }, "✕");
    remove.addEventListener("click", () => {
      inbox.splice(i, 1);
      save("jp.inbox", inbox);
      renderWords();
    });
    return el("li", {}, el("span", {}, text), remove);
  });
  const box = el("textarea", { hidden: true, readOnly: true, rows: 6 });
  const copy = el("button", { type: "button", className: "big" }, "📋 Claude에게 보낼 내용 복사");
  copy.addEventListener("click", () => copyRequest(box));

  const waiting = el("article", { className: "card" },
    el("p", { className: "hint" }, "모르는 단어를 적어 두세요"), form,
    ...(inbox.length
      ? [el("p", { className: "status" }, `정리 대기 ${inbox.length}개`), el("ul", { className: "inbox" }, ...pending), copy, box]
      : []));
  $("list").replaceChildren(waiting, ...[...words].reverse().map(wordCard));
}

/* ---------- 화면 ---------- */

// 필터(전체·즐겨찾기·듣는 말)와 주제를 따로 고릅니다
function choose(change) {
  change();
  topicsOpen = false;
  save("jp.category", category);
  save("jp.filter", filter);
  notice("");
  if (mode === "list") return openSingle(); // 고른 범위 안에서 새 문장
  singleId = null;
  view = "single";
  render();
  window.scrollTo(0, 0);
}

function pressable(label, pressed, action) {
  const b = el("button", { type: "button" }, label);
  b.setAttribute("aria-pressed", pressed);
  b.addEventListener("click", action);
  return b;
}

function renderTabs() {
  const topics = [{ id: "all", name: "전체" }, ...data.categories];
  if (!topics.some((t) => t.id === category)) category = "all";
  if (!["all", "favorites", "them"].includes(filter)) filter = "all";
  $("filters").replaceChildren(...[["all", "전체"], ["favorites", "★ 즐겨찾기"], ["them", "👂 듣는 말"]].map(([id, label]) =>
    pressable(label, id === filter, () => choose(() => { filter = id; }))));
  $("topic-open").textContent = `주제: ${topics.find((t) => t.id === category).name} ${topicsOpen ? "▴" : "▾"}`;
  $("topic-open").setAttribute("aria-expanded", topicsOpen);
  $("topics").hidden = !topicsOpen || mode === "words";
  $("topics").replaceChildren(...topics.map((t) =>
    pressable(t.name, t.id === category, () => choose(() => { category = t.id; }))));
}

function render() {
  stop();
  onHeard = null;
  listening = null;
  if (!["list", "listen", "words"].includes(mode)) mode = "list";
  for (const b of document.querySelectorAll("[data-mode]")) {
    b.setAttribute("aria-pressed", b.dataset.mode === mode);
  }
  $("filters").hidden = mode === "words";
  $("topic-open").hidden = mode === "words";
  // 학습·테스트 중에는 위쪽 메뉴를 숨깁니다
  document.body.classList.toggle("studying", mode === "list" &&
    Boolean((view === "session" && session.steps[session.index]) || (view === "test" && test.queue[test.index])));
  document.querySelector('[data-setting="hideMeaning"]').hidden = mode === "listen";
  document.querySelector('[data-setting="weakOnly"]').hidden = mode !== "listen";
  practiceAhead = false;
  showStreak();
  renderTabs();
  if (mode === "words") return renderWords();
  if (mode === "listen") return renderListen();
  renderSentences();
}

for (const b of document.querySelectorAll("[data-mode]")) {
  b.addEventListener("click", () => {
    mode = b.dataset.mode;
    save("jp.mode", mode);
    notice("");
    render();
    window.scrollTo(0, 0);
  });
}

function applySettings() {
  document.body.classList.toggle("no-furigana", !settings.furigana);
  document.body.classList.toggle("no-pron", !settings.pron);
  for (const b of document.querySelectorAll("[data-setting]")) {
    b.setAttribute("aria-pressed", settings[b.dataset.setting]);
  }
}

$("topic-open").addEventListener("click", () => { topicsOpen = !topicsOpen; renderTabs(); });
$("toggles-open").addEventListener("click", () => {
  const open = $("toggles").hidden;
  $("toggles").hidden = !open;
  $("toggles-open").textContent = `보기 설정 ${open ? "▴" : "▾"}`;
  $("toggles-open").setAttribute("aria-expanded", open);
});

for (const b of document.querySelectorAll("[data-setting]")) {
  b.addEventListener("click", () => {
    const name = b.dataset.setting;
    settings[name] = !settings[name];
    save("jp.settings", settings);
    applySettings();
    if (name === "hideMeaning" || name === "weakOnly") { notice(""); render(); }
  });
}

/* ---------- 학습 기록 백업 ---------- */

// 백업에 담는 항목과 올바른 모양
const isList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const BACKUP = {
  "jp.favorites": isList,
  "jp.review": (v) => isObject(v) && Object.values(v).every((x) =>
    isObject(x) && Number.isInteger(x.weak) && Number.isInteger(x.level) && typeof x.due === "string"),
  "jp.inbox": isList,
  "jp.settings": isObject,
};
// 나중에 생긴 항목. 예전 백업에는 없을 수 있고, 그때는 지금 기록을 그대로 둡니다
const BACKUP_LATER = {
  "jp.seen": isList,
  "jp.streak": (v) => isObject(v) && typeof v.last === "string" && Number.isInteger(v.count),
  "jp.reviewLog": (v) => isObject(v) && typeof v.date === "string" && isList(v.done) && isList(v.wrong) &&
    (v.fresh === undefined || isList(v.fresh)),
};

function backupText() {
  const saved = { "jp.favorites": [...favorites], "jp.review": review, "jp.inbox": inbox, "jp.settings": settings,
    "jp.seen": [...seen], "jp.streak": streak, "jp.reviewLog": todayLog() };
  return JSON.stringify({ app: "japanese-study", version: 1, date: dayString(), data: saved });
}

function restore(text) {
  let backup;
  try { backup = JSON.parse(text); } catch { return notice("백업 내용을 읽을 수 없어요. 전체를 붙여 넣었는지 확인해 주세요."); }
  const later = Object.entries(BACKUP_LATER).filter(([name]) => backup?.data?.[name] !== undefined);
  const entries = [...Object.entries(BACKUP), ...later];
  if (backup?.app !== "japanese-study" || !entries.every(([name, ok]) => ok(backup.data?.[name]))) {
    return notice("이 앱의 백업이 아니거나 내용이 깨졌어요.");
  }
  if (!confirm(`${backup.date} 백업으로 덮어쓸까요? 지금 이 기기의 기록은 사라져요.`)) return;
  try {
    for (const [name] of entries) localStorage.setItem(name, JSON.stringify(backup.data[name]));
  } catch {
    return notice("이 브라우저에서는 저장할 수 없어요.");
  }
  location.reload();
}

function setupBackup() {
  const box = $("backup-text");
  $("backup-open").addEventListener("click", () => { $("backup").hidden = !$("backup").hidden; });
  $("backup-save").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([backupText()], { type: "application/json" }));
    el("a", { href: url, download: `japanese-study-${dayString()}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    notice("백업 파일을 저장했어요. (다운로드 폴더)");
  });
  $("backup-copy").addEventListener("click", async () => {
    box.value = backupText();
    try {
      await navigator.clipboard.writeText(box.value);
      notice("백업 내용을 복사했어요. 메모장에 붙여 보관하세요.");
    } catch {
      box.select();
      notice("자동 복사가 안 돼요. 아래 글을 길게 눌러 복사해 주세요.");
    }
  });
  $("backup-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (file) restore(await file.text());
    event.target.value = "";
  });
  $("backup-paste").addEventListener("click", () => {
    if (!box.value.trim()) return notice("아래 칸에 백업 내용을 붙여 넣은 뒤 눌러 주세요.");
    restore(box.value.trim());
  });
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

async function init() {
  applySettings();
  try {
    data = await fetchJson("data/sentences.json");
  } catch {
    return notice("문장을 불러오지 못했어요. index.html을 직접 열지 말고 README의 실행 방법을 따라 주세요.");
  }
  audioManifest = await fetchJson("audio/manifest.json").catch(() => ({}));
  words = (await fetchJson("data/words.json").catch(() => ({ words: [] }))).words;
  // 정리가 끝난 단어는 대기 목록에서 뺍니다
  const done = new Set(words.flatMap((w) => [same(w.heard), same(plain(w.word))]));
  const left = inbox.filter((t) => !done.has(same(t)));
  if (left.length !== inbox.length) {
    inbox = left;
    save("jp.inbox", inbox);
  }
  setupBackup();
  enroll([...seen]); // 예전에 본 문장도 복습에서 빠지지 않게
  render();
}
init();
