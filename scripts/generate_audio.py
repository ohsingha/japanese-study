#!/usr/bin/env python3
"""data/sentences.json 과 data/words.json 을 검사하고, 없는(또는 문장이 바뀐) 음성만 만듭니다.

  python3 scripts/generate_audio.py          검사 후 음성 생성
  python3 scripts/generate_audio.py --check  검사만 (인터넷 필요 없음)
"""
import asyncio
import hashlib
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "sentences.json"
WORDS = ROOT / "data" / "words.json"
AUDIO = ROOT / "audio"
MANIFEST = AUDIO / "manifest.json"
VOICE = "ja-JP-NanamiNeural"
SPEEDS = {"normal": "+0%", "slow": "-30%"}
RUBY = re.compile(r"\{([^{}|]+)\|([^{}|]+)\}")
KANJI = re.compile(r"[\u3400-\u9fff々]")
KATAKANA = re.compile(r"[\u30a1-\u30fa]")
USAGES = ("daily", "subculture", "both", "rare")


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
        missing = missing_fields(s, ("id", "category", "ja", "pron", "ko"))
        if missing:
            errors.append(f"{sid}: 빠진 항목 {missing}")
            continue
        if not re.fullmatch(r"[a-z]+-\d{3}", sid):
            errors.append(f"{sid}: id는 '주제id-001' 형식")
        if sid in ids:
            errors.append(f"{sid}: id 중복")
        ids.add(sid)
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
    """(음성 id, 읽을 글) 목록. 음성 id가 곧 mp3 파일 이름입니다."""
    for s in data["sentences"]:
        yield s["id"], s.get("tts") or plain(s["ja"])
        for part in ("reply", "polite", "casual"):
            if part in s:
                yield f"{s['id']}-{part}", s[part].get("tts") or plain(s[part]["ja"])
    for w in words["words"]:
        yield w["id"], w.get("tts") or plain(w["word"])
        yield f"{w['id']}-ex", w["example"].get("tts") or plain(w["example"]["ja"])


def digest(text, rate):
    return hashlib.sha1(f"{VOICE}|{rate}|{text}".encode()).hexdigest()[:10]


def filename(sid, speed):
    return f"{sid}.mp3" if speed == "normal" else f"{sid}-{speed}.mp3"


async def synthesize(text, rate, path):
    import edge_tts

    tmp = path.with_suffix(".part")
    for attempt in range(3):
        try:
            tts = edge_tts.Communicate(text, VOICE, rate=rate, proxy=os.environ.get("HTTPS_PROXY"))
            await tts.save(str(tmp))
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
    old = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    new, made, failed = {}, 0, None
    for aid, text in items:
        for speed, rate in SPEEDS.items():
            path = AUDIO / filename(aid, speed)
            h = digest(text, rate)
            if old.get(aid, {}).get(speed) == h and path.exists():
                new.setdefault(aid, {})[speed] = h
                continue
            if failed:
                continue
            try:
                await synthesize(text, rate, path)
            except Exception as e:
                failed = f"{aid} ({speed}): {type(e).__name__}: {e}"
                continue
            new.setdefault(aid, {})[speed] = h
            made += 1
            print("생성", path.name)
    MANIFEST.write_text(json.dumps(new, indent=1, sort_keys=True) + "\n", "utf-8")
    if failed:
        print(f"\n음성 생성 실패: {failed}", file=sys.stderr)
        print("speech.platform.bing.com 접속이 가능한지 확인하세요. (README 참고)", file=sys.stderr)
        return 1
    # 문장·단어가 삭제된 경우 남은 mp3 정리
    keep = {filename(sid, speed) for sid, v in new.items() for speed in v}
    for f in AUDIO.glob("*.mp3"):
        if f.name not in keep:
            f.unlink()
            print("삭제", f.name)
    print(f"완료: 새로 만든 음성 {made}개, 전체 {len(keep)}개")
    return 0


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
    return asyncio.run(generate(list(audio_items(data, words))))


if __name__ == "__main__":
    sys.exit(main())
