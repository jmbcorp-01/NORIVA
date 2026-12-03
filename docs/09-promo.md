# 09. 홍보 영상 (예고편)

작품마다 쇼츠·틱톡용 세로 예고편(약 25초, 1080×1920)을 **영어판(기본)과 한국어판**으로 만들어요. 해외 독자가 주 시청자라서 영어 내레이션은 번역이 아니라 처음부터 영어로 써요. 대표가 보고 승인한 영상만 작품 상세 페이지에 붙어요. 유튜브·틱톡 자동 올리기는 2단계예요 (지금은 스튜디오에서 받아서 직접 올려요).

## 1. 흐름

| 단계 | 누가 | 비용 | 저장 |
| --- | --- | --- | --- |
| 표지가 처음 정해짐 → 자동 시작 (`maybeStartPromo`, `PROMO_AUTO=off`로 끔) | 웹 | - | `promo_videos` 행 |
| ① 홍보 콘티 5~6컷 (Claude, 표지 그림을 같이 봄) | `promo_shots` | 약 $0.05 | `state.plan`, `state.shots` |
| ② 인물 준비: 웹툰은 잠근 인물 시트·얼굴 카드(무료), 웹소설은 표지 화풍으로 인물 카드 2~3장 | `promo_shots` | 장당 $0.15 | `state.cast` (한 장마다) |
| ③ 컷마다 정지 그림 (표지 컷은 표지 그대로) | `promo_shots` | 장당 $0.15 | `shots[].still` (한 장마다) |
| ④ 대표가 컷 고르기, 내레이션 고치기, 다시 그리기 | 스튜디오 `/studio/series/[id]/promo` | - | |
| ⑤ 고른 컷만 5초 영상으로 (fal Kling 3.0 Pro, 대기열 API) | `promo_render` | 컷당 $0.56 | `shots[].clip` (한 컷마다) |
| ⑥ 언어별 내레이션 (ElevenLabs, 글자별 시각으로 자막을 목소리에 맞춤) | `promo_render` | 1천 자당 약 $0.22 | `state.voice[lang][줄]` (한 줄마다) |
| ⑦ 배경음악 (ElevenLabs Music, 한 번만 시도. 권한이 없으면 낮은 울림으로 대신하고 `musicNote`) | `promo_render` | 분당 약 $0.8 | `state.music` |
| ⑧ 합치기 (ffmpeg + Pillow: 컷, 단어별 자막, 제목 카드, 주황 끝 화면) → 1080p, 720p, 포스터 | `promo_render` | - | `state.outputs[lang]` |
| ⑨ 대표 승인 → `state.published` → 상세 페이지 | 스튜디오 | - | 제작 이력 `promo_approve` |

작품 하나에 보통 $4~5, 한도 $8 (`NORIVA_PROMO_BUDGET_USD`). 한도를 넘을 것 같으면 영상 만들기를 시작하지 않아요.

## 2. 비용 누수 방지 (CLAUDE.md 1장)

- 단위(콘티, 카드, 컷, 영상 한 컷, 목소리 한 줄)마다 바로 `promo_videos.state`에 저장하고 `spent`를 더해요. 다시 시작하면 저장된 것은 그대로 써요.
- 목소리는 글의 해시가 같으면 다시 만들지 않아요. 내레이션 한 줄을 고치면 그 줄만 다시 만들어요.
- 다시 그리기·콘티부터 새로는 작업 id로 한 번만 해요 (작업이 재시도돼도 또 그리지 않음).
- 영상 한 컷이 실패(안전 필터, 15분 초과)하면 그 컷만 정지 그림을 천천히 움직여 대신해요. 크레딧 부족·키 없음은 남은 컷을 시작하지 않고 멈춰요.
- 컷 그리기까지만 자동이에요. 비싼 영상은 대표가 예상 비용(버튼에 표시)을 보고 눌러야 만들어요.

## 3. 서버

- 영상 전용 작업기 `noriva-<stage>-promo`: 같은 작업기 이미지, 1 vCPU / 3GB, 따로 된 큐(`PromoJobs`). `WORKER_JOB_TYPES=promo_shots,promo_render`. 할 일이 없으면 10분 뒤 0대로 꺼져요.
- 기존 작업기는 `WORKER_SKIP_JOB_TYPES`로 홍보 작업을 꺼내지 않아요.
- 웹은 홍보 작업을 `PROMO_QUEUE_URL`에 넣고 `PROMO_WORKER_SERVICE`를 깨워요.
- 작업기 이미지에 ffmpeg, fonts-noto-cjk, fonts-inter가 들어가요.

## 4. 비밀 값

- `FAL_KEY`, `ANTHROPIC_API_KEY`: 기존 값.
- `ELEVENLABS_API_KEY`: AppSecret에 **콘솔에서 '행 추가'로** 넣어요 (CDK의 칸 목록은 바꾸지 않아요). 작업기는 `APP_SECRETS` 묶음에서 읽어요. 키 권한에 Text to Speech, Music을 켜요.
- 선택: `NORIVA_PROMO_VOICE_EN`, `NORIVA_PROMO_VOICE_KO` (ElevenLabs 목소리 id, 기본 Lily).

## 5. 2단계 (아직 안 함)

유튜브 Shorts 자동 올리기(감사 전에는 비공개만 가능), 틱톡(감사 전에는 직접 올리기), 올리기 기록 표.
