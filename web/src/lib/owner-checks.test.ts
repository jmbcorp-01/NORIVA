import { describe, expect, it } from "vitest";
import { answersInstruction, applyOwnerAnswers, splitOwnerChecks } from "./owner-checks";

const NEW = `## 시놉시스
연이는 ...

## 대표 확인
- 질문: 주인공 나이를 17세로 할까요, 19세로 할까요? / 추천: 19세. 3부 과거 시험과 맞아요
- 질문: 도깨비 이름을 '두두리'로 해도 될까요? / 추천: 두두리
`;

describe("대표 확인 읽기", () => {
  it("새 형식에서 질문과 추천을 나눠요", () => {
    const c = splitOwnerChecks(NEW)!;
    expect(c.items).toEqual([
      { question: "주인공 나이를 17세로 할까요, 19세로 할까요?", recommendation: "19세. 3부 과거 시험과 맞아요" },
      { question: "도깨비 이름을 '두두리'로 해도 될까요?", recommendation: "두두리" },
    ]);
  });

  it("예전 결과: '대표자 확인 사항' 굵은 제목, 번호 목록, 추천 없는 질문, 들여 쓴 추천 줄", () => {
    const md = `본문\n\n**대표자 확인 사항**\n1. 2화의 계절이 봄인데 설정 장부는 겨울이에요. 어느 쪽으로 맞출까요?\n2. 호칭을 '오라버니'로 바꿀까요?\n   - AI 추천: 바꾸지 않음\n\n## 다음\n끝`;
    const c = splitOwnerChecks(md)!;
    expect(c.heading).toBe("**대표자 확인 사항**");
    expect(c.items[0]).toEqual({ question: "2화의 계절이 봄인데 설정 장부는 겨울이에요. 어느 쪽으로 맞출까요?", recommendation: "" });
    expect(c.items[1]).toEqual({ question: "호칭을 '오라버니'로 바꿀까요?", recommendation: "바꾸지 않음" });
  });

  it("본문 속 문장이나 항목 없는 제목은 무시해요", () => {
    expect(splitOwnerChecks("대표 확인이 필요한 장면이 있어요.\n- 이건 그냥 목록")).toBeNull();
    expect(splitOwnerChecks("## 대표 확인\n\n## 다음")).toBeNull();
    expect(splitOwnerChecks("## 시놉시스\n내용")).toBeNull();
  });
});

describe("대표 답 넣기", () => {
  it("답한 항목은 대표 결정, 빈 항목은 추천대로로 바꾸고 뒤 글은 그대로 둬요", () => {
    const md = NEW + "\n## 설정 장부\n- 연이 19세";
    const c = splitOwnerChecks(md)!;
    const out = applyOwnerAnswers(md, c, ["17세로 해 주세요", ""]);
    expect(out).toContain("## 대표 확인 (대표가 정함. 위 본문과 다르면 이 결정을 따른다)\n- 주인공 나이를 17세로 할까요, 19세로 할까요? → 대표 결정: 17세로 해 주세요\n- 도깨비 이름을 '두두리'로 해도 될까요? → 추천대로: 두두리");
    expect(out).toContain("## 설정 장부\n- 연이 19세");
    expect(out.startsWith("## 시놉시스\n연이는 ...")).toBe(true);
    expect(out).not.toContain("/ 추천:");
    // 바꾼 결과를 다시 읽어도 깨지지 않아요
    expect(splitOwnerChecks(out)!.items).toHaveLength(2);
  });

  it("다시 생성 지시에는 답한 항목만 넣어요. 답이 없으면 빈 칸", () => {
    const c = splitOwnerChecks(NEW)!;
    const ins = answersInstruction(c, ["17세", ""], "말투는 더 부드럽게");
    expect(ins).toContain("- 질문: 주인공 나이를 17세로 할까요, 19세로 할까요?\n  대표 답: 17세");
    expect(ins).not.toContain("두두리");
    expect(ins).toContain("답하지 않은 질문은 지난 결과의 추천대로");
    expect(ins.endsWith("말투는 더 부드럽게")).toBe(true);
    expect(answersInstruction(c, ["", " "])).toBe("");
  });
});
