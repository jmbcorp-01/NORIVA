# 장애 알림·오류 감시

서비스에 문제가 생기면 이메일로 알려 줘요. AWS CloudWatch 경보와 SNS(알림 주제)를 써요. 별도 유료 서비스는 없어요.

## 1. 처음 한 번: 알림 받을 이메일 정하기

1. GitHub 저장소 → Settings → Secrets and variables → Actions → **Variables** 탭에서 `ALERT_EMAIL` 변수를 만들어요. 값은 알림을 받을 이메일(예: 운영 담당 메일)이에요.
2. 다음 배포 뒤 AWS가 그 주소로 **"AWS Notification - Subscription Confirmation"** 메일을 보내요. 메일 안의 **Confirm subscription**을 눌러야 알림이 와요.
3. PC에서 직접 배포할 때는 `npx cdk deploy --all -c stage=prod -c alertEmail=you@example.com`처럼 넣어요.

이메일을 넣지 않아도 경보는 만들어져요. AWS 콘솔 → CloudWatch → 경보에서 볼 수 있어요.

## 2. 어떤 때 알려 주나요

| 경보 | 언제 | 먼저 볼 곳 |
|---|---|---|
| WebDown | 독자 웹이 3분 동안 응답하지 않을 때 | ECS → 웹 서비스 상태, 웹 로그 |
| Web5xx | 5분 동안 서버 오류가 20번 넘을 때 | 웹 로그에서 `crashed` 찾기 |
| AppErrors | 5분 동안 결제·로그인 오류 줄이 5번 넘을 때 | 웹 로그에서 `crashed`, `toss`, `login failed` 찾기 |
| DbStorageLow | DB 남은 공간이 2GB 아래일 때 | RDS 저장 공간 늘리기 |
| DbCpuHigh | DB CPU가 15분 넘게 85%를 넘을 때 | 느린 화면이 있는지 확인 |
| JobsFailed | 제작 작업이 세 번 실패해서 멈췄을 때 | 스튜디오 작업 큐 |

## 3. 로그 보는 법

- AWS 콘솔 → CloudWatch → 로그 그룹 → 이름에 `WebLogs`가 들어간 그룹 → "로그 이벤트 검색"에서 `crashed`를 찾아요.
- 처리하지 못한 서버 오류는 `crashed GET /주소 route=... : 오류 내용` 한 줄로 남아요. 주소 뒤의 검색어(?...)는 적지 않아서 토큰 같은 값이 로그에 남지 않아요.
- 운영(prod)이나 도메인을 쓰는 환경은 로그를 3개월 보관해요.

## 4. 검색 엔진

- `/robots.txt`: 관리 화면(`/studio`), 결제(`/pay`), 내 정보(`/me`), 가입(`/signup`), API는 검색에서 빼요.
- `/sitemap.xml`: 공개 회차가 있는 작품(시험용 작품 제외), 공지, 고객센터, 정책 문서를 알려요. 한 시간마다 새로 만들어요.
- 출시 뒤 Google Search Console과 네이버 서치어드바이저에 `https://k-noriva.com/sitemap.xml`을 등록해 주세요.
