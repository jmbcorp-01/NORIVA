# NORIVA 앱 (iOS·Android)

웹(`web/`)을 Capacitor로 감싼 앱이에요. 화면 코드는 따로 없고 서비스 주소를 그대로 열어요.
앱 기능(스토어 결제, 시스템 브라우저 로그인, 푸시)은 웹 화면이 `window.Capacitor`로 불러요 (`web/src/lib/native.ts`).
그래서 화면을 고칠 때는 웹만 배포하면 되고, **아래 플러그인이나 앱 설정을 바꿀 때만** 앱을 새로 올려요.

| 플러그인 | 하는 일 | 웹 쪽 코드 |
|---|---|---|
| `@capgo/native-purchases` | App Store·Google Play 코인 결제 | `components/app/app-buy-button.tsx` |
| `@capacitor/browser` | 로그인을 시스템 브라우저(사파리·크롬)로 열기 | `components/app/app-login-button.tsx` |
| `@capacitor/app` | 로그인 뒤 앱으로 돌아오기 (`kr.noriva.app://auth`) | `components/app/app-bridge.tsx` |
| `@capacitor-firebase/messaging` | 푸시 알림 (iOS·Android 모두 Firebase) | `components/app/app-bridge.tsx`, `lib/push.ts` |

## 1. 빌드와 올리기
`ios/`, `android/` 기기 프로젝트는 저장소에 들어 있어요. 아래 설정(복귀 주소, 푸시, 아이콘, iPhone 전용)도 이미 들어 있어요.
빌드와 TestFlight·Play 내부 테스트 업로드는 GitHub 작업이 해요: **[docs/app-release.md](../docs/app-release.md)**.
직접 열어 볼 때만: `npm install && NORIVA_URL=https://k-noriva.com npx cap sync && npx cap open ios`

## 2. 앱 설정 (이미 들어 있어요. 참고용)

### 로그인 뒤 앱으로 돌아오기 (주소 체계 `kr.noriva.app`)
- iOS: Xcode → App 타깃 → Info → URL Types에 `+` → URL Schemes에 `kr.noriva.app`.
- Android: `android/app/src/main/AndroidManifest.xml`의 MainActivity 안에 추가:
  ```xml
  <intent-filter>
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="kr.noriva.app" android:host="auth" />
  </intent-filter>
  ```
- 로그인은 이렇게 흘러가요: 앱에서 로그인 버튼 → 시스템 브라우저에서 카카오·네이버·구글·애플 로그인 → "앱으로 돌아가기" → 앱이 열리며 로그인 완료.
  넘겨주는 코드는 2분 동안 한 번만 쓸 수 있고, 로그인을 시작한 앱만 쓸 수 있어요 (다른 앱이 가로채도 못 써요).
- 각 로그인 콘솔의 돌아올 주소는 웹과 같아요 (`https://k-noriva.com/auth/<제공자>/callback`). 따로 추가할 것은 없어요.

### 푸시 (Firebase)
1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만들고 iOS 앱(`kr.noriva.app`)과 Android 앱(`kr.noriva.app`)을 추가해요.
2. `GoogleService-Info.plist` → `ios/App/App/`, `google-services.json` → `android/app/`에 넣어요. (저장소에 올리지 않아요)
3. iOS: Apple Developer에서 APNs 키(.p8)를 만들어 Firebase → 프로젝트 설정 → 클라우드 메시징에 올려요. Xcode → Signing & Capabilities에 **Push Notifications**, **Background Modes → Remote notifications**를 켜요.
4. Firebase → 프로젝트 설정 → 서비스 계정 → 새 비공개 키(JSON)를 받아 AWS Secrets Manager의 `FCM_SERVICE_ACCOUNT`에 통째로 넣어요.
- 보내는 규칙: 관심 작품 새 회차 등 정보성 알림은 낮에 보내고, 밤 9시~아침 8시에는 야간 수신 동의가 없으면 아침에 보내요.
  광고성 알림은 광고성 정보 수신 동의가 있어야 하고 제목에 (광고)를 붙여요 (`lib/push-policy.ts`). 로그아웃하면 그 기기로는 보내지 않아요.

### 인앱 결제
1. App Store Connect·Google Play Console에 **소모성** 상품을 만들어요. 상품 번호는 스튜디오 '판매 관리'의 iOS·Android 칸과 같아야 해요 (기본: `kr.noriva.coins.10` / `coins_10` 등).
2. iOS: Xcode → Signing & Capabilities에 **In-App Purchase**를 켜요.
3. 서버 설정 (AWS Secrets Manager):
   - iOS: `APPLE_IAP_ISSUER_ID`, `APPLE_IAP_KEY_ID`, `APPLE_IAP_PRIVATE_KEY`(App Store Connect → 사용자 및 액세스 → 통합 → 인앱 구입 키), `APPLE_BUNDLE_ID`(`kr.noriva.app`). 심사·시험 중에는 `APPLE_IAP_SANDBOX=1`.
   - Android: `GOOGLE_PLAY_PACKAGE`(`kr.noriva.app`), `GOOGLE_PLAY_SERVICE_ACCOUNT`(Play Console에 권한을 준 서비스 계정 JSON).
4. **환불·끊긴 결제 알림** (꼭 연결해요. 스토어에서 환불되면 코인을 거두고, 결제 직후 앱이 꺼져도 코인을 넣어요):
   - iOS: App Store Connect → 앱 → 앱 정보 → App Store 서버 알림 → 운영·샌드박스 URL 모두 `https://k-noriva.com/api/iap/apple`, 버전 2.
   - Android: Google Cloud에서 Pub/Sub 주제를 만들고 Play Console → 수익 창출 설정 → 실시간 개발자 알림에 그 주제를 넣어요.
     주제에 **푸시 구독**을 만들고 엔드포인트를 `https://k-noriva.com/api/iap/google?token=<긴 임의 문자열>`로 해요. 같은 문자열을 `GOOGLE_RTDN_TOKEN`에 넣어요.
- 결제 흐름: 금액 버튼 → 스토어 결제 창 → 앱이 `POST /api/iap/verify`로 거래 번호를 보냄 → 서버가 스토어에 직접 확인한 뒤에만 코인을 넣어요.
  같은 거래는 두 번 들어가지 않고, 결제할 때 넣은 회원 번호와 다른 계정으로는 쓸 수 없어요.
- 앱 안에서는 애플·구글 규정 때문에 웹 결제(토스)와 웹 충전 안내를 보여주지 않아요 (`lib/app-shell.ts`).

## 3. 확인
- 웹 시험: `cd web && DATABASE_URL=... node e2e/app-flow.mjs` (앱 표시를 단 브라우저로 로그인 넘겨주기·앱 충전 화면·푸시를 확인해요).
- 실제 기기 확인은 TestFlight(iOS)와 Play Console 내부 테스트(Android)로 해요. 스토어 결제는 샌드박스 계정·라이선스 테스터로 시험하면 돈이 나가지 않아요.
