#!/usr/bin/env python3
"""data/sentences.json 을 검사하고, 없는(또는 문장이 바뀐) 음성만 만듭니다.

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
AUDIO = ROOT / "audio"
MANIFEST = AUDIO / "manifest.json"
VOICE = "ja-JP-NanamiNeural"
SPEEDS = {"normal": "+0%", "slow": "-30%"}
RUBY = re.compile(r"\{([^{}|]+)\|([^{}|]+)\}")
KANJI = re.compile(r"[\u3400-\u9fff々]")


def plain(ja):
    """후리가나 표시를 뗀 원문."""
    return RUBY.sub(r"\1", ja)


def key(ja):
    """중복 비교용: 문장부호와 공백 차이는 같은 문장으로 봅니다."""
    text = unicodedata.normalize("NFKC", plain(ja))
    return "".join(c for c in text if unicodedata.category(c)[0] in "LN")


def check(data):
    errors, ids, seen = [], set(), {}
    categories = {c["id"] for c in data["categories"]}
    for s in data["sentences"]:
        sid = s.get("id", "?")
        missing = [f for f in ("id", "category", "ja", "pron", "ko") if not s.get(f)]
        if missing:
            errors.append(f"{sid}: 빠진 항목 {missing}")
            continue
        if not re.fullmatch(r"[a-z0-9-]+", sid):
            errors.append(f"{sid}: id는 영어 소문자·숫자·- 만 가능")
        if sid in ids:
            errors.append(f"{sid}: id 중복")
        ids.add(sid)
        if s["category"] not in categories:
            errors.append(f"{sid}: 없는 주제 {s['category']}")
        k = key(s["ja"])
        if k in seen:
            errors.append(f"{sid}: {seen[k]} 와 같은 문장")
        seen[k] = sid
        rest = RUBY.sub("", s["ja"])
        if KANJI.search(rest) or re.search(r"[{}|]", rest):
            errors.append(f"{sid}: 후리가나가 빠졌거나 표시가 잘못됨 -> {s['ja']}")
    return errors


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


async def generate(data):
    AUDIO.mkdir(exist_ok=True)
    old = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    new, made, failed = {}, 0, None
    for s in data["sentences"]:
        text = s.get("tts") or plain(s["ja"])
        for speed, rate in SPEEDS.items():
            path = AUDIO / filename(s["id"], speed)
            h = digest(text, rate)
            if old.get(s["id"], {}).get(speed) == h and path.exists():
                new.setdefault(s["id"], {})[speed] = h
                continue
            if failed:
                continue
            try:
                await synthesize(text, rate, path)
            except Exception as e:
                failed = f"{s['id']} ({speed}): {type(e).__name__}: {e}"
                continue
            new.setdefault(s["id"], {})[speed] = h
            made += 1
            print("생성", path.name)
    MANIFEST.write_text(json.dumps(new, indent=1, sort_keys=True) + "\n", "utf-8")
    if failed:
        print(f"\n음성 생성 실패: {failed}", file=sys.stderr)
        print("speech.platform.bing.com 접속이 가능한지 확인하세요. (README 참고)", file=sys.stderr)
        return 1
    # 문장이 삭제된 경우 남은 mp3 정리
    keep = {filename(sid, speed) for sid, v in new.items() for speed in v}
    for f in AUDIO.glob("*.mp3"):
        if f.name not in keep:
            f.unlink()
            print("삭제", f.name)
    print(f"완료: 새로 만든 음성 {made}개, 전체 {len(keep)}개")
    return 0


def main():
    data = json.loads(DATA.read_text("utf-8"))
    errors = check(data)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"문장 검사 통과: {len(data['sentences'])}개")
    if "--check" in sys.argv:
        return 0
    return asyncio.run(generate(data))


if __name__ == "__main__":
    sys.exit(main())
