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

const settings = { furigana: true, pron: true, hideMeaning: false, ...load("jp.settings", {}) };
const favorites = new Set(load("jp.favorites", []));
let category = load("jp.category", "all");
let data = { categories: [], sentences: [] };
let audioManifest = {};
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

function stop() {
  player.pause();
  playingButton?.classList.remove("playing");
  playingButton = null;
}

async function play(id, speed, button) {
  stop();
  notice("");
  const version = audioManifest[id]?.[speed];
  if (!version) return notice("이 문장의 음성 파일이 아직 없어요.");
  const file = speed === "normal" ? id : `${id}-${speed}`;
  player.src = `audio/${file}.mp3?v=${version}`;
  playingButton = button;
  button.classList.add("playing");
  try {
    await player.play();
  } catch (e) {
    if (e.name === "AbortError") return; // 다른 버튼을 눌러 바뀐 경우
    stop();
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

function card(s) {
  const fav = el("button", { type: "button", className: "fav" });
  const showFav = () => {
    const on = favorites.has(s.id);
    fav.textContent = on ? "★" : "☆";
    fav.setAttribute("aria-pressed", on);
    fav.setAttribute("aria-label", on ? "즐겨찾기 해제" : "즐겨찾기 추가");
  };
  showFav();
  fav.addEventListener("click", () => {
    favorites.has(s.id) ? favorites.delete(s.id) : favorites.add(s.id);
    save("jp.favorites", [...favorites]);
    showFav();
    if (category === "favorites") render();
  });

  const playButtons = [["normal", "▶ 보통"], ["slow", "🐢 천천히"]].map(([speed, label]) => {
    const b = el("button", { type: "button" }, label);
    b.addEventListener("click", () => play(s.id, speed, b));
    return b;
  });

  return el("article", { className: "card" },
    el("div", { className: "top" }, furigana(s.ja), fav),
    el("p", { className: "pron" }, s.pron),
    meaning(s.ko),
    el("div", { className: "play" }, ...playButtons));
}

function render() {
  stop();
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

  const shown = data.sentences.filter((s) =>
    category === "all" ? true : category === "favorites" ? favorites.has(s.id) : s.category === category);
  const empty = category === "favorites" ? "☆을 눌러 즐겨찾기에 담아 보세요." : "문장이 없어요.";
  $("list").replaceChildren(...(shown.length ? shown.map(card) : [el("p", { className: "empty" }, empty)]));
}

function applySettings() {
  document.body.classList.toggle("no-furigana", !settings.furigana);
  document.body.classList.toggle("no-pron", !settings.pron);
  for (const b of document.querySelectorAll("[data-setting]")) {
    b.setAttribute("aria-pressed", settings[b.dataset.setting]);
  }
}

for (const b of document.querySelectorAll("[data-setting]")) {
  b.addEventListener("click", () => {
    const name = b.dataset.setting;
    settings[name] = !settings[name];
    save("jp.settings", settings);
    applySettings();
    if (name === "hideMeaning") render();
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
  render();
}
init();
