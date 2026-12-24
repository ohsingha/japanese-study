# 일본어 회화 공부 앱

후리가나·한글 발음·해석과 음성(Nanami)으로 일본어 회화 문장을 연습하는 웹앱입니다.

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

- **▶ 보통 / 🐢 천천히**: 음성 재생
- **후리가나 / 한글 발음**: 켜고 끄기 (색이 칠해져 있으면 켜진 상태)
- **해석 가리기**: 켠 뒤 뜻을 떠올려 보고, 가려진 부분을 눌러 확인
- **☆**: 즐겨찾기. 이 기기의 브라우저에 저장됩니다. 브라우저 데이터를 지우면 사라지고,
  다른 기기와는 공유되지 않습니다. 아이폰은 홈 화면에 추가해 두면 더 안전합니다.

## 문장 추가하기

Claude Code에서 이 저장소를 열고 "식당 문장 10개 추가해줘"라고 말하면 됩니다.
문장은 `data/sentences.json`에 있습니다.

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
