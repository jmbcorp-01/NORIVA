# 09. 홍보 영상 (예고편)

작품마다 쇼츠·틱톡용 세로 예고편(약 25초, 1080×1920)을 **영어판(기본)과 한국어판**으로 만들어요. 해외 독자가 주 시청자라서 영어 내레이션은 번역이 아니라 처음부터 영어로 써요. 대표가 보고 승인한 영상만 작품 상세 페이지에 붙어요. 유튜브·틱톡 자동 올리기는 2단계예요 (지금은 스튜디오에서 받아서 직접 올려요).

## 1. 흐름

| 단계 | 누가 | 비용 | 저장 |
| --- | --- | --- | --- |
| 표지가 처음 정해짐 → 자동 시작 (`maybeStartPromo`, `PROMO_AUTO=off`로 끔) | 웹 | - | `promo_videos` 행 |
| ① 홍보 콘티 5~6컷과 작품 분위기·줄마다 말투 (Claude, 표지 그림을 같이 봄) | `promo_shots` | 약 $0.05 | `state.plan`, `state.shots` |
| ② 인물 준비: 웹툰은 잠근 인물 시트·얼굴 카드(무료), 웹소설은 표지 화풍으로 인물 카드 2~3장 | `promo_shots` | 장당 $0.15 | `state.cast` (한 장마다) |
| ③ 컷마다 정지 그림 (표지 컷은 표지 그대로) | `promo_shots` | 장당 $0.15 | `shots[].still` (한 장마다) |
| ④ 대표가 컷 고르기, 내레이션 고치기, 다시 그리기 | 스튜디오 `/studio/series/[id]/promo` | - | |
| ⑤ 고른 컷만 5초 영상으로 (fal Kling 3.0 Pro, 대기열 API) | `promo_render` | 컷당 $0.56 | `shots[].clip` (한 컷마다) |
| ⑥ 언어별 내레이션: 분위기 목소리로 한 번에 이어 읽고(ElevenLabs v4, 말투 지시 포함) 줄마다 잘라요. 글자별 시각으로 자막을 맞춤 | `promo_render` | 1천 자당 약 $0.22 | `state.voice[lang]._take`(전체), `state.voice[lang][줄]` |
| ⑦ 배경음악 (ElevenLabs Music, 분위기에 맞춤. 권한이 없으면 낮은 울림으로 대신하고 `musicNote`, 다음 영상 때 다시 시도) | `promo_render` | 분당 약 $0.8 | `state.music` |
| ⑧ 합치기 (ffmpeg + Pillow: 컷, 단어별 자막, 제목 카드, 주황 끝 화면) → 1080p, 720p, 포스터 | `promo_render` | - | `state.outputs[lang]` |
| ⑨ 대표 승인 → `state.published` → 상세 페이지 | 스튜디오 | - | 제작 이력 `promo_approve` |

작품 하나에 보통 $4~5, 한도 $8 (`NORIVA_PROMO_BUDGET_USD`). 한도를 넘을 것 같으면 영상 만들기를 시작하지 않아요.

## 1-1. 목소리와 분위기

- 콘티를 쓸 때 AI가 작품 분위기를 하나 골라요: 음산·공포(dark), 밝음(bright), 코미디(comedy), 로맨스(romance), 액션(action), 신비(mystic, 기본).
  분위기마다 영어·한국어 목소리, 기본 말투, 배경음악이 정해져 있어요 (`worker/noriva_worker/promo.py`의 `MOODS` = `web/src/lib/promo.ts`의 `PROMO_MOODS`, 두 곳을 같이 고쳐요).
- **장르가 분위기를 정해요** (`GENRE_MOODS` = 웹 `GENRE_MOODS`, 두 곳을 같이 고쳐요). 장르마다 어울리는 분위기 후보가 있고, AI가 후보 밖을 고르면 장르의 기본으로 바꿔요 (예: 사극 로맨스 → 로맨스, 코믹 → 코미디). 음산한 분위기는 오컬트·호러, 미스터리·스릴러만 써요. 예전에 장르와 다르게 정해진 콘티는 다음 '영상 만들기' 때 분위기만 고쳐요 (목소리·음악만 다시, 컷은 그대로). 대표가 직접 고른 분위기는 그대로예요.
- 음산하지 않은 분위기에서는 AI가 붙인 음산한 말투(`whispering`, `ominous` 등)와 음산한 음악 지시를 그 분위기의 기본으로 바꿔요. 음악 권한이 없을 때 까는 소리도 호러·액션만 낮은 울림·심장 박동이고, 나머지는 밝은 화음이에요. 제목의 '쿵' 소리도 음산·액션·신비에만 넣어요.
- 줄마다 말투(`shots[].delivery`, 예: `whispering`)를 붙여 `[말투] 내레이션` 대본으로 한 번에 읽어요. 자막에는 말투 지시가 나오지 않아요.
- 분위기마다 영어·한국어 목소리가 4개씩 있어요 (`worker/noriva_worker/assets/promo_voices.json` = `web/src/lib/promo-voices.json`, 같은 파일. 맨 앞이 `MOODS`의 기본).
  작품마다 작업기가 이 중 하나를 홍보 영상 id로 골라 저장해서(`state.voicePick`) 예고편마다 목소리가 달라요. 이미 만든 목소리가 목록에 있으면 그대로 써요.
- 스튜디오에서 대표가 분위기를 바꾸거나, 목록에서 목소리를 고르거나(미리 듣기: `web/public/promo-voices/v/{목소리 id}.mp3`), 목록에 없는 ElevenLabs 목소리 ID를 직접 넣을 수 있어요 (`state.voiceChoice`).
- 목소리를 늘릴 때: 두 JSON 파일에 같이 넣고, 그 분위기 글로 미리 듣기 파일을 만들어 `public/promo-voices/v/`에 넣어요.
- 한 줄이라도 글·분위기·목소리가 바뀌면 그 언어의 내레이션 전체를 다시 읽어요 (한 언어 약 $0.05). 목소리를 바꾸지 않은 언어는 그대로 써요.

## 2. 비용 누수 방지 (CLAUDE.md 1장)

- 단위(콘티, 카드, 컷, 영상 한 컷, 목소리 한 줄)마다 바로 `promo_videos.state`에 저장하고 `spent`를 더해요. 다시 시작하면 저장된 것은 그대로 써요.
- 목소리는 (모델, 목소리, 대본) 해시가 같으면 다시 만들지 않아요. 전체 녹음을 먼저 저장한 뒤 줄마다 잘라요. 한 언어만 바뀌면 그 언어만 다시 만들어요.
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
- 선택: `NORIVA_PROMO_TTS_MODEL` (기본 `eleven_v4`), `NORIVA_PROMO_VOICE_EN`, `NORIVA_PROMO_VOICE_KO` (분위기가 없는 예전 영상에만 쓰여요).

## 5. 2단계 (아직 안 함)

유튜브 Shorts 자동 올리기(감사 전에는 비공개만 가능), 틱톡(감사 전에는 직접 올리기), 올리기 기록 표.
