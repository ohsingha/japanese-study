# 일본어 회화 공부 앱

혼자 쓰는 정적 웹앱(GitHub Pages). 사용자는 코딩을 잘 모르므로 한국어로 쉽게 설명한다.
유료 API·결제가 필요한 것은 쓰지 않는다.

## 최종 목표

**일상생활에서 쓰이는 일본어 문장을 듣고 다 알아듣기.**
애니·유튜브·게임으로 이미 듣고 있지만 아직 모르는 단어가 있다.

문장과 기능을 추가할 때의 기준:
1. 사용자가 말할 문장보다 **상대에게서 듣게 될 말**을 우선한다.
2. 정중한 말과 실제 말투(반말, 줄임말)를 함께 다룬다.
3. 일상에서 자주 쓰는 표현부터 넣는다.

음성이 자연스러운지는 Claude가 들을 수 없으므로 사용자가 직접 들어 확인한다.

## "○○ 문장 N개 추가해줘" 요청 처리

1. `data/sentences.json`의 기존 문장을 읽고, 뜻이나 표현이 겹치지 않는 문장을 고른다.
   수준: 히라가나 + N5 한자, 일상에서 자주 쓰는 회화.
2. `sentences` 배열 끝에 한 줄에 하나씩 추가한다.
   - `id`: `주제id-세 자리 번호` (그 주제의 마지막 번호 다음. 기존 id는 바꾸지 않는다: 즐겨찾기가 id로 저장된다)
   - `ja`: 모든 한자에 `{漢字|かんじ}` 형식으로 후리가나
   - `pron`: 한글 발음. 조사 は→와, へ→에. 장음은 `-`. か행은 카키쿠케코, た·て·と는 타·테·토
   - `ko`: 자연스러운 한국어 해석
   - `tts` (선택): 음성이 한자를 잘못 읽을 때만, 읽을 내용을 가나로 적는다
3. `python3 scripts/generate_audio.py` 실행 (필요하면 먼저 `pip install -r requirements.txt`).
   없는 음성만 만든다. 검사 오류(중복, 후리가나 누락)는 고치고 다시 실행한다.
4. `data/`와 `audio/`를 함께 커밋하고 푸시한다.
   휴대폰 앱은 `main`을 보여준다. 사용자가 반영을 말하지 않았으면 합칠지 묻는다.

주제별 추가 항목:
- `core`: 자주 쓰는 단어 하나가 든 짧은 문장(주로 반말). `key`에 `{"word","ko"}`(기본형), `polite`에 정중한 표현. 핵심 단어는 서로 겹치지 않게
- `staff`: `ja`는 점원이 하는 말, `reply`에 내 대답, `note`에 어려운 높임말 설명
- `guide`: 안내방송은 `note`, 길 안내 대답은 `casual`에 반말 `{"ja","pron","ko"}`
- `convenience`: `ja`는 점원이 하는 말, `reply`에 내 대답 `{"ja","pron","ko"}`
- `casual`: `ja`는 반말·줄임말, `polite`에 정중한 표현 `{"ja","pron","ko"}`, `note`에 짧은 설명

## 목소리 두 가지

- Nanami: edge-tts → `audio/`
- 켄자키: VOICEVOX `剣崎雌雄` ノーマル → `audio/kenzaki/` (화면에 `VOICEVOX:剣崎雌雄` 크레딧 필수)

`scripts/generate_audio.py`는 둘 다 만든다. 먼저 VOICEVOX 엔진을 켠다 (`ffmpeg` 필요):

```bash
docker info >/dev/null 2>&1 || (dockerd >/tmp/dockerd.log 2>&1 &); sleep 8
docker run -d --rm --name vv -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest
curl --noproxy '*' --retry 60 --retry-delay 2 --retry-all-errors http://127.0.0.1:50021/version
```

문장을 추가하면 `python3 scripts/generate_audio.py --check-reading`으로 켄자키의 한자 읽기를
후리가나와 대조하고, 틀린 것은 그 항목에 `vv`(읽을 내용)를 적는다. `どういう`(ドウユウ)처럼
정상 발음이 걸리는 경우는 그대로 둔다. 다 만든 뒤 `docker stop vv`.
엔진을 켤 수 없으면 Nanami만 만들고 사용자에게 알린다.

## "단어장 정리해줘" 요청 처리

사용자가 붙여 넣는 `- 단어` 줄은 들리는 대로 적은 것이다(한글 또는 히라가나). 틀렸을 수 있다.

1. 확실한 단어만 `data/words.json`의 `words` 끝에 한 줄씩 추가한다.
   **확실하지 않으면 지어내지 말고** 후보(표기·읽기·뜻)를 보여주고 묻는다. 필요하면 검색한다.
2. 항목:
   - `id`: `word-001`부터 다음 번호
   - `heard`: 사용자가 적은 그대로 (앱이 대기 목록에서 빼는 데 쓴다)
   - `word`: 정확한 표기, 한자는 `{漢字|かんじ}`
   - `reading`: 히라가나 읽기 / `pron`: 한글 발음 / `meaning`: 한국어 뜻
   - `origin`: 가타카나 외래어는 필수. 어느 언어의 어떤 말에서 왔는지
   - `usage`: `daily`(일상) | `subculture`(애니·게임) | `both` | `rare`(잘 안 쓰는 말)
   - `note` (선택): 주의점, 출처
   - `example`: 예문 1개 `{"ja","pron","ko"}`
3. 음성 생성, 커밋, 푸시는 문장과 같다. 후보를 물어본 단어는 답을 받은 뒤 추가하고,
   `heard`는 처음 적은 그대로 둔다.

음성 생성에는 `speech.platform.bing.com` 접속이 필요하다. 접속이 안 되면 다른 음성
엔진으로 바꾸지 말고, 무료 대안을 설명한 뒤 사용자에게 먼저 묻는다.

## 주제 id

core(핵심 단어), staff(점원 말), guide(안내방송·길 안내), greeting(인사), restaurant(식당·카페), shopping(쇼핑), transport(길·교통), daily(일상 대화), request(부탁·되묻기)
