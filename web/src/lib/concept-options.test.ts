import { describe, expect, it } from "vitest";
import { chosenMarkdown, splitConcept } from "./concept-options";

const STANDARD = `장르: 로맨스 · 소재: 견우와 직녀

## 기획안 A: 오작교 수선공
중심 질문: 다리를 고치는 남자는 끝내 그녀에게 건너갈 수 있을까?
- 로그라인: 오작교를 고치는 까치 수선공이...

### 세계 규칙
1. 다리는 1년에 한 번만 이어진다

---

## 기획안 B: 은하 우체국
**중심 질문:** 부치지 못한 편지는 누구에게 닿을까?
- 로그라인: ...

## 기획안 C: 칠석의 계약
중심 질문: 계약 연인은 진짜가 될까?
- 로그라인: ...

## 추천안
B안을 추천해요. 편지라는 장치가 두 사람을 자연스럽게 엮어요. A안은 세계 규칙이 무거워요.`;

describe("기획안 나누기", () => {
  it("'## 기획안 A: 제목' 모양을 세 안으로 나눠요", () => {
    const p = splitConcept(STANDARD)!;
    expect(p.options.map((o) => o.key)).toEqual(["A", "B", "C"]);
    expect(p.options[0].title).toBe("오작교 수선공");
    expect(p.options[1].question).toBe("부치지 못한 편지는 누구에게 닿을까?");
    expect(p.intro).toContain("견우와 직녀");
    // 안 안의 작은 제목은 그 안에 남아요
    expect(p.options[0].markdown).toContain("### 세계 규칙");
    // 구분선과 추천안은 안에 섞이지 않아요
    expect(p.options[0].markdown.endsWith("---")).toBe(false);
    expect(p.options[2].markdown).not.toContain("추천");
    expect(p.recommendation).toContain("B안을 추천");
    expect(p.recommended).toBe("B");
  });

  it("고른 안만 남긴 글을 만들어요", () => {
    const p = splitConcept(STANDARD)!;
    const md = chosenMarkdown(p, "C")!;
    expect(md.startsWith("## 기획안 C: 칠석의 계약")).toBe(true);
    expect(md).not.toContain("오작교");
    expect(chosenMarkdown(p, "D")).toBeNull();
  });

  it("'### A안 — 제목', '**1안. 제목**' 같은 다른 모양도 알아봐요", () => {
    const a = splitConcept("# 기획안\n\n### A안 — 「도깨비 시장」\n내용1\n### B안 — 「달빛 서당」\n내용2\n### C안 — 「소금 장수」\n내용3\n\n### 추천\nC안");
    expect(a?.options.map((o) => [o.key, o.title])).toEqual([
      ["A", "도깨비 시장"],
      ["B", "달빛 서당"],
      ["C", "소금 장수"],
    ]);
    expect(a?.recommended).toBe("C");
    expect(a?.options[2].markdown).not.toContain("추천");

    const b = splitConcept("**1안. 호랑이 서방**\n가\n\n**2안. 여우 누이**\n나\n\n**3안. 두꺼비 장군**\n다\n\n**추천안:** 기획안 2가 가장 좋아요.");
    expect(b?.options.map((o) => o.key)).toEqual(["A", "B", "C"]);
    expect(b?.options[0].title).toBe("호랑이 서방");
    expect(b?.recommended).toBe("B");
  });

  it("안 안에서 다른 안을 언급해도 섞이지 않아요", () => {
    const p = splitConcept("## 기획안 A: 하나\n#### B안과 다른 점\n차이\n## 기획안 B: 둘\n둘째\n## 기획안 C: 셋\n셋째")!;
    expect(p.options.map((o) => o.key)).toEqual(["A", "B", "C"]);
    expect(p.options[0].markdown).toContain("B안과 다른 점");
  });

  it("나눌 수 없으면 null이라 예전 화면 그대로예요", () => {
    expect(splitConcept("그냥 긴 글\n## 로그라인\n...")).toBeNull();
    expect(splitConcept("## 기획안 A: 하나뿐\n내용")).toBeNull();
    // '안개', '안전' 같은 말은 안 제목이 아니에요
    expect(splitConcept("## 안개 속 마을\n가\n## 안전한 집\n나")).toBeNull();
  });
});
