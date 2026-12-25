#!/usr/bin/env python3
"""data/sentences.json 과 data/words.json 을 검사하고, 없는(또는 문장이 바뀐) 음성만 만듭니다.

  python3 scripts/generate_audio.py          검사 후 음성 생성
  python3 scripts/generate_audio.py --check  검사만 (인터넷 필요 없음)
  python3 scripts/generate_audio.py --check-reading  후리가나와 다르게 읽는 곳 찾기

음성은 VOICEVOX 엔진의 剣崎雌雄 목소리로 만들어 audio/에 저장합니다.
엔진을 켜는 방법은 CLAUDE.md에 있습니다. (ffmpeg 필요)
"""
import asyncio
import difflib
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "sentences.json"
WORDS = ROOT / "data" / "words.json"
AUDIO = ROOT / "audio"
RISE_FILE = ROOT / "data" / "rise.json"  # 문장별로 귀·측정에 맞춰 조정한 질문 올림 (음성 id: 반음)
VOICEVOX_URL = os.environ.get("VOICEVOX_URL", "http://127.0.0.1:50021")
VOICEVOX_SPEAKER = "剣崎雌雄"
VOICEVOX_SPEEDS = {"normal": 1.0, "slow": 0.7}
RUBY = re.compile(r"\{([^{}|]+)\|([^{}|]+)\}")
KANJI = re.compile(r"[\u3400-\u9fff々]")
KATAKANA = re.compile(r"[\u30a1-\u30fa]")
# 예·아니요 질문은 마지막 음절을 높고 길게 해서 끝이 올라가게 합니다.
# (VOICEVOX 기본 질문 올림은 이 목소리에서 거의 들리지 않습니다)
RISE = 2.5         # 마지막 음절을 바로 앞 음절보다 몇 반음 높일지 (크면 감탄처럼 들립니다)
RISE_LENGTH = 0.2  # 마지막 음절의 최소 길이(초)
# 의문사가 있는 질문은 그대로 둡니다. 何か·なんか·いつも는 의문사가 아닙니다
WH = re.compile(r"(?:何|なに|なん)(?!か)|どこ|いつ(?!も)|だれ|誰|どう(?!ぞ)|どれ|どっち|どちら|いくら|いくつ|どんな|どの")
USAGES = ("daily", "subculture", "both", "rare")
SPEAKERS = ("them", "me", "both")  # 듣는 말, 내가 하는 말, 둘 다


def plain(ja):
    """후리가나 표시를 뗀 원문."""
    return RUBY.sub(r"\1", ja)


def key(ja):
    """중복 비교용: 문장부호와 공백 차이는 같은 문장으로 봅니다."""
    text = unicodedata.normalize("NFKC", plain(ja))
    return "".join(c for c in text if unicodedata.category(c)[0] in "LN")


def check_ruby(where, ja, errors):
    rest = RUBY.sub("", ja)
    if KANJI.search(rest) or re.search(r"[{}|]", rest):
        errors.append(f"{where}: 후리가나가 빠졌거나 표시가 잘못됨 -> {ja}")


def missing_fields(item, fields):
    return [f for f in fields if not item.get(f)]


def check(data, words):
    errors, ids, seen, key_words = [], set(), {}, {}
    categories = {c["id"] for c in data["categories"]}
    for s in data["sentences"]:
        sid = s.get("id", "?")
        missing = missing_fields(s, ("id", "category", "by", "ja", "pron", "ko"))
        if missing:
            errors.append(f"{sid}: 빠진 항목 {missing}")
            continue
        if not re.fullmatch(r"[a-z]+-\d{3}", sid):
            errors.append(f"{sid}: id는 '주제id-001' 형식")
        if sid in ids:
            errors.append(f"{sid}: id 중복")
        ids.add(sid)
        if s["by"] not in SPEAKERS:
            errors.append(f"{sid}: by는 {SPEAKERS} 중 하나")
        if s["category"] not in categories:
            errors.append(f"{sid}: 없는 주제 {s['category']}")
        k = key(s["ja"])
        if k in seen:
            errors.append(f"{sid}: {seen[k]} 와 같은 문장")
        seen[k] = sid
        check_ruby(sid, s["ja"], errors)
        if s["category"] == "core" or "key" in s:
            word = s.get("key") or {}
            if missing_fields(word, ("word", "ko")):
                errors.append(f"{sid}: key에는 word와 ko가 필요")
                continue
            check_ruby(f"{sid} key", word["word"], errors)
            if word["word"] in key_words:
                errors.append(f"{sid}: {key_words[word['word']]} 와 핵심 단어가 같음")
            key_words[word["word"]] = sid
    # 내 대답·정중한 표현: 기존 대표 문장과 겹치면 안 됩니다
    for s in data["sentences"]:
        for part, fields in (("reply", ("ja", "pron", "ko")), ("polite", ("ja", "pron", "ko")), ("casual", ("ja", "pron", "ko"))):
            if part not in s:
                continue
            where = f"{s.get('id', '?')} {part}"
            missing = missing_fields(s[part], fields)
            if missing:
                errors.append(f"{where}: 빠진 항목 {missing}")
                continue
            if key(s[part]["ja"]) in seen:
                errors.append(f"{where}: {seen[key(s[part]['ja'])]} 와 같은 문장")
            check_ruby(where, s[part]["ja"], errors)

    seen_words = {}
    for w in words["words"]:
        wid = w.get("id", "?")
        missing = missing_fields(w, ("id", "heard", "word", "reading", "pron", "meaning", "usage", "example"))
        missing += [f"example.{f}" for f in missing_fields(w.get("example") or {}, ("ja", "pron", "ko"))]
        if missing:
            errors.append(f"{wid}: 빠진 항목 {missing}")
            continue
        if not re.fullmatch(r"word-\d{3}", wid):
            errors.append(f"{wid}: id는 'word-001' 형식")
        if wid in ids:
            errors.append(f"{wid}: id 중복")
        ids.add(wid)
        k = key(w["word"])
        if k in seen_words:
            errors.append(f"{wid}: {seen_words[k]} 와 같은 단어")
        seen_words[k] = wid
        if w["usage"] not in USAGES:
            errors.append(f"{wid}: usage는 {USAGES} 중 하나")
        if KATAKANA.search(plain(w["word"])) and not w.get("origin"):
            errors.append(f"{wid}: 가타카나 단어는 origin(어느 말에서 왔는지)이 필요")
        check_ruby(wid, w["word"], errors)
        check_ruby(f"{wid} 예문", w["example"]["ja"], errors)
    return errors


def audio_items(data, words):
    """(음성 id, 원본 항목, 후리가나 원문) 목록. 음성 id가 곧 mp3 파일 이름입니다."""
    for s in data["sentences"]:
        yield s["id"], s, s["ja"]
        for part in ("reply", "polite", "casual"):
            if part in s:
                yield f"{s['id']}-{part}", s[part], s[part]["ja"]
    for w in words["words"]:
        yield w["id"], w, w["word"]
        yield f"{w['id']}-ex", w["example"], w["example"]["ja"]


# 읽을 글: 한자를 잘못 읽는 항목만 tts에 읽을 내용을 적습니다
def speech_text(item, ja):
    return item.get("tts") or plain(ja)


# 끝을 올려 읽을 질문인지. 규칙과 다른 항목은 "rise": true/false 로 적습니다
def is_rising(item, ja):
    if "？" not in speech_text(item, ja):
        return False
    return item.get("rise", not WH.search(plain(ja)))


# 질문이면 올릴 반음 수, 아니면 0. data/rise.json 에 없으면 RISE
def rise_amount(aid, item, ja, tuned):
    return tuned.get(aid, RISE) if is_rising(item, ja) else 0


def digest(text, speed, rise=0):
    tag = f"|rise{rise}st" if rise else ""
    return hashlib.sha1(f"{VOICEVOX_SPEAKER}|{speed}|{text}{tag}".encode()).hexdigest()[:10]


def filename(sid, speed):
    return f"{sid}.mp3" if speed == "normal" else f"{sid}-{speed}.mp3"


def voicevox(path, params=None, body=None, post=False):
    # 내 컴퓨터 안의 엔진이므로 프록시를 거치지 않습니다
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    url = VOICEVOX_URL + path + ("?" + urllib.parse.urlencode(params) if params else "")
    request = urllib.request.Request(url, data=body, method="POST" if post else "GET",
                                     headers={"Content-Type": "application/json"})
    with opener.open(request, timeout=120) as response:
        return response.read()


_speaker = None


def speaker_id():
    global _speaker
    if _speaker is None:
        speakers = json.loads(voicevox("/speakers"))
        styles = next(s for s in speakers if s["name"] == VOICEVOX_SPEAKER)["styles"]
        _speaker = styles[0]["id"]
    return _speaker


def raise_questions(query, semitones):
    before = 0  # 바로 앞의 소리 있는 음절 높이 (pitch는 Hz의 자연로그)
    for phrase in query["accent_phrases"]:
        *head, last = phrase["moras"]
        before = next((m["pitch"] for m in reversed(head) if m["pitch"] > 0), before)
        # 소리가 없는 음절(pitch 0)은 엔진의 기본 질문 올림에 맡깁니다
        if phrase["is_interrogative"] and last["pitch"] > 0 and before:
            last["pitch"] = before + semitones * math.log(2) / 12
            last["vowel_length"] = max(last["vowel_length"], RISE_LENGTH)
            phrase["is_interrogative"] = False
        if last["pitch"] > 0:
            before = last["pitch"]


async def voicevox_synthesize(text, speed, path, rise):
    query = json.loads(voicevox("/audio_query", {"speaker": speaker_id(), "text": text}, post=True))
    query["speedScale"] = speed
    if rise:
        raise_questions(query, rise)
    wav = voicevox("/synthesis", {"speaker": speaker_id()}, json.dumps(query).encode(), post=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "pipe:0", "-ac", "1", "-b:a", "48k",
                    "-f", "mp3", str(path)], input=wav, check=True)


async def make(text, speed, path, rise):
    tmp = path.with_suffix(".part")
    for attempt in range(3):
        try:
            await voicevox_synthesize(text, speed, tmp, rise)
            if tmp.stat().st_size == 0:
                raise RuntimeError("빈 파일")
            tmp.replace(path)
            return
        except Exception:
            tmp.unlink(missing_ok=True)
            if attempt == 2:
                raise
            await asyncio.sleep(2 ** attempt)


async def generate(items):
    AUDIO.mkdir(exist_ok=True)
    manifest = AUDIO / "manifest.json"
    old = json.loads(manifest.read_text("utf-8")) if manifest.exists() else {}
    new, made, failed = {}, 0, None
    for aid, text, rise in items:
        for speed, value in VOICEVOX_SPEEDS.items():
            path = AUDIO / filename(aid, speed)
            h = digest(text, value, rise)
            if old.get(aid, {}).get(speed) == h and path.exists():
                new.setdefault(aid, {})[speed] = h
                continue
            if failed:
                continue
            try:
                await make(text, value, path, rise)
            except Exception as e:
                failed = f"{aid} ({speed}): {type(e).__name__}: {e}"
                continue
            new.setdefault(aid, {})[speed] = h
            made += 1
            print("생성", path.name)
    manifest.write_text(json.dumps(new, indent=1, sort_keys=True) + "\n", "utf-8")
    if failed:
        print(f"\n음성 생성 실패: {failed}", file=sys.stderr)
        return False
    # 문장·단어가 삭제된 경우 남은 mp3 정리
    keep = {filename(aid, speed) for aid, v in new.items() for speed in v}
    for f in AUDIO.glob("*.mp3"):
        if f.name not in keep:
            f.unlink()
            print("삭제", f.name)
    print(f"완료: 새로 만든 음성 {made}개, 전체 {len(keep)}개")
    return True


def normalize_reading(kana):
    """발음이 같은 표기를 하나로 맞춥니다."""
    text = "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in unicodedata.normalize("NFKC", kana))
    text = "".join(c for c in text if unicodedata.category(c)[0] in "LN")
    text = text.translate(str.maketrans("ヲヅヂ", "オズジ"))
    vowels = {v: k for k, row in {
        "ア": "アァカガサザタダナハバパマヤャラワ", "イ": "イィキギシジチニヒビピミリ",
        "ウ": "ウゥクグスズツヌフブプムユュルヴ", "エ": "エェケゲセゼテデネヘベペメレ",
        "オ": "オォコゴソゾトドノホボポモヨョロ"}.items() for v in row}
    out = []
    for c in text:
        last = vowels.get(out[-1]) if out else None
        if c == "ー" or (c == "ウ" and last == "オ") or (c == "イ" and last == "エ"):
            c = last or c
        out.append(c)
    return "".join(out)


def check_reading(items):
    """후리가나로 적은 읽기와 음성이 읽는 소리를 비교합니다. 확인용이라 오탐이 있을 수 있습니다."""
    found = 0
    for aid, item, ja in items:
        expected = normalize_reading(RUBY.sub(r"\2", ja))
        query = json.loads(voicevox("/audio_query", {"speaker": speaker_id(), "text": speech_text(item, ja)}, post=True))
        spoken = normalize_reading("".join(m["text"] for p in query["accent_phrases"] for m in p["moras"]))
        matcher = difflib.SequenceMatcher(None, expected, spoken, autojunk=False)
        diffs = [(expected[i1:i2], spoken[j1:j2]) for tag, i1, i2, j1, j2 in matcher.get_opcodes() if tag != "equal"]
        # 조사 は→ワ, へ→エ 는 정상입니다
        diffs = [d for d in diffs if d not in (("ハ", "ワ"), ("ヘ", "エ"))]
        if diffs:
            found += 1
            print(f"{aid}: {plain(ja)}  다른 곳 {diffs}")
    print(f"읽기 확인: {found}곳이 다름")


def main():
    data = json.loads(DATA.read_text("utf-8"))
    words = json.loads(WORDS.read_text("utf-8"))
    errors = check(data, words)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"검사 통과: 문장 {len(data['sentences'])}개, 단어 {len(words['words'])}개")
    if "--check" in sys.argv:
        return 0
    items = list(audio_items(data, words))
    if "--check-reading" in sys.argv:
        check_reading(items)
        return 0
    tuned = json.loads(RISE_FILE.read_text("utf-8")) if RISE_FILE.exists() else {}
    if not asyncio.run(generate([(aid, speech_text(i, ja), rise_amount(aid, i, ja, tuned)) for aid, i, ja in items])):
        print("VOICEVOX 엔진이 켜져 있는지 확인하세요. (CLAUDE.md 참고)", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
