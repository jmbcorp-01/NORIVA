import { splitGloss, type GlossEntry, type Piece } from "@/lib/voice";

/**
 * 어휘 풀이가 있는 말에 점선 밑줄을 긋고 뜻을 data 속성에 담아요.
 * 누르거나 길게 누르면 GlossLayer(클라이언트)가 뜻을 띄워요. 글은 서버에서 그대로 그려 검색·복사에 문제가 없어요.
 */
export function GlossText({ text, gloss, pieces }: { text: string; gloss: GlossEntry[]; pieces?: Piece[] }) {
  if (!gloss.length) return <>{text}</>;
  return (
    <>
      {(pieces ?? splitGloss(text, gloss)).map((p, i) =>
        p.g ? (
          <span
            key={i}
            role="button"
            tabIndex={0}
            data-gloss={p.g.meaning}
            data-term={p.g.term}
            className="cursor-help underline decoration-ink-faint decoration-dotted underline-offset-[0.28em]"
          >
            {p.t}
          </span>
        ) : (
          <span key={i}>{p.t}</span>
        ),
      )}
    </>
  );
}
