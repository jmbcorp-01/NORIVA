"""장르가 작품의 분위기를 정하게 하는 공통 문장.

NORIVA의 뿌리 소재는 구미호, 저승차사, 굿, 원혼처럼 무섭게 읽히기 쉬운 것이 많아요.
장르를 따로 강조하지 않으면 로맨스·코믹을 골라도 이야기가 호러 쪽으로 끌려가요.
그래서 모든 글 단계(기획·스토리·인물·플롯·집필)와 연재 설정 채우기에 '장르가 분위기를 정한다'는 절을 붙이고,
스스로 점검(textcheck)에서도 늘 주요 규칙으로 봐요.

분위기만 막으면 호러 대신 스릴러로 흘러요(2026-12-08 확인). 뿌리 소재를 '이야기의 엔진'으로 쓰라고 하니
로맨스·코믹도 '저주를 풀어라, 목숨을 구하라, 정체를 밝혀라'가 줄거리의 중심 질문이 되고, 사랑과 웃음은 곁가지가 됐어요.
그래서 장르마다 '중심 질문'(독자가 끝까지 읽는 이유)과 회차를 끝맺는 방식을 정하고,
로맨스·코믹에서는 생명 위협·사건 수사·정체 추적이 중심이 되지 않게 막아요.
"""

from __future__ import annotations

from typing import Any

# 장르마다 이야기의 주된 감정과, 뿌리 소재가 어두워도 넘지 말아야 할 선
GENRE_MOOD: dict[str, tuple[str, str]] = {
    "오컬트·호러": ("긴장과 공포. 무서움이 이야기를 끌고 간다", ""),
    "사극 로맨스": (
        "설렘, 애틋함, 엇갈림. 두 사람의 관계 변화가 이야기를 끌고 간다",
        "귀신·요괴·저승 같은 뿌리 소재도 두 사람을 엮고 갈라놓는 장치로 쓰고, 공포·잔혹 묘사로 분위기를 만들지 않는다",
    ),
    "회귀·빙의 사극": (
        "통쾌함과 긴장. 미래 지식으로 판을 뒤집는 재미가 이야기를 끌고 간다",
        "공포 장면을 주된 볼거리로 삼지 않는다",
    ),
    "무협·액션": ("성장과 승부의 쾌감. 결투와 수련이 이야기를 끌고 간다", "공포 장면을 주된 볼거리로 삼지 않는다"),
    "현대 판타지": (
        "일상 속 비일상의 신기함과 재미. 능력과 사건 해결이 이야기를 끌고 간다",
        "초자연 존재도 무섭기보다 신기하고 매력 있게 쓴다. 호러로 흐르지 않는다",
    ),
    "미스터리·스릴러": ("추리와 반전의 긴장. 단서와 진실이 이야기를 끌고 간다", "초자연 공포보다 사건과 추리가 앞선다"),
    "코믹": (
        "웃음과 따뜻함. 상황 개그와 인물의 엇박자가 이야기를 끌고 간다",
        "귀신·요괴도 웃기고 정겨운 존재로 쓰고, 공포·잔혹 묘사를 하지 않는다",
    ),
}

# 장르마다 독자가 끝까지 읽는 이유(중심 질문)와, 회차를 끝맺을 때 쓰는 장르다운 절단
GENRE_CORE: dict[str, tuple[str, str]] = {
    "사극 로맨스": (
        "두 주인공이 서로에게 끌리고, 엇갈리고, 끝내 마음을 확인할 수 있을까. 줄거리의 큰 줄기는 두 사람의 관계 변화다",
        "설렘(거리가 확 가까워지는 순간), 고백이나 들킨 마음, 오해와 질투, 관계를 바꾸는 선택",
    ),
    "코믹": (
        "엉뚱한 인물이 엉뚱한 상황을 어떻게 수습할까. 줄거리의 큰 줄기는 웃긴 처지와 인물들의 엇박자다",
        "웃음이 터지는 반전(펀치라인), 민망하게 들키는 순간, 일을 더 키우는 한마디",
    ),
}

# 이 장르에서는 사건·위협이 줄거리의 중심이 되면 장르에서 벗어나요 (뿌리 소재에 끌려 스릴러가 되는 것을 막아요)
_NOT_THRILLER = ("사극 로맨스", "코믹")

_HORROR_WORDS = ("호러", "공포", "오컬트", "괴담")


def is_horror(genre: str | None) -> bool:
    g = genre or ""
    return any(w in g for w in _HORROR_WORDS)


def mood_of(genre: str | None) -> tuple[str, str]:
    g = (genre or "").strip()
    if g in GENRE_MOOD:
        return GENRE_MOOD[g]
    # 대표가 직접 적은 장르 이름(예: '로맨스 판타지')도 가까운 장르로 맞춰요
    if "로맨스" in g or "로판" in g:
        return GENRE_MOOD["사극 로맨스"]
    if "코믹" in g or "개그" in g or "일상" in g:
        return GENRE_MOOD["코믹"]
    if is_horror(g):
        return GENRE_MOOD["오컬트·호러"]
    return (f"{g} 장르의 핵심 재미", "공포 장면을 주된 볼거리로 삼지 않는다") if g else ("", "")


def _base(genre: str | None) -> str:
    """대표가 직접 적은 장르 이름도 가까운 기본 장르로 맞춰요 (중심 질문·절단용)"""
    g = (genre or "").strip()
    if g in GENRE_MOOD:
        return g
    if "로맨스" in g or "로판" in g or "연애" in g:
        return "사극 로맨스"
    if "코믹" in g or "개그" in g or "코미디" in g or "일상" in g:
        return "코믹"
    return g


def core_of(genre: str | None) -> tuple[str, str]:
    """(중심 질문, 장르다운 절단 유형). 정해 두지 않은 장르는 빈 문자열"""
    return GENRE_CORE.get(_base(genre), ("", ""))


def not_thriller(genre: str | None) -> bool:
    return _base(genre) in _NOT_THRILLER


def genre_block(series: dict[str, Any] | None) -> str:
    """과제 문장에 붙는 '장르와 분위기' 절. 장르가 없으면 빈 문자열."""
    s = series or {}
    genre = (s.get("genre") or "").strip()
    if not genre:
        return ""
    tone = ((s.get("brief") or {}).get("tone") or "").strip()
    mood, guard = mood_of(genre)
    out = [
        "",
        "## 장르와 분위기 (가장 먼저 지킨다)",
        f"- 이 작품의 장르는 '{genre}'다. 이야기의 주된 감정과 분위기는 장르가 정한다: {mood}.",
    ]
    if tone:
        out.append(f"- 대표가 정한 톤: {tone}. 장르와 함께 이 톤을 모든 장면의 기본 분위기로 삼는다.")
    if not is_horror(genre):
        out.append(
            "- 뿌리 소재가 귀신, 요괴, 저승, 무속처럼 어두운 것이어도 장르를 바꾸지 않는다. 뿌리는 이 장르의 재미를 만드는 엔진으로 쓰고, "
            "작품 전체를 공포·괴담·음산한 분위기로 끌고 가지 않는다."
        )
        if guard:
            out.append(f"- {guard}.")
        out.append("- 긴장되거나 슬픈 장면은 있어도 되지만, 독자가 이 작품을 다 읽고 '무서운 이야기'라고 느끼면 실패다.")
    core, cuts = core_of(genre)
    if core:
        out.append(f"- 이 작품의 중심 질문: {core}. 기획 한 줄, 결말, 부의 목표, 회차의 훅과 절단이 모두 이 질문을 따라간다.")
    if not_thriller(genre):
        out.append(
            "- 뿌리 소재가 만든 초자연 사건(저주, 귀신, 저승 장부 등)은 두 사람(또는 인물들)을 엮고 곤란하게 만드는 장치다. "
            "'저주를 풀어라, 목숨을 구하라, 정체를 밝혀라, 범인을 찾아라'가 줄거리의 중심 질문이 되면 이 장르가 아니라 미스터리·스릴러다."
        )
        out.append(
            "- 목숨이 걸린 위협, 죽음의 시한, 살인·시신, 사건 수사, 정체 모를 존재의 추적을 작품의 주된 갈등으로 삼지 않는다. "
            "위험한 장면이 나와도 짧게 지나가고, 그 장면이 남기는 것은 관계나 웃음의 변화다."
        )
    if cuts:
        out.append(
            f"- 회차 끝(절단)은 이 장르답게 끊는다: {cuts}. 폭로·위기 절단도 쓸 수 있지만 사건의 위협보다 관계나 웃음에 걸리게 쓴다."
        )
    return "\n".join(out)


def genre_rule(series: dict[str, Any] | None) -> list[tuple[str, str]]:
    """스스로 점검에서 늘 주요(major)로 보는 장르 규칙."""
    genre = ((series or {}).get("genre") or "").strip()
    if not genre or is_horror(genre):
        return []
    mood, _ = mood_of(genre)
    drift = "공포·괴담·음산한 분위기나 사건과 위협의 긴장(스릴러)이" if not_thriller(genre) else "공포·괴담·음산한 분위기가"
    rules = [
        (
            "GN-1",
            f"결과물의 주된 감정과 분위기가 장르 '{genre}'({mood})에 맞다. {drift} 작품의 중심이 되었으면 어긴 것이고, "
            "어느 장면이 장르에서 벗어났는지 note에 적는다.",
        )
    ]
    core, _ = core_of(genre)
    if core and not_thriller(genre):
        rules.append(
            (
                "GN-2",
                f"이야기의 중심 질문이 장르에 맞다: {core}. 초자연 사건의 해결, 목숨이 걸린 위협, 사건 수사, 정체 추적이 줄거리를 끌고 가고 "
                "관계나 웃음이 곁가지로 밀렸으면 어긴 것이다(미스터리·스릴러로 흐름). 결과물에 관계 변화(로맨스)나 웃음 포인트(코믹)가 "
                "몇 번 나오는지 note에 적는다.",
            )
        )
    return rules
