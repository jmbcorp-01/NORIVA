# 앱 시험 버전 올리기 (GitHub)

GitHub Actions의 **"앱 시험 버전 올리기"** 작업이 앱을 빌드해서 시험 트랙까지 올려요.
- Android → Google Play **내부 테스트**
- iOS → **TestFlight**

심사 제출은 대표님이 각 콘솔에서 직접 해요. Mac이나 Android Studio는 필요 없어요.

## 실행
GitHub → Actions → 앱 시험 버전 올리기 → Run workflow (main 브랜치)
- platform: both / android / ios
- version: 사용자에게 보이는 버전 (예: 1.0.0). 빌드 번호는 자동으로 올라가요.

비밀 값이 빠졌으면 작업이 바로 멈추고, 빠진 이름을 알려 줘요.

## 처음 한 번: 비밀 값 넣기
GitHub 저장소 → Settings → Secrets and variables → Actions → **New repository secret**. 파일은 내용을 통째로 붙여 넣어요.

### 공통: Firebase (푸시)
| 이름 | 어디서 |
|---|---|
| `GOOGLE_SERVICES_JSON` | Firebase 콘솔 → 프로젝트 설정 → Android 앱 `kr.noriva.app` → `google-services.json` 내용 |
| `GOOGLE_SERVICE_INFO_PLIST` | 같은 곳 → iOS 앱 `kr.noriva.app` → `GoogleService-Info.plist` 내용 |

### Android
1. **업로드 키 만들기** (한 번만, 잃어버리지 않게 따로 보관해요). Java가 있는 PC 아무 곳에서:
   ```bash
   keytool -genkeypair -v -keystore noriva-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```
   Play 앱 서명을 쓰므로, 이 키를 잃어버려도 Play Console에서 업로드 키를 다시 등록할 수 있어요.
2. 비밀 값:
   | 이름 | 값 |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | `base64 -w0 noriva-upload.jks` 결과 (Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("noriva-upload.jks"))`) |
   | `ANDROID_KEYSTORE_PASSWORD` | 위에서 정한 키 저장소 비밀번호 |
   | `ANDROID_KEY_ALIAS` | `upload` |
   | `ANDROID_KEY_PASSWORD` | 키 비밀번호 (보통 위와 같음) |
3. **Play 업로드 권한** (`PLAY_SERVICE_ACCOUNT_JSON`):
   - Google Cloud 콘솔에서 서비스 계정을 만들고 JSON 키를 받아요.
   - Play Console → 사용자 및 권한 → 그 서비스 계정 이메일을 초대해요. 앱 권한은 '출시 관리(테스트 트랙)'예요.
   - 받은 JSON 내용을 비밀 값에 넣어요. 서버용 `GOOGLE_PLAY_SERVICE_ACCOUNT`와 같은 계정을 써도 돼요.
4. **첫 업로드는 직접 해요**:
   - 구글은 새 앱의 첫 빌드를 API로 받지 않아요.
   - 작업을 한 번 실행한 뒤, 실행 화면 아래 Artifacts에서 `noriva-android-…` 파일(.aab)을 내려받아요.
   - Play Console → 테스트 → 내부 테스트 → 새 버전 만들기에 그 파일을 올려요.
   - 그다음부터는 자동으로 올라가요.

### iOS
1. App Store Connect → 앱 → **새로운 앱**(번들 ID `kr.noriva.app`)을 먼저 만들어요. 번들 ID가 목록에 없으면 Apple Developer → Identifiers에서 만들고, 그때 Push Notifications를 체크해요.
2. App Store Connect → 사용자 및 액세스 → 통합 → **App Store Connect API** → 팀 키 생성.
   - 역할은 **Admin**이에요. 인증서를 자동으로 만들려면 이 역할이 필요해요.
   - `.p8` 파일은 한 번만 내려받을 수 있어요.
3. 비밀 값:
   | 이름 | 값 |
   |---|---|
   | `APPLE_TEAM_ID` | Apple Developer → Membership의 팀 ID (10자리) |
   | `ASC_KEY_ID` | 위 키의 키 ID |
   | `ASC_ISSUER_ID` | 같은 화면 위쪽의 발급자 ID |
   | `ASC_KEY_P8` | `.p8` 파일 내용 전체 (`-----BEGIN PRIVATE KEY-----`부터) |
4. 서버 쪽 인앱 결제 키(`APPLE_IAP_*`, AWS)는 별개예요. 그건 '인앱 구입' 키예요.

## 올린 뒤
- **TestFlight**:
  - 처리하는 데 10~30분 걸려요.
  - 내부 테스터(App Store Connect 사용자)는 바로 받을 수 있어요.
  - 외부 테스터에게 주려면 베타 심사를 한 번 거쳐요.
- **Play 내부 테스트**: 테스터 목록에 이메일을 넣고, 안내되는 참여 링크로 설치해요.
- **심사 제출**: 대표님이 각 콘솔에서 해요. 설명 문구·라벨·심사 메모는 [스토어 제출 자료](https://claude.ai/artifact/5VWRNDR9ZSM73rGXoxmEVy)를 써요.

## 요금
- 이 저장소는 비공개라 Actions 사용량이 GitHub 요금제의 무료 사용량에서 깎여요. Pro는 한 달 18달러어치예요.
- Mac 실행기(iOS)는 Linux보다 10배 빨리 깎여요. iOS 한 번에 약 20분, 1~2달러 안팎이에요.
- PR에서는 Android 빌드만 시험해요. 올리지는 않아요.

## 앱 코드
- `app/ios`, `app/android`는 Capacitor로 만든 기기 프로젝트예요. 로그인 복귀 주소, 푸시, 아이콘 설정이 들어 있어요.
- 화면은 웹을 그대로 쓰므로, 화면만 바뀌면 앱을 다시 올릴 필요가 없어요.
- 앱을 다시 올려야 하는 경우:
  - 플러그인을 추가하거나 바꿀 때
  - 아이콘을 바꿀 때 (`app/assets`의 그림을 바꾸고 `npm run assets`)
  - 기기 설정을 바꿀 때
