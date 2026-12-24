# 일본어 회화 공부 앱

후리가나·한글 발음·해석과 음성(Nanami)으로 일본어 회화를 연습하는 웹앱입니다.
주소: https://ohsingha.github.io/japanese-study/

## 휴대폰에서 열기 (GitHub Pages, 처음 한 번만 설정)

`main` 브랜치에 코드가 올라가 있어야 합니다.

1. 브라우저에서 https://github.com/ohsingha/japanese-study 를 열고 로그인합니다.
2. 위쪽 메뉴에서 **Settings**를 누릅니다.
3. 왼쪽 메뉴에서 **Pages**를 누릅니다.
4. **Build and deployment**의 **Source**를 `Deploy from a branch`로 고릅니다.
5. **Branch**를 `main`, 폴더를 `/ (root)`로 고르고 **Save**를 누릅니다.
6. 1~2분 뒤 https://ohsingha.github.io/japanese-study/ 를 휴대폰에서 엽니다.

홈 화면에 앱처럼 추가하려면:
- 아이폰(Safari): 공유 버튼 → "홈 화면에 추가"
- 안드로이드(Chrome): ⋮ 메뉴 → "홈 화면에 추가"

## 쓰는 법

맨 위에서 화면을 고릅니다.

### 문장
- **▶ 보통 / 🐢 천천히**: 음성 재생
- **후리가나 / 한글 발음**: 켜고 끄기 (색이 칠해져 있으면 켜진 상태)
- **해석 가리기**: 켠 뒤 뜻을 떠올려 보고, 가려진 부분을 눌러 확인
- **☆**: 즐겨찾기
- **점원 말** 주제는 점원 말 아래에 "내 대답"이, **안내방송·길 안내**의 길 안내는 "친구끼리라면"이 함께 나옵니다.
- **편의점** 주제는 점원 말 아래에 "내 대답", **반말·줄임말** 주제는 아래에 "정중하게"가 함께 나옵니다.

### 듣기 연습
1. 음성이 먼저 나옵니다. (앱을 막 열었을 때는 **▶ 보통**을 눌러 주세요.)
2. 뜻을 떠올린 뒤 **정답 보기**를 누릅니다.
3. **⭕ 맞았어 / ❌ 틀렸어**를 누르면 다음 문장이 나옵니다.

틀렸다고 한 문장은 더 자주 나오고, 맞힐수록 보통 빈도로 돌아갑니다.
위에서 고른 주제(즐겨찾기 포함) 안에서 나옵니다.

### 단어장
1. 모르는 단어를 들리는 대로 한글이나 히라가나로 적고 **추가**를 누릅니다.
2. **📋 Claude에게 보낼 내용 복사**를 누릅니다.
3. Claude Code에서 이 저장소를 열고 붙여 넣어 보냅니다.
4. 정리되어 `main`에 반영되면, 앱을 새로고침할 때 대기 목록에서 빠지고 단어 카드가 생깁니다.

즐겨찾기, 틀린 기록, 아직 정리하지 않은 단어는 **이 기기의 브라우저에만** 저장됩니다.
브라우저 데이터를 지우면 사라지고 다른 기기와 공유되지 않습니다.
아이폰은 홈 화면에 추가해 두면 더 안전합니다.

## 파일 구조

| 파일 | 내용 |
| --- | --- |
| `index.html`, `css/style.css`, `js/app.js` | 앱 화면과 동작 |
| `data/sentences.json` | 주제와 문장 |
| `data/words.json` | 정리된 단어 |
| `audio/` | 음성 mp3와 목록(`manifest.json`). 직접 고치지 않습니다 |
| `scripts/generate_audio.py` | 데이터 검사 + 음성 생성 |
| `CLAUDE.md` | Claude가 문장·단어를 추가할 때 따르는 규칙 |

## 문장·단어·음성 추가하기

**Claude에게 맡기기 (권장):** "편의점 문장 10개 추가해줘", "단어장 정리해줘"처럼 말하면 됩니다.
휴대폰에 반영하려면 "main에도 반영해줘"를 덧붙입니다.

**직접 하기:**
1. `data/sentences.json`(또는 `words.json`)에 한 줄을 추가합니다. 형식은 `CLAUDE.md`를 참고하세요.
2. 아래 두 명령을 실행합니다. 첫 번째는 처음 한 번만 하면 됩니다.

```bash
pip install -r requirements.txt
```

```bash
python3 scripts/generate_audio.py
```

3. `data/`와 `audio/`를 커밋하고 `main`에 푸시합니다.

검사만 하려면(인터넷 불필요) `python3 scripts/generate_audio.py --check`를 실행합니다.
이미 있는 음성은 다시 만들지 않고, 글이 바뀐 음성만 새로 만듭니다.

## 음성 서버 접속이 막힐 때 (Claude Code 웹)

음성을 만들 때만 `speech.platform.bing.com` 접속이 필요합니다. 앱을 쓸 때는 필요 없습니다.
접속 허용을 묻는 카드가 뜨면 승인하면 됩니다. 직접 바꾸려면:

1. claude.ai/code 세션 상단 제목 옆의 클라우드 환경 메뉴를 열고 **Edit**를 누릅니다.
2. **Network access**에서 `Limited`(앱에 따라 `Custom`으로 표시)를 고릅니다.
3. **Allowed domains**에 `speech.platform.bing.com`을 추가합니다.
4. 패키지 저장소 허용(**Allow package managers**) 체크는 켜 둔 채 저장합니다.

## 내 컴퓨터에서 실행하기 (선택)

Python이 설치되어 있다면, 이 폴더에서 아래를 실행하고 http://localhost:8000 을 엽니다.

```bash
python3 -m http.server 8000
```

`index.html`을 더블클릭해서 열면 문장이 표시되지 않습니다.
