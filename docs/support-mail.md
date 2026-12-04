# 고객센터 메일 (support@k-noriva.com)

결제 회사(Creem)와 스토어 심사는 "우리 도메인의 고객센터 메일"을 요구해요. 메일함을 따로 사지 않고 AWS SES(서울)로 받아서 대표 메일(Gmail)로 넘겨요.

## 흐름
1. 누군가 support@k-noriva.com 으로 메일을 보내요.
2. Route 53의 MX 레코드가 그 메일을 SES 서울(`inbound-smtp.ap-northeast-2.amazonaws.com`)로 보내요.
3. SES가 스팸·바이러스 검사를 하고 원문을 S3 보관함(`inbox/`, 180일 보관)에 넣어요.
4. Lambda가 원문을 꺼내 대표 메일로 넘겨요. 보낸 사람은 `"원래 이름 (via support)" <support@k-noriva.com>`, 답장 주소(Reply-To)는 원래 보낸 사람이에요. 그래서 Gmail에서 그냥 '답장'을 누르면 손님에게 가요.
   스팸·바이러스 판정이 FAIL이면 넘기지 않아요 (S3에는 남아요).

코드: `infra/lib/mail-stack.ts` (스택 이름 `Noriva-Mail`), `infra/lambda/mail-forward/`. 사이트 스택과 따로라서 비밀 값(AppSecret)에는 영향이 없어요.

## 켜는 법 (GitHub 저장소 변수)
| 변수 | 값 |
| --- | --- |
| `SUPPORT_FORWARD_TO` | 넘겨 받을 대표 메일 (쉼표로 여러 개). 비어 있으면 메일 스택을 만들지 않아요 |
| `SUPPORT_MAIL_IDENTITY` | SES 서울에 k-noriva.com 인증이 이미 있으면 `existing`. 없으면 비워 두세요 (배포가 만들고 DKIM 레코드도 넣어요) |
| `SUPPORT_MAIL_RULESET` | SES 서울에 이미 '활성' 받기 규칙 세트가 있으면 그 이름. 리전마다 하나만 켤 수 있어서, 비워 두면 새 세트(`noriva-mail`)를 켜고 기존 것은 꺼져요 |

변수를 넣고 배포 워크플로를 돌리면 `Noriva-Mail`이 같이 배포돼요.

SES가 샌드박스 상태면 확인된 주소로만 보낼 수 있어요. 그래서 배포가 대표 메일도 SES '확인된 자격 증명'에 넣어요. AWS가 보내는 확인 메일의 링크를 한 번 눌러 주세요.
Gmail에서 손님에게 답장(아래)을 보내려면 SES 정식 사용(프로덕션) 승인이 필요해요: SES → 계정 대시보드 → "프로덕션 액세스 요청".

## Gmail에서 support@ 이름으로 답장하기
1. SES(서울) → SMTP 설정 → "SMTP 자격 증명 생성" (사용자 이름·비밀번호를 받아요. 채팅이나 저장소에 붙여 넣지 마세요)
2. Gmail → 설정 → 계정 → "다른 주소에서 메일 보내기" → 주소 support@k-noriva.com
3. SMTP 서버 `email-smtp.ap-northeast-2.amazonaws.com`, 포트 587, TLS, 1번의 사용자 이름·비밀번호
4. 확인 메일이 support@로 오고 Gmail로 넘어와요. 링크를 누르면 끝이에요.

## 이미 MX 레코드가 있다면
k-noriva.com에 다른 메일 서비스의 MX 레코드가 있으면 배포가 실패해요(같은 이름의 레코드). 그 메일 서비스를 쓰고 있다면 이 스택을 켜지 마세요.
