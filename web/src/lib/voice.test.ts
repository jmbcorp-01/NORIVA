import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { analysisVocab, avoidedWords, cleanVocab, vocabOf, voiceSummary } from "./voice";
import { analyzeText, bubbleCap, cleanVoice, findWords, glossaryFor, levelWarning, recommendLevel, splitGloss, splitGlossOnce, voiceOf } from "./voice";

const HARD =
  "# 1화\n\n삼경이 지나자 망자의 혼백이 서낭당 금줄 너머로 스며들었고, 강신무는 명두를 들어 역신의 기척을 가늠하며 진오귀굿의 공수를 기다렸다. 괴이한 일이었다.\n\n* * *\n\n“영험한 무녀라더니.” 박수무당이 웃었다! 漢字 두 字.";

describe("문체·난이도", () => {
  it("작업기와 같은 기준표 파일을 써요", () => {
    const web = readFileSync(resolve(__dirname, "voice-data.json"), "utf8");
    const worker = readFileSync(resolve(__dirname, "../../../worker/noriva_worker/voice_data.json"), "utf8");
    expect(web).toBe(worker);
  });

  it("작업기 voice.analyze와 같은 값을 내요", () => {
    // worker/tests: analyze(HARD, 2)의 결과를 그대로 옮겨 둔 값
    const a = analyzeText(HARD, 2);
    expect({ score: a.score, level: a.level, status: a.status, sentences: a.sentences, avg: a.avg_sentence, long: a.long_sentences, hanja: a.hanja_chars }).toEqual({
      score: 3.6,
      level: 4,
      status: "hard",
      sentences: 5,
      avg: 22,
      long: 1,
      hanja: 3,
    });
    expect(a.hard_words.map((w) => w.word)).toEqual(["진오귀굿", "강신무", "명두", "역신", "삼경", "서낭당", "금줄", "혼백", "망자", "영험하다", "괴이하다", "박수무당", "무녀", "기척"]);
    const easy = analyzeText('# 1화\n\n비가 왔다. 문이 열렸다. "누구야?" 수로가 물었다.', 2);
    expect([easy.score, easy.status, easy.sentences, easy.avg_sentence]).toEqual([1, "easy", 4, 6.3]);
  });

  it("긴 말부터 찾고 활용형도 세요", () => {
    const hits = Object.fromEntries(findWords("박수무당이 괴이한 소리를 들었다. 괴이했다.").map((w) => [w.word, w.count]));
    expect(hits["박수무당"]).toBe(1);
    expect(hits["괴이하다"]).toBe(2);
  });

  it("연령 등급과 난이도를 이어 추천해요", () => {
    expect(recommendLevel("all")).toBe(2);
    expect(recommendLevel("15")).toBe(3);
    expect(levelWarning("all", 5)).toContain("2단계");
    expect(levelWarning("15", 4)).toBeNull();
  });

  it("말풍선 글자 수는 대사·내레이션 난이도를 따라요", () => {
    const v = voiceOf({ tone: "", ageRating: "12", audience: "", memo: "", voice: { style: "plain", level: 2, parts: { narration: { level: 4 } } } })!;
    expect(bubbleCap(v, "dialogue")).toBe(25);
    expect(bubbleCap(v, "narration")).toBe(60);
  });

  it("저장할 때 모르는 값은 버려요", () => {
    const v = cleanVoice({
      style: "weird" as never,
      level: 9,
      artTone: { on: true, map: { eerie: "dark_eerie", nope: "bright", sad: "bogus" } },
      speech: [{ name: " 수로 ", politeness: "casual", dialect: "", archaic: false, tics: "", sample: "" }, { name: "", politeness: "", dialect: "", archaic: false, tics: "", sample: "" }],
      glossary: [{ term: "소금 고리", meaning: "귀신을 막는 소금 원" }, { term: "빈 뜻", meaning: "" }],
    });
    expect(v.style).toBe("");
    expect(v.level).toBe(5);
    expect(v.artTone).toEqual({ on: true, map: { eerie: "dark_eerie" } });
    expect(v.speech?.map((c) => c.name)).toEqual(["수로"]);
    expect(v.glossary).toHaveLength(1);
  });

  it("독자 어휘 풀이: 작품 용어와 어려운 말만, 긴 말부터", () => {
    const text = "박수무당이 소금 고리 앞에서 부적을 태웠다.";
    const g = glossaryFor(text, [{ term: "소금 고리", meaning: "귀신을 막는 소금 원" }]);
    expect(g.map((x) => x.term)).toEqual(["소금 고리", "박수무당"]); // 부적은 2단계라 풀지 않아요
    const pieces = splitGloss(text, g);
    expect(pieces.map((p) => p.t).join("")).toBe(text);
    expect(pieces.filter((p) => p.g).map((p) => p.t)).toEqual(["박수무당", "소금 고리"]);
  });

  it("웹소설 한 화에서 같은 말은 처음 나올 때만 밑줄", () => {
    const paras = ["포도청 군사가 왔다.", "무진은 포도청으로 갔다. 검계라 했다.", "검계와 포도청."];
    const g = glossaryFor(paras.join("\n"), [{ term: "검계", meaning: "비밀 무리" }, { term: "포도청", meaning: "도둑을 잡던 관청" }]);
    const out = splitGlossOnce(paras, g);
    expect(out.map((ps) => ps.map((p) => p.t).join(""))).toEqual(paras);
    expect(out.map((ps) => ps.filter((p) => p.g).map((p) => p.t))).toEqual([["포도청"], ["검계"], []]);
  });

  it("다른 말 속에 숨은 글자에는 풀이를 붙이지 않아요 (할매 이사 5화 '쎄빠지게')", () => {
    const own = [{ term: "지게", meaning: "짐을 지는 도구" }, { term: "조등", meaning: "초상집 등" }];
    const text = "김은 이래 쎄빠지게 나는데. 뚫어지게 봤다. 전조등이 켜졌다. 자기소개를 했다. 달수의 목소리.";
    expect(glossaryFor(text, own)).toEqual([]);
    const both = "늘어지게 하품하고 지게를 졌다.";
    const p = splitGlossOnce([both], glossaryFor(both, own))[0];
    expect(p.map((x) => x.t).join("")).toBe(both);
    expect(p.filter((x) => x.g)).toHaveLength(1);
    expect(p[0].t).toBe("늘어지게 하품하고 "); // 앞의 가짜가 '처음 한 번'을 써 버리지 않아요
    // 어미는 붙어 있는 게 원래 모습이에요
    expect(glossaryFor("동헌이 정갈하옵니다.").map((g) => g.term)).toEqual(["하옵니다"]);
    // 직접 적은 합친 말은 돼요
    expect(glossaryFor(text, [...own, { term: "쎄빠지게", meaning: "몹시 힘들게" }]).map((g) => g.term)).toEqual(["쎄빠지게"]);
  });

  it("문체 저장은 자동으로 넣었던 용어 기록을 지켜요", () => {
    const v = cleanVoice({ level: 3, glossaryAutoSeen: ["검계", "", "향도계"] } as never);
    expect(v.glossaryAutoSeen).toEqual(["검계", "향도계"]);
  });

  describe("어휘 세부 조정", () => {
    it("작업기 voice.analyze(vocab)와 같은 값을 내요", () => {
      // worker: analyze(H, 3, vocab_of({level:3, vocab:{level:2, jargon:'keep', simplify:['상념→생각'], keep:['적막']}}))
      const H = "# 1화\n\n상념에 잠긴 그는 처연한 얼굴로 창밖을 응시했다. 삼경이 지나도록 포도청 앞은 적막했고, 불길한 징조처럼 바람이 불었다. 상념이 길었다.";
      const v = vocabOf({ level: 3, vocab: { level: 2, jargon: "keep", simplify: [{ word: "상념", easy: "생각" }], keep: ["적막"] } });
      const a = analyzeText(H, 3, v);
      expect([a.score, a.status, a.goal, a.vocab_target, a.sentence_score, a.vocab_score, a.vocab_status]).toEqual([3.3, "hard", 2.5, 2, 1.6, 5, "hard"]);
      expect(a.hard_words.map((w) => [w.word, w.count])).toEqual([
        ["상념", 2],
        ["처연하다", 1],
        ["징조", 1],
        ["응시하다", 1],
      ]);
    });

    it("정하지 않은 작품은 예전과 같아요", () => {
      expect(analysisVocab({ level: 3 })).toBeNull();
      expect(analysisVocab({ level: 3, vocab: { level: 3 } })).toBeNull();
      expect(analyzeText("# 1화\n\n괴이한 일이었다.", 3).goal).toBeUndefined();
      expect(cleanVocab({})).toBeUndefined();
    });

    it("문장 3단계, 어휘 2단계: 3단계 말도 어려운 말로 잡고 목표는 가운데", () => {
      const v = analysisVocab({ level: 3, vocab: { level: 2 } })!;
      expect(v.level).toBe(2);
      const a = analyzeText("# 1화\n\n불길한 징조였다. 그는 문을 열고 들어가 오래도록 창밖을 바라보았다.", 3, v);
      expect(a.goal).toBe(2.5);
      expect(a.vocab_target).toBe(2);
      expect(a.hard_words.map((w) => w.word)).toContain("징조");
      expect(analyzeText("# 1화\n\n불길한 징조였다.", 3).hard_words.map((w) => w.word)).not.toContain("징조");
      expect(voiceSummary({ style: "", level: 3, vocab: { level: 2 } })).toBe("작품 톤 · 3단계 · 일반 성인 · 어휘 2단계");
    });

    it("종류마다: 한자어는 더 쉽게, 고어는 그대로 (작업기와 같은 결과)", () => {
      const v = vocabOf({ level: 3, vocab: { hanja: "easy", jargon: "keep" } })!;
      expect(v.caps.hanja).toBe(2);
      expect(v.caps.archaic).toBe(5);
      const a = analyzeText("# 1화\n\n삼경에 포도청 앞에서 불길한 징조를 보았다.", 3, v);
      expect(a.hard_words.map((w) => w.word)).toEqual(["징조"]);
      expect(avoidedWords(v).some((w) => w.word === "삼경")).toBe(false);
    });

    it("대표 단어 목록: 바꿀 말은 잡고, 바꾸지 말 말은 빼요", () => {
      const v = analysisVocab({ level: 3, vocab: { simplify: [{ word: "상념", easy: "생각" }], keep: ["망자"] } })!;
      const a = analyzeText("# 1화\n\n망자는 상념에 잠겼다. 상념이 길었다.", 3, v);
      const words = Object.fromEntries(a.hard_words.map((w) => [w.word, w]));
      expect(words["상념"].count).toBe(2);
      expect(words["망자"]).toBeUndefined();
      expect(a.vocab_status).toBe("hard");
    });

    it("저장: '상념→생각' 줄을 짝으로, 모르는 방식과 중복은 버려요", () => {
      expect(cleanVocab({ level: "2", hanja: "easy", jargon: "weird", simplify: ["상념→생각", "상념→딴생각", "일별"], keep: ["포도청", "포도청", " "] })).toEqual({
        level: 2,
        hanja: "easy",
        simplify: [
          { word: "상념", easy: "생각" },
          { word: "일별", easy: "" },
        ],
        keep: ["포도청"],
      });
      expect(cleanVoice({ style: "", level: 3, vocab: { level: 2 } } as never).vocab).toEqual({ level: 2 });
    });

    it("어휘를 쉽게 정한 작품은 독자 밑줄도 더 쉬운 말까지", () => {
      const text = "주막에 들렀다. 망자가 있었다.";
      expect(glossaryFor(text).map((g) => g.term)).toEqual(["망자"]);
      const easy = vocabOf({ level: 1, vocab: { level: 1 } });
      expect(glossaryFor(text, [], easy).map((g) => g.term).sort()).toEqual(["망자", "주막"]);
    });
  });
});
