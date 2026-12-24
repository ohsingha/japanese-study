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

const settings = { furigana: true, pron: true, hideMeaning: false, voice: "nanami", ...load("jp.settings", {}) };
const VOICES = { nanami: { name: "Nanami", folder: "audio" }, kenzaki: { name: "켄자키", folder: "audio/kenzaki" } };
if (!VOICES[settings.voice]) settings.voice = "nanami";
const favorites = new Set(load("jp.favorites", []));
let category = load("jp.category", "all");
let data = { categories: [], sentences: [] };
let words = [];
let mode = load("jp.mode", "list");                 // list | listen | words
const listenScores = load("jp.listen", {});         // 문장 id → 틀린 정도 (0~4)
let inbox = load("jp.inbox", []);                   // 아직 정리하지 않은 단어
const heard = new Set(load("jp.heard", []));          // 듣기 연습에서 답한 문장 id
let current = null;                                 // 듣기 연습 중인 문장
let lastId = null;
const manifests = {};                               // 목소리 → 음성 목록
const player = new Audio();
let playingButton = null;

function notice(message) {
  $("notice").textContent = message || "";
  $("notice").hidden = !message;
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
  let voice = settings.voice;
  if (!manifests[voice]?.[id]?.[speed]) voice = "nanami"; // 고른 목소리가 없으면 Nanami로
  const version = manifests[voice]?.[id]?.[speed];
  if (!version) return notice("음성 파일이 아직 없어요.");
  if (voice !== settings.voice) notice(`${VOICES[settings.voice].name} 음성이 아직 없어 Nanami로 들려드려요.`);
  const file = speed === "normal" ? id : `${id}-${speed}`;
  player.src = `${VOICES[voice].folder}/${file}.mp3?v=${version}`;
  playingButton = button;
  button.classList.add("playing");
  try {
    await player.play();
  } catch (e) {
    if (e.name === "AbortError") return; // 다른 버튼을 눌러 바뀐 경우
    stop();
    if (auto && e.name === "NotAllowedError") return; // 누르기 전 자동 재생은 브라우저가 막습니다
    notice("음성을 재생하지 못했어요. 인터넷 연결을 확인해 주세요.");
  }
}
player.addEventListener("ended", stop);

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

// 내 대답, 정중한 표현, 예문처럼 카드 안에 덧붙는 문장
function extra(label, part, audioId) {
  return el("section", { className: "extra" },
    el("span", { className: "label" }, label),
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
    if (mode === "list" && category === "favorites") render();
  });
  return fav;
}

function card(s) {
  return el("article", { className: "card" },
    el("div", { className: "top" }, furigana(s.ja), favButton(s.id)),
    el("p", { className: "pron" }, s.pron),
    meaning(s.ko),
    playRow(s.id),
    ...(s.key ? [keyWord(s.key)] : []),
    ...(s.reply ? [extra("내 대답", s.reply, `${s.id}-reply`)] : []),
    ...(s.polite ? [extra("정중하게", s.polite, `${s.id}-polite`)] : []),
    ...(s.casual ? [extra("친구끼리라면", s.casual, `${s.id}-casual`)] : []),
    ...(s.note ? [el("p", { className: "note" }, s.note)] : []));
}

function inCategory() {
  return data.sentences.filter((s) =>
    category === "all" ? true : category === "favorites" ? favorites.has(s.id) : s.category === category);
}

function emptyText() {
  return el("p", { className: "empty" },
    category === "favorites" ? "☆을 눌러 즐겨찾기에 담아 보세요." : "문장이 없어요.");
}

/* ---------- 듣기 연습 ---------- */

// 몰랐던 문장(최대 13배)과 아직 안 들은 문장(4배)이 더 자주 뽑힙니다
const weight = (s) => listenScores[s.id] ? 1 + 3 * listenScores[s.id] : heard.has(s.id) ? 1 : 4;

// 정중한 표현·반말은 각각 따로 나오는 문제입니다. ("내 대답"은 듣게 될 말이 아니라서 뺍니다)
function quizItems(sentences) {
  return sentences.flatMap((s) => [
    { id: s.id, sentence: s, part: s },
    ...["polite", "casual"].filter((kind) => s[kind]).map((kind) => ({ id: `${s.id}-${kind}`, sentence: s, part: s[kind] })),
  ]);
}

// avoid: 방금 나온 문장. 짝이 되는 표현이 바로 이어지면 답이 보이므로 함께 피합니다
function pick(pool, avoid) {
  const others = pool.filter((x) => x.sentence.id !== avoid);
  const choices = others.length ? others : pool;
  let r = Math.random() * choices.reduce((sum, s) => sum + weight(s), 0);
  return choices.find((s) => (r -= weight(s)) < 0) ?? choices.at(-1) ?? null;
}

function mark(s, wrong) {
  const score = listenScores[s.id] || 0;
  const next = wrong ? Math.min(score + 2, 4) : Math.max(score - 1, 0);
  if (next) listenScores[s.id] = next;
  else delete listenScores[s.id];
  save("jp.listen", listenScores);
  heard.add(s.id);
  save("jp.heard", [...heard]);
}

// 듣기 연습의 정답 카드: 들려준 문장 하나만 보여줍니다
function answerCard({ id, sentence, part }) {
  if (part !== sentence) {
    return el("article", { className: "card" },
      el("span", { className: "label" }, part === sentence.polite ? "정중한 표현" : "친구끼리 말투"),
      el("div", { className: "top" }, furigana(part.ja), favButton(sentence.id)),
      el("p", { className: "pron" }, part.pron),
      meaning(part.ko),
      playRow(id));
  }
  const { reply, polite, casual, ...alone } = sentence;
  return card(alone);
}

function renderListen() {
  const pool = quizItems(inCategory());
  current = pick(pool, lastId);
  if (!current) return $("list").replaceChildren(emptyText());
  const item = current;
  lastId = item.sentence.id;

  const reveal = el("button", { type: "button", className: "big" }, "정답 보기");
  const controls = playRow(item.id);
  const question = el("article", { className: "card quiz" },
    el("p", { className: "hint" }, "🎧 듣고 뜻을 떠올려 보세요"), controls, reveal);
  const weak = pool.filter((x) => listenScores[x.id]).length;
  const status = el("p", { className: "status" }, `문장 ${pool.length}개 · 안 들은 ${pool.filter((x) => !heard.has(x.id)).length}개 · 다시 연습 ${weak}개`);
  $("list").replaceChildren(status, question);

  reveal.addEventListener("click", () => {
    stop();
    const answers = [["⭕ 알아들었어", false], ["❌ 몰랐어", true]].map(([label, wrong]) => {
      const b = el("button", { type: "button" }, label);
      b.addEventListener("click", () => {
        mark(item, wrong);
        notice("");
        renderListen();
        window.scrollTo(0, 0);
      });
      return b;
    });
    // 해석 가리기와 상관없이 정답은 바로 보여줍니다
    const hide = settings.hideMeaning;
    settings.hideMeaning = false;
    const answer = answerCard(item);
    settings.hideMeaning = hide;
    const left = listenScores[item.id] || 0; // 점수 = 앞으로 더 알아들어야 하는 횟수
    const remaining = left ? [el("p", { className: "remaining" }, `다시 연습 문장 · ${left}번 더 알아들으면 목록에서 빠져요`)] : [];
    $("list").replaceChildren(status, ...remaining, el("div", { className: "judge" }, ...answers), answer);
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

function renderTabs() {
  const tabs = [{ id: "all", name: "전체" }, { id: "favorites", name: "★ 즐겨찾기" }, ...data.categories];
  if (!tabs.some((t) => t.id === category)) category = "all";
  const left = $("tabs").scrollLeft;
  $("tabs").replaceChildren(...tabs.map((t) => {
    const b = el("button", { type: "button" }, t.name);
    b.setAttribute("aria-pressed", t.id === category);
    b.addEventListener("click", () => {
      category = t.id;
      save("jp.category", category);
      notice("");
      render();
      window.scrollTo(0, 0);
    });
    return b;
  }));
  $("tabs").scrollLeft = left;
}

function render() {
  stop();
  if (!["list", "listen", "words"].includes(mode)) mode = "list";
  for (const b of document.querySelectorAll("[data-mode]")) {
    b.setAttribute("aria-pressed", b.dataset.mode === mode);
  }
  $("tabs").hidden = mode === "words";
  document.querySelector('[data-setting="hideMeaning"]').hidden = mode === "listen";
  renderTabs();
  if (mode === "words") return renderWords();
  if (mode === "listen") return renderListen();
  const shown = inCategory();
  $("list").replaceChildren(...(shown.length ? shown.map(card) : [emptyText()]));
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
  $("voice").textContent = `🔊 ${VOICES[settings.voice].name}`;
}

for (const b of document.querySelectorAll("[data-setting]")) {
  b.addEventListener("click", () => {
    const name = b.dataset.setting;
    settings[name] = !settings[name];
    save("jp.settings", settings);
    applySettings();
    if (name === "hideMeaning") render(); // 듣기 연습에서는 이 버튼이 숨겨집니다
  });
}

$("voice").addEventListener("click", () => {
  settings.voice = settings.voice === "nanami" ? "kenzaki" : "nanami";
  save("jp.settings", settings);
  stop();
  notice("");
  applySettings();
});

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
  for (const [voice, { folder }] of Object.entries(VOICES)) {
    manifests[voice] = await fetchJson(`${folder}/manifest.json`).catch(() => ({}));
  }
  words = (await fetchJson("data/words.json").catch(() => ({ words: [] }))).words;
  // 정리가 끝난 단어는 대기 목록에서 뺍니다
  const done = new Set(words.flatMap((w) => [same(w.heard), same(plain(w.word))]));
  const left = inbox.filter((t) => !done.has(same(t)));
  if (left.length !== inbox.length) {
    inbox = left;
    save("jp.inbox", inbox);
  }
  render();
}
init();
