import { COMPANY_EN, COMPANY_KO } from "./business";

/**
 * 약관·방침 문서. 한국어가 기준이고 영어는 요약 번역이에요.
 * 법률 검토 전 초안이라, 운영 설정 LEGAL_REVIEWED=1이 되기 전까지 화면 위에 '검토 전 초안' 표시가 나와요.
 */

export type LegalDoc = { title: string; sections: { h: string; p: string[] }[] };
export type LegalKey = "terms" | "privacy" | "refund" | "youth" | "operations" | "copyright";

const C = COMPANY_KO;

const copyrightKo: LegalDoc = {
  title: "저작권 안내",
  sections: [
    {
      h: "1. 권리자",
      p: [
        `NORIVA(노리바)에서 제공하는 모든 작품과 그 구성요소(제목, 이야기, 대사, 인물과 설정, 그림, 말풍선과 연출, 표지, 로고)에 관한 저작권과 그 밖의 지식재산권은 ${C}(이하 '회사')에 있어요.`,
        "NORIVA 이름과 로고, 서비스 화면의 디자인도 회사의 권리예요.",
      ],
    },
    {
      h: "2. 작품을 만드는 방식",
      p: [
        "NORIVA의 작품은 작가가 기획하고 연출해요. 작가가 이야기, 인물, 장면을 정하고, AI 도구가 지시에 따라 만든 초안과 그림 가운데 고르고 고치고 배열해서 작품을 완성해요. AI 도구는 작가를 돕는 제작 도구예요.",
        "회사는 작품마다 기획, 설정, 장면 선택, 수정, 편집, 연출에 들어간 작가의 창작 기여를 기록으로 남기고 있어요. 작품에 대한 권리는 이 창작 기여와 작품 전체의 편집·구성에 근거해요.",
        "작품 제작에 쓴 AI 도구는 제공사 약관에 따라 결과물을 상업적으로 쓸 수 있는 조건으로만 사용해요.",
      ],
    },
    {
      h: "3. 허용하지 않는 이용",
      p: [
        "회사의 서면 허락 없이 다음 행위를 할 수 없어요.",
        "· 작품 화면, 그림, 대사를 캡처·저장·복제해서 다른 곳에 올리거나 나누는 행위 (개인 감상 범위를 넘는 경우)",
        "· 작품을 번역·편집·재가공해서 배포하거나, 다른 작품·굿즈·광고에 쓰는 행위",
        "· 작품을 AI 학습 데이터로 수집하거나, 자동 수집 프로그램(크롤러·스크래퍼)으로 내려받는 행위",
        "· 유료 회차를 다른 사람이 무료로 볼 수 있게 공유하는 행위",
        "· 회사나 NORIVA를 사칭하거나 작품의 출처 표시를 지우는 행위",
      ],
    },
    {
      h: "4. 위반 시 책임",
      p: [
        "무단 이용이 확인되면 회사는 게시물 삭제를 요청하고, 서비스 이용을 제한하며, 민사·형사상 법적 조치를 할 수 있어요.",
        "저작권법 제136조에 따라 저작재산권을 침해한 사람은 5년 이하의 징역 또는 5천만 원 이하의 벌금에 처해지거나 이를 함께 받을 수 있어요.",
        "회사는 저작권법 제125조에 따른 손해배상과, 부정경쟁방지 및 영업비밀보호에 관한 법률에 따른 성과물 무단 사용 금지·손해배상을 청구할 수 있어요.",
        "이용약관을 어기고 작품을 무단 이용한 경우 약관에 따른 손해배상 책임도 함께 져요.",
      ],
    },
    {
      h: "5. 허락과 신고",
      p: [
        "작품을 소개·인용·2차 창작에 쓰고 싶다면 고객센터로 먼저 문의해 주세요. 출처를 밝힌 짧은 소개(표지 1장과 작품 소개 글)는 허락 없이도 괜찮아요.",
        "무단 이용을 발견하면 고객센터로 알려 주세요.",
      ],
    },
  ],
};

const copyrightEn: LegalDoc = {
  title: "Copyright",
  sections: [
    {
      h: "1. Rights holder",
      p: [
        `All series on NORIVA and their elements (titles, stories, dialogue, characters and settings, artwork, lettering and staging, covers, logos) are the copyright and intellectual property of ${COMPANY_EN} ("the Company").`,
        "The NORIVA name, logo and service design also belong to the Company.",
      ],
    },
    {
      h: "2. How we make our series",
      p: [
        "NORIVA series are conceived and directed by our authors. The author decides the story, characters and scenes, then selects, revises and arranges the drafts and images that AI tools produce under their direction. AI tools assist the author; they are not the author.",
        "We keep a record of the author's creative contribution in each series (planning, settings, scene selection, revisions, editing and staging). Our rights rest on that contribution and on the editing and arrangement of the whole work.",
        "We only use AI tools whose terms allow commercial use of their output.",
      ],
    },
    {
      h: "3. What is not allowed",
      p: [
        "Without written permission from the Company, you may not:",
        "· capture, save, copy or share screens, art or dialogue beyond personal viewing",
        "· translate, edit or rework a series for distribution, or use it in other works, merchandise or ads",
        "· collect series for AI training or download them with crawlers or scrapers",
        "· share paid episodes so others can read them free",
        "· impersonate the Company or NORIVA, or remove attribution",
      ],
    },
    {
      h: "4. Liability",
      p: [
        "If we find unauthorized use, we may request takedowns, restrict accounts, and take civil and criminal action.",
        "Under Article 136 of the Korean Copyright Act, infringing economic rights can be punished by up to 5 years in prison, a fine of up to KRW 50 million, or both. Equivalent laws apply in other countries, including the U.S. Copyright Act and the DMCA.",
        "The Company may also claim damages under the Copyright Act and the Unfair Competition Prevention Act, and under our Terms of Service.",
      ],
    },
    {
      h: "5. Permission and reports",
      p: ["To feature, quote or adapt a series, contact us first. A short, credited introduction (one cover image and the series description) is fine without asking.", "To report unauthorized use, contact Help."],
    },
  ],
};

const termsKo: LegalDoc = {
  title: "이용약관",
  sections: [
    { h: "제1조 (목적)", p: [`이 약관은 ${C}(이하 '회사')가 제공하는 웹툰·웹소설 서비스 NORIVA(웹과 앱, 이하 '서비스')를 이용하는 조건과 절차, 회사와 회원의 권리·의무를 정해요.`] },
    { h: "제2조 (정의)", p: ["'회원'은 이 약관에 동의하고 소셜 계정으로 가입한 사람이에요.", "'등불'은 유료 회차를 열 때 쓰는 서비스 안의 결제 수단이에요. 결제로 충전한 '충전 등불'과 이벤트로 받은 '보너스 등불'이 있어요.", "'대여권'은 등불로 사서 유료 회차 하나를 24시간 동안 볼 수 있는 이용권이에요.", "'패스'는 매달 요금을 내고 공개된 회차를 제한 없이 보는 구독 상품이에요. 패스를 판매하는 시점과 조건은 서비스 화면에 따로 알려요."] },
    { h: "제3조 (약관의 효력과 변경)", p: ["약관은 서비스 화면에 게시해서 효력이 생겨요. 회사가 약관을 바꿀 때는 시행 7일 전(회원에게 불리하면 30일 전)부터 공지사항과 서비스 화면으로 알려요.", "회원에게 불리한 변경은 로그인할 때 다시 동의를 받아요. 동의하지 않으면 탈퇴할 수 있어요."] },
    { h: "제4조 (가입과 탈퇴)", p: ["만 14세 이상인 사람만 가입할 수 있어요. 가입할 때 이 약관과 개인정보 수집·이용에 동의해야 해요.", "회원은 언제든지 '내 정보 > 계정'에서 탈퇴할 수 있어요. 탈퇴하면 관심 작품, 읽은 기록, 남은 등불, 소장 회차가 사라지고 되돌릴 수 없어요. 남은 충전 등불은 탈퇴 전에 환불을 요청해 주세요."] },
    { h: "제5조 (서비스 이용)", p: ["작품은 무료 회차, 기다리면 무료 회차, 등불 회차, 선공개 회차로 나뉘고, 각 회차의 조건은 작품 화면에 표시해요.", "등불로 연 회차는 서비스가 유지되는 동안 계속 볼 수 있어요. 기다리면 무료로 연 회차도 계속 볼 수 있어요.", "대여권으로 연 회차는 연 때부터 24시간 동안 볼 수 있고, 그 뒤에는 다시 잠겨요. 대여권으로 여는 작품은 등불로 소장할 수 없고, 작품 화면에 표시해요. 쓰지 않은 대여권은 기한 없이 남아요.", "작품마다 이용 가능한 나이(전체, 12세, 15세, 19세)를 표시해요. 19세 작품은 본인 확인으로 성인임을 확인한 회원만 볼 수 있어요."] },
    { h: "제6조 (등불과 결제)", p: ["등불은 NORIVA 앱에서 앱스토어(App Store, Google Play) 결제로, 웹에서 판매 대행사 Creem(제7조) 결제로 충전해요. 웹 결제는 미국 달러(USD)로 이루어져요. 결제 금액과 받는 등불은 결제 전에 화면에 보여드려요.", "보너스 등불을 먼저 쓰고, 그다음 충전 등불을 써요.", "보너스 등불은 받은 날부터 정해진 기간이 지나면 소멸할 수 있고, 기간은 받을 때 알려요. 충전 등불은 마지막 사용일부터 5년이 지나면 소멸해요.", "앱이나 웹에서 충전한 등불은 같은 계정이면 어디서나 쓸 수 있어요."] },
    { h: "제7조 (패스 정기결제)", p: ["패스는 정한 날마다 자동으로 결제돼요. 무료 체험이 끝나고 유료로 바뀌거나 요금이 오를 때는, 전자상거래법이 정한 기한 안에 바뀌는 날짜와 금액, 해지 방법을 미리 알리고 동의를 받아요.", "회원은 언제든지 해지할 수 있고, 해지해도 이미 결제한 기간이 끝날 때까지 계속 볼 수 있어요.", "웹에서 결제하는 패스와 등불은 Armitage Labs OÜ(서비스 이름 Creem, 이하 'Creem')가 판매 대행사(Merchant of Record)로 판매하고 결제·영수증·세금 처리를 맡아요. 이 결제에는 Creem의 구매자 약관도 함께 적용돼요. 앱에서 결제하는 패스는 앱스토어 약관을 따라요."] },
    { h: "제8조 (청약철회와 환불)", p: ["환불은 '환불 규정'을 따라요.", "회차를 열기 전에 '열면 바로 이용이 시작돼 청약철회가 제한된다'는 사실을 화면에 알려요."] },
    { h: "제9조 (미성년자의 결제)", p: ["만 19세 미만 회원이 법정대리인의 동의 없이 결제한 경우, 회원 본인이나 법정대리인은 그 결제를 취소할 수 있어요 (민법 제5조). 다만 법정대리인이 쓰도록 허락한 용돈 범위 안의 결제처럼 법에서 정한 경우는 취소가 제한될 수 있어요."] },
    { h: "제10조 (저작권)", p: ["서비스의 작품과 화면에 관한 권리는 회사에 있어요. 자세한 내용과 무단 이용 시 책임은 '저작권 안내'를 따라요."] },
    { h: "제11조 (회원의 의무와 이용 제한)", p: ["회원은 계정을 다른 사람과 나눠 쓰거나, 유료 회차를 무단으로 공유하거나, 자동 프로그램으로 서비스를 이용하거나, 서비스 운영을 방해해서는 안 돼요.", "어기면 회사는 '운영정책'에 따라 이용을 제한하고 손해배상을 청구할 수 있어요."] },
    { h: "제12조 (광고성 정보)", p: ["회사는 회원이 따로 동의한 경우에만 이벤트·혜택 같은 광고성 정보를 보내요. 동의는 '내 정보 > 알림 설정'에서 언제든지 철회할 수 있어요."] },
    { h: "제13조 (책임의 제한)", p: ["회사는 천재지변, 통신 장애처럼 회사가 막을 수 없는 사유로 서비스를 제공하지 못한 경우 책임을 지지 않아요. 다만 회사의 고의나 과실이 있으면 책임을 져요."] },
    { h: "제14조 (분쟁 해결)", p: ["이 약관은 대한민국 법을 따르고, 분쟁은 민사소송법에 따른 관할 법원에서 해결해요. 회원은 한국소비자원이나 콘텐츠분쟁조정위원회에 분쟁 조정을 신청할 수도 있어요."] },
    { h: "부칙", p: ["이 약관은 서비스 정식 공개일부터 시행해요."] },
  ],
};

const termsEn: LegalDoc = {
  title: "Terms of Service",
  sections: [
    { h: "1. Purpose", p: [`These terms set out how you may use NORIVA, the webtoon and web novel service (web and app) provided by ${COMPANY_EN} ("the Company"), and the rights and duties of the Company and members.`] },
    { h: "2. Definitions", p: ["A \"member\" is a person who agreed to these terms and signed up with a social account.", "\"Lanterns\" are the in-service currency used to open paid episodes. \"Purchased lanterns\" are bought with money; \"bonus lanterns\" are given in events.", "A \"rental ticket\" is bought with lanterns and opens one paid episode for 24 hours.", "\"Pass\" is a monthly subscription to read all published episodes. We will announce when and on what terms the Pass is sold."] },
    { h: "3. Effect and changes", p: ["These terms take effect when posted in the service. We announce changes at least 7 days before they apply (30 days if they are unfavorable to you).", "For unfavorable changes we ask for your consent again when you log in. If you do not agree, you may delete your account."] },
    { h: "4. Sign-up and account deletion", p: ["You must be 14 or older to sign up, and you must agree to these terms and to the collection and use of personal information.", "You can delete your account anytime in Me > Account. Deleting it removes your saved series, reading history, remaining lanterns and owned episodes for good. Please request a refund of unused purchased lanterns before deleting."] },
    { h: "5. Using the service", p: ["Episodes are free, wait-for-free, lantern, or early access. Each episode's terms are shown on the series page.", "Episodes you open with lanterns or wait-for-free stay available as long as the service runs.", "Episodes opened with a rental ticket stay open for 24 hours from opening and then lock again. Rental series cannot be bought to keep, and this is shown on the series page. Unused tickets do not expire.", "Each series shows an age rating (All, 12+, 15+, 19+). 19+ series are only available to members verified as adults."] },
    { h: "6. Lanterns and payment", p: ["Lanterns are bought in the NORIVA app through App Store or Google Play, or on the web through our reseller Creem (section 7). Web payments are in US dollars (USD). The price and lanterns are shown before you pay.", "Bonus lanterns are used first, then purchased lanterns.", "Bonus lanterns may expire after a period we tell you when you receive them. Purchased lanterns expire 5 years after their last use.", "Lanterns bought in the app or on the web can be used anywhere with the same account."] },
    { h: "7. Pass subscription", p: ["The Pass renews automatically. Before a free trial turns paid or the price goes up, we tell you the date, amount and how to cancel, and ask for your consent, as required by law.", "You can cancel anytime and keep reading until the paid period ends.", "Passes and lanterns bought on the web are sold by Armitage Labs OÜ (trading as Creem, \"Creem\") as Merchant of Record, which handles payment, receipts and tax. Creem's buyer terms also apply to those purchases. A Pass bought in the app follows the app store's terms."] },
    { h: "8. Withdrawal and refunds", p: ["Refunds follow the Refund Policy.", "Before you open an episode we tell you that opening it starts the use and limits withdrawal."] },
    { h: "9. Payments by minors", p: ["If a member under 19 pays without a legal guardian's consent, the member or the guardian may cancel the payment, except in cases the law allows, such as spending within an allowance the guardian permitted."] },
    { h: "10. Copyright", p: ["Rights to the series and the service belong to the Company. See the Copyright notice for details."] },
    { h: "11. Member duties and restrictions", p: ["You may not share your account, share paid episodes without permission, use automated programs, or disrupt the service.", "If you do, we may restrict your use under the Operating Policy and claim damages."] },
    { h: "12. Marketing messages", p: ["We send event and offer messages only if you agreed to them separately. You can withdraw anytime in Me > Notification settings."] },
    { h: "13. Limitation of liability", p: ["We are not liable when we cannot provide the service for reasons beyond our control, such as natural disasters or network outages, unless we acted intentionally or negligently."] },
    { h: "14. Disputes", p: ["These terms are governed by the laws of the Republic of Korea. Disputes go to the competent court under the Civil Procedure Act. You may also apply for mediation to the Korea Consumer Agency or the Content Dispute Resolution Committee.", "If this English version and the Korean version differ, the Korean version governs."] },
    { h: "Effective date", p: ["These terms apply from the official launch date of the service."] },
  ],
};

const privacyKo: LegalDoc = {
  title: "개인정보 처리방침",
  sections: [
    { h: "1. 모으는 정보", p: ["· 가입(필수): 소셜 로그인 제공자(카카오, 네이버, Google, Apple)가 주는 회원 번호, 이메일(제공에 동의한 경우), 닉네임, 가입 동의 기록", "· 이용: 읽은 회차와 위치, 관심 작품, 회차 반응, 등불·결제 기록, 접속 기록", "· 결제: 앱은 스토어 거래 번호와 상품 정보, 웹은 판매 대행사(Creem)의 결제·구독 번호, 결제 수단 종류, 금액, 통화. 카드 번호 같은 결제 정보는 회사가 받지 않아요.", "· 광고성 정보 수신(선택): 동의 여부와 동의·철회 일시, 앱 알림을 받기 위한 기기 알림 토큰(앱 출시 후)"] },
    { h: "2. 쓰는 목적", p: ["회원 확인, 이어 보기와 내 서재, 유료 회차 제공과 결제·환불, 부정 이용 방지, 고객 문의 응대, 서비스 개선과 통계", "광고성 정보 수신에 동의한 경우에만 이벤트·혜택 안내"] },
    { h: "3. 보관 기간", p: ["탈퇴하면 바로 지워요. 다만 법에 따라 보관해야 하는 기록은 그 기간 동안 따로 보관해요.", "· 대금 결제와 재화 공급 기록: 5년 (전자상거래법)", "· 계약 또는 청약철회 기록: 5년 (전자상거래법)", "· 소비자 불만과 분쟁 처리 기록: 3년 (전자상거래법)", "· 접속 기록: 3개월 (통신비밀보호법)"] },
    { h: "4. 다른 곳에 맡기는 일 (처리 위탁)", p: ["· Amazon Web Services, Inc.: 서버와 데이터 보관 (서울 리전)", "· Armitage Labs OÜ (Creem, 에스토니아): 웹 패스·등불 판매 대행, 결제·환불·영수증·세금 처리. 결제할 때 이메일, 국가, 결제 정보를 Creem이 직접 받아요 (국외 이전: 결제 시점에 에스토니아 등 Creem의 처리 국가로 전송)", "· Apple Inc., Google LLC: 앱 결제, 앱 알림 발송", "· 카카오, 네이버, Google, Apple: 로그인 확인", "맡긴 곳이 바뀌면 이 방침에서 바로 알려요."] },
    { h: "5. 국외 이전", p: ["앱 결제를 하면 결제 확인을 위해 거래 번호와 상품 정보가 Apple Inc.(미국)와 Google LLC(미국)로 결제 시점에 네트워크로 전송돼요. 앱 알림을 켜면 알림 토큰과 알림 내용이 같은 회사로 전송돼요. 보관 기간은 각 회사의 방침을 따라요. 앱 결제나 앱 알림을 쓰지 않으면 이전되지 않아요. 이전을 원하지 않으면 앱 알림을 끄고 웹 결제를 이용하면 돼요.", "서버와 데이터는 Amazon Web Services의 서울 리전(대한민국)에 보관해요."] },
    { h: "6. 제3자 제공", p: ["법에 정해진 경우를 빼고 회원 동의 없이 개인정보를 다른 곳에 주지 않아요."] },
    { h: "7. 파기", p: ["보관 기간이 끝나거나 탈퇴하면 지체 없이 지워요. 전자 파일은 다시 살릴 수 없는 방법으로 지우고, 법에 따라 보관하는 기록은 다른 정보와 분리해서 보관한 뒤 기간이 끝나면 지워요."] },
    { h: "8. 회원의 권리", p: ["회원은 언제든지 자기 정보를 보고, 고치고, 지우거나 처리를 멈추도록 요청할 수 있어요. '내 정보'에서 직접 하거나 고객센터로 요청해 주세요. 회사는 10일 안에 처리 결과를 알려요.", "광고성 정보 수신 동의는 '내 정보 > 알림 설정'에서 언제든지 철회할 수 있어요.", "NORIVA는 만 14세 미만은 가입할 수 없어요."] },
    { h: "9. 쿠키", p: ["로그인 유지와 언어 설정을 위해 쿠키를 써요. 광고 추적 쿠키는 쓰지 않아요. 브라우저 설정에서 쿠키를 막을 수 있지만, 그러면 로그인이 유지되지 않아요."] },
    { h: "10. 안전하게 지키는 방법", p: ["전송 구간 암호화(HTTPS), 데이터베이스 외부 접근 차단, 비밀 값 별도 보관, 관리자 2단계 인증, 접근 기록 보관"] },
    { h: "11. 개인정보 보호책임자", p: ["성명: 서진호 (대표이사). 연락처는 사업자 정보 화면과 고객센터의 이메일·전화로 문의해 주세요."] },
    { h: "12. 권익 침해 구제", p: ["개인정보 침해에 대한 상담이나 분쟁 조정은 아래 기관에 요청할 수 있어요.", "· 개인정보분쟁조정위원회: 1833-6972 (kopico.go.kr)", "· 개인정보침해신고센터: 118 (privacy.kisa.or.kr)", "· 대검찰청: 1301 (spo.go.kr)", "· 경찰청: 182 (ecrm.police.go.kr)"] },
    { h: "13. 방침의 변경", p: ["이 방침은 서비스 정식 공개일부터 시행해요. 바뀌면 시행 7일 전부터 서비스 화면에 알려요."] },
  ],
};

const privacyEn: LegalDoc = {
  title: "Privacy Policy",
  sections: [
    { h: "1. What we collect", p: ["· Sign-up (required): the member ID, email (if you share it) and nickname from your login provider (Kakao, Naver, Google, Apple), and your consent records", "· Use: episodes read and your place, saved series, reactions, lantern and payment records, access logs", "· Payment: in the app, the store transaction ID and product; on the web, the payment or subscription ID, method type, amount and currency from our reseller (Creem). We never receive card numbers.", "· Marketing (optional): whether and when you agreed or withdrew, and your device notification token (after the app launches)"] },
    { h: "2. Why we use it", p: ["To identify you, continue reading and keep your library, provide paid episodes, process payments and refunds, prevent fraud, answer inquiries, and improve the service", "To send events and offers only if you agreed"] },
    { h: "3. How long we keep it", p: ["We delete your data when you delete your account, except records the law requires us to keep, which are stored separately:", "· Payment and supply records: 5 years (E-Commerce Act)", "· Contract and withdrawal records: 5 years (E-Commerce Act)", "· Complaint and dispute records: 3 years (E-Commerce Act)", "· Access logs: 3 months (Protection of Communications Secrets Act)"] },
    { h: "4. Processors", p: ["· Amazon Web Services, Inc.: servers and storage (Seoul region)", "· Armitage Labs OÜ (Creem, Estonia): reseller for web Pass and lantern purchases, handling payment, refunds, receipts and tax. Creem collects your email, country and payment details directly at checkout (transferred to Estonia and Creem's processing locations at that time)", "· Apple Inc., Google LLC: in-app payments and app notifications", "· Kakao, Naver, Google, Apple: login", "We update this policy when processors change."] },
    { h: "5. Transfers abroad", p: ["When you pay in the app, the transaction ID and product are sent to Apple Inc. (USA) or Google LLC (USA) at the time of payment. If you turn on app notifications, your notification token and messages are sent to the same companies. They keep data under their own policies. To avoid this, turn off app notifications and pay on the web.", "Our servers and data are in the Amazon Web Services Seoul region (Republic of Korea)."] },
    { h: "6. Sharing", p: ["We do not give your personal information to others without your consent, except as required by law."] },
    { h: "7. Deletion", p: ["We delete data without delay when the retention period ends or you delete your account, in a way that cannot be recovered."] },
    { h: "8. Your rights", p: ["You can view, correct, delete or stop the processing of your data anytime in Me or by contacting Help. We respond within 10 days.", "You can withdraw marketing consent anytime in Me > Notification settings.", "Children under 14 cannot sign up."] },
    { h: "9. Cookies", p: ["We use cookies to keep you logged in and remember your language. We do not use ad-tracking cookies."] },
    { h: "10. Security", p: ["HTTPS encryption, no outside access to our database, separately stored secrets, two-factor login for administrators, and access logs"] },
    { h: "11. Privacy officer", p: ["Jin ho Seo (CEO). Contact us through the email and phone on the Business information and Help pages."] },
    { h: "12. Remedies", p: ["For privacy complaints you may contact the Personal Information Dispute Mediation Committee (kopico.go.kr) or the Korea Internet & Security Agency's Privacy Center (privacy.kisa.or.kr).", "If this English version and the Korean version differ, the Korean version governs."] },
    { h: "13. Changes", p: ["This policy applies from the official launch date. We announce changes at least 7 days in advance."] },
  ],
};

const refundKo: LegalDoc = {
  title: "환불 규정",
  sections: [
    { h: "1. 등불 환불", p: ["충전한 날부터 7일 안에, 하나도 쓰지 않은 충전 등불은 전액 환불받을 수 있어요.", "7일이 지났거나 일부를 쓴 경우에는 남은 충전 등불을 환불받을 수 있어요. 이때 남은 금액의 10%(10%가 1,000원보다 적으면 1,000원)를 수수료로 빼고 돌려드려요. 남은 금액이 수수료보다 적으면 환불되지 않아요.", "보너스 등불은 환불되지 않아요. 환불하는 충전 묶음에 딸려 받은 보너스 등불은 함께 회수해요.", "회사 잘못으로 등불을 쓰지 못하게 된 경우에는 수수료 없이 전액 돌려드려요.", "웹에서 Creem으로 충전한 등불은 고객센터나 Creem 영수증 메일의 안내로 환불을 요청할 수 있어요. 환불은 Creem이 결제한 수단과 통화(USD)로 돌려드리고, 환불되면 그 결제로 받은 등불을 회수해요."] },
    { h: "2. 회차", p: ["등불로 연 회차는 열자마자 이용이 시작돼서 청약철회가 제한돼요 (전자상거래법 제17조 제2항). 이 사실은 회차를 열기 전에 알려드려요.", "회차 파일에 문제가 있어 볼 수 없으면 쓴 등불을 돌려드려요.", "대여권은 산 날부터 7일 안에, 함께 산 묶음을 하나도 쓰지 않았으면 구매를 취소하고 쓴 등불을 그대로 돌려받을 수 있어요. 대여권으로 회차를 열면 바로 이용이 시작돼서 그 대여권은 돌려드리지 않아요."] },
    { h: "3. 패스", p: ["패스는 언제든지 해지할 수 있고, 해지해도 이미 낸 기간이 끝날 때까지 계속 볼 수 있어요.", "결제 후 7일 안에 한 번도 쓰지 않았다면 전액 환불받을 수 있어요.", "웹에서 결제한 패스(Creem)는 고객센터나 Creem 영수증 메일의 안내로 환불을 요청할 수 있어요. 환불은 Creem이 결제한 수단으로 돌려드려요. 앱에서 결제한 패스는 App Store나 Google Play에 환불을 요청해요."] },
    { h: "4. 앱스토어 결제", p: ["App Store, Google Play에서 결제한 경우 환불은 각 스토어에 요청해야 하고, 절차는 스토어의 정책을 따라요. 스토어에서 환불되면 그 결제로 받은 등불을 회수해요. 이미 쓴 등불이 있으면 남은 등불만 회수해요."] },
    { h: "5. 신청 방법", p: ["고객센터로 회원 닉네임, 결제 일시, 결제 수단을 알려 주세요. 영업일 기준 3일 안에 답변드려요."] },
  ],
};

const refundEn: LegalDoc = {
  title: "Refund Policy",
  sections: [
    { h: "1. Lantern refunds", p: ["Purchased lanterns that are completely unused can be fully refunded within 7 days of purchase.", "After 7 days, or if some were used, remaining purchased lanterns can be refunded minus a 10% fee (at least KRW 1,000). If the remainder is less than the fee, no refund is made.", "Bonus lanterns are not refundable. Bonus lanterns that came with a refunded bundle are taken back.", "If you could not use lanterns because of our fault, we refund in full without a fee.", "For lanterns bought on the web through Creem, request a refund through Help or the link in your Creem receipt email. Creem refunds to your payment method in USD, and we take back the lanterns from that purchase."] },
    { h: "2. Episodes", p: ["An episode opened with lanterns starts being used immediately, so withdrawal is limited (Article 17(2), E-Commerce Act). We tell you this before you open it.", "If an episode cannot be viewed because of a file problem, we return the lanterns.", "Within 7 days of purchase, if no ticket from the same bundle has been used, you can cancel a rental ticket purchase and get the same lanterns back. Opening an episode starts the use of the ticket, so that ticket is not returned."] },
    { h: "3. Pass", p: ["You can cancel the Pass anytime and keep reading until the paid period ends.", "If you have not used it at all within 7 days of payment, you get a full refund.", "For a Pass bought on the web (Creem), request a refund through Help or the link in your Creem receipt email; Creem refunds it to your payment method. For a Pass bought in the app, ask App Store or Google Play."] },
    { h: "4. App store payments", p: ["Refunds for App Store or Google Play purchases must be requested from the store and follow its policy. When the store refunds, we take back the lanterns from that purchase, or the remaining lanterns if some were used."] },
    { h: "5. How to request", p: ["Send Help your nickname, payment date and method. We reply within 3 business days.", "If this English version and the Korean version differ, the Korean version governs."] },
  ],
};

const youthKo: LegalDoc = {
  title: "청소년 보호정책",
  sections: [
    { h: "1. 기본 원칙", p: [`${C}(이하 '회사')는 청소년이 유해한 정보에 노출되지 않고 안전하게 서비스를 이용할 수 있도록 「청소년 보호법」과 「정보통신망 이용촉진 및 정보보호 등에 관한 법률」에 따라 이 정책을 정해요.`] },
    { h: "2. 연령 등급", p: ["모든 작품에 이용 가능한 나이(전체, 12세, 15세, 19세)를 정해서 작품 화면에 표시해요. 등급은 웹툰 업계 자율규제 기준에 따라 폭력성, 선정성, 언어, 약물 등의 표현 수준으로 정해요.", "19세 작품은 청소년유해매체물 표시를 하고, 본인 확인으로 만 19세 이상임을 확인한 회원만 볼 수 있게 해요. 본인 확인 기록은 법에서 정한 기간만 보관해요."] },
    { h: "3. 유해 정보 차단과 관리", p: ["작품은 공개 전에 회사가 연령 등급과 표현을 검수해요.", "청소년에게 유해한 광고는 싣지 않아요.", "유해 정보를 발견하면 고객센터로 알려 주세요. 확인 후 바로 비공개 처리하고 결과를 알려드려요."] },
    { h: "4. 미성년자의 결제", p: ["만 19세 미만 회원이 법정대리인의 동의 없이 결제한 경우 취소할 수 있어요. 자세한 내용은 이용약관 제9조를 따라요."] },
    { h: "5. 교육과 상담", p: ["회사는 작품 검수와 고객 응대를 맡는 사람에게 청소년 보호 관련 법령과 기준을 알리고, 청소년 유해 정보 관련 문의와 신고를 우선 처리해요."] },
    { h: "6. 청소년 보호책임자", p: ["성명: 서진호 (대표이사)", "연락처는 사업자 정보 화면과 고객센터의 이메일·전화로 문의해 주세요.", "청소년 유해 정보 신고와 상담은 방송통신심의위원회(1377, kocsc.or.kr)에도 할 수 있어요."] },
    { h: "부칙", p: ["이 정책은 서비스 정식 공개일부터 시행해요."] },
  ],
};

const youthEn: LegalDoc = {
  title: "Youth Protection Policy",
  sections: [
    { h: "1. Principle", p: [`${COMPANY_EN} ("the Company") sets this policy under Korea's Youth Protection Act and Information and Communications Network Act so young readers can use the service safely.`] },
    { h: "2. Age ratings", p: ["Every series has an age rating (All, 12+, 15+, 19+) shown on its page, set by the webtoon industry's self-regulation standards for violence, sexual content, language and drugs.", "19+ series are marked as harmful to minors and are only available to members verified as 19 or older. Verification records are kept only as long as the law requires."] },
    { h: "3. Blocking harmful content", p: ["We review the rating and content of every series before it is published.", "We do not run ads harmful to minors.", "If you find harmful content, contact Help. We hide it right after checking and let you know."] },
    { h: "4. Payments by minors", p: ["Payments by members under 19 without a guardian's consent can be canceled. See section 9 of the Terms of Service."] },
    { h: "5. Training", p: ["We inform staff who review series and answer inquiries about youth protection laws, and handle reports about harmful content first."] },
    { h: "6. Youth protection officer", p: ["Jin ho Seo (CEO). Contact us through the email and phone on the Business information and Help pages.", "If this English version and the Korean version differ, the Korean version governs."] },
  ],
};

const operationsKo: LegalDoc = {
  title: "운영정책",
  sections: [
    { h: "1. 목적", p: ["이 정책은 이용약관 제11조에 따라 모든 회원이 공정하고 안전하게 서비스를 쓰도록, 금지하는 행위와 이용 제한 기준을 정해요."] },
    { h: "2. 금지하는 행위", p: ["· 계정을 사고팔거나 다른 사람과 나눠 쓰는 행위", "· 유료 회차를 캡처·녹화해서 올리거나 공유하는 행위", "· 자동 프로그램(매크로, 크롤러)으로 회차를 열거나 내려받는 행위", "· 결제 수단을 도용하거나, 결제 후 부당하게 환불을 받거나, 서비스 오류를 악용해 등불을 얻는 행위", "· 다른 사람의 개인정보를 모으거나 회사·운영자를 사칭하는 행위", "· 서비스에 과도한 부하를 주거나 보안을 우회하려는 행위", "· 앞으로 댓글처럼 회원이 글을 쓰는 기능이 생기면, 욕설·혐오·음란·광고·도배·개인정보 노출 글"] },
    { h: "3. 이용 제한", p: ["위반의 정도와 횟수에 따라 아래처럼 제한해요. 결제 도용, 불법 유출처럼 피해가 큰 경우는 바로 영구 제한할 수 있어요.", "· 1차: 경고와 해당 내용 삭제", "· 2차: 7일 이용 제한", "· 3차: 30일 이용 제한", "· 4차 이상 또는 중대한 위반: 영구 이용 제한(계정 해지)", "부당하게 얻은 등불과 회차는 회수하고, 손해가 생기면 배상을 청구할 수 있어요."] },
    { h: "4. 알림과 이의 신청", p: ["이용을 제한할 때는 이유와 기간을 이메일이나 서비스 화면으로 알려요.", "제한에 이의가 있으면 알림을 받은 날부터 7일 안에 고객센터로 신청해 주세요. 회사는 다시 확인한 뒤 결과를 알려드려요."] },
    { h: "5. 신고", p: ["불법 공유나 금지 행위를 발견하면 고객센터로 알려 주세요. 신고한 사람의 정보는 공개하지 않아요."] },
    { h: "부칙", p: ["이 정책은 서비스 정식 공개일부터 시행해요."] },
  ],
};

const operationsEn: LegalDoc = {
  title: "Operating Policy",
  sections: [
    { h: "1. Purpose", p: ["Under section 11 of the Terms of Service, this policy sets out prohibited conduct and how we restrict accounts, so everyone can use the service fairly and safely."] },
    { h: "2. Prohibited conduct", p: ["· Buying, selling or sharing accounts", "· Capturing, recording, posting or sharing paid episodes", "· Opening or downloading episodes with automated programs (macros, crawlers)", "· Using stolen payment methods, obtaining improper refunds, or exploiting bugs to get lanterns", "· Collecting others' personal information or impersonating the Company or staff", "· Overloading the service or trying to bypass security", "· Once member posting such as comments exists: abusive, hateful, obscene, spam or personal-information posts"] },
    { h: "3. Restrictions", p: ["Depending on severity and repetition: 1st, a warning and removal; 2nd, 7-day restriction; 3rd, 30-day restriction; 4th or serious violations, permanent restriction (account termination). Serious cases such as payment fraud or leaking paid content may be restricted permanently at once.", "Lanterns and episodes gained improperly are taken back, and we may claim damages."] },
    { h: "4. Notice and appeal", p: ["We tell you the reason and period by email or in the service.", "To appeal, contact Help within 7 days of the notice. We review and tell you the result."] },
    { h: "5. Reports", p: ["Report illegal sharing or prohibited conduct to Help. We do not reveal who reported.", "If this English version and the Korean version differ, the Korean version governs."] },
  ],
};

export const LEGAL: Record<LegalKey, { ko: LegalDoc; en: LegalDoc }> = {
  terms: { ko: termsKo, en: termsEn },
  privacy: { ko: privacyKo, en: privacyEn },
  refund: { ko: refundKo, en: refundEn },
  youth: { ko: youthKo, en: youthEn },
  operations: { ko: operationsKo, en: operationsEn },
  copyright: { ko: copyrightKo, en: copyrightEn },
};

export function legalReviewed() {
  return process.env.LEGAL_REVIEWED === "1";
}
