# 일기 저장 봇

텔레그램에 보낸 글을 일기로 모아 주는 봇이에요. 노트북 없이 아이폰 브라우저로 설치할 수 있어요.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/HanRio/diary-lite)

필요한 것: 텔레그램 계정, GitHub 계정, Cloudflare 계정(무료)

## 설치하기

1. 텔레그램에서 @BotFather를 찾아 `/newbot`을 보내요. 봇 이름을 정하면 **토큰**이 나와요. 복사해 두세요. 토큰은 비밀번호처럼 다루세요.
2. 위의 **Deploy to Cloudflare** 버튼을 눌러요. GitHub와 Cloudflare에 로그인해요. 계정이 없으면 가입하면 돼요(무료).
3. `TELEGRAM_BOT_TOKEN` 칸에 1번에서 복사한 토큰을 붙여넣고 배포해요.
4. 배포가 끝나면 주소가 나와요. 그 주소 뒤에 `/setup`을 붙여서 한 번 열어요. 예: `https://diary-lite.내아이디.workers.dev/setup`
   - 주소를 다시 찾으려면 Cloudflare 대시보드 → Workers & Pages → diary-lite를 열어요. 화면에 보이는 `workers.dev`로 끝나는 주소가 배포 주소예요.
5. 텔레그램에서 방금 만든 봇을 열고 `/start`를 보내요. 처음 `/start`를 보낸 사람이 주인이 돼요. 주인이 아닌 사람이 보낸 글은 봇이 무시해요.

## 쓰는 법

- 봇에게 글을 보내면 그날 일기로 저장돼요. 저장되면 `2026-12-10에 저장`처럼 날짜가 적힌 답이 와요.
- 글의 첫 줄에 날짜만 적으면(예: `12월 9일`) 그 날짜 일기로 저장돼요. 두 번째 줄부터가 내용이에요. 날짜를 안 적으면 지금 날짜로 저장돼요. 새벽 6시 30분 전에 보낸 글은 전날 일기로 들어가요.
- 하루에 세 번쯤, 오전 10시부터 밤 10시 사이에 봇이 질문을 보내요. 질문에 답장으로 보내면 질문 이름이 글 앞에 붙어서 저장돼요.
- 명령어
  - `/today`: 오늘 일기 보기
  - `/day 12월 9일`: 그날 일기 보기
  - `/recent`: 최근 일기 날짜 목록을 보고 버튼으로 골라 보기
- 일기 아래 `◀`, `▶` 버튼으로 앞뒤 날짜로 넘길 수 있어요.

## 개인정보

- 일기는 내 Cloudflare 계정 안의 D1 데이터베이스(diary-lite)에만 저장돼요. 봇을 만든 사람은 볼 수 없어요.
- 봇 토큰은 Cloudflare 비밀값에 들어가요. 코드 파일에는 없어요.
- 글은 텔레그램 서버를 거쳐 봇에게 전달돼요.

## 주인을 바꾸려면

1. Cloudflare 대시보드 → D1 → diary-lite를 열어요.
2. 콘솔에 `DELETE FROM owner;`를 입력해 실행해요. 일기는 그대로 남아요.
3. 텔레그램에서 새 주인이 될 사람이 봇에게 `/start`를 보내요.

## 요금

무료 요금제로 충분해요.
