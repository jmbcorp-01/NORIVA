"""홍보 영상 합치기 (돈이 들지 않아요): 움직이는 컷 + 목소리에 맞춘 자막 + 제목 + 끝 화면 + 소리.

세로 1080×1920, 30fps, H.264. 큰 그림을 메모리에 쌓지 않게 컷 영상은 한 장씩 읽어요 (CLAUDE.md 1-4).
"""

from __future__ import annotations

import io
import math
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

W, H, FPS = 1080, 1920, 30
FRAME_W, FRAME_H, FRAME_Y = 1080, 1440, 150
XF = 0.4  # 장면 사이 겹치는 시간
NOFF = 0.35  # 장면 시작 뒤 내레이션이 나오는 때
ORANGE, LIME = (255, 73, 0), (223, 255, 28)
ASSETS = Path(__file__).parent / "assets"

# 글꼴: 한국어는 Noto Sans CJK KR(작업기 이미지에 설치), 영어는 Inter가 있으면 Inter
_CJK = ["/usr/share/fonts/opentype/noto/NotoSansCJK-Black.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"]
_CJK_BOLD = ["/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"]
_CJK_MED = ["/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"]
_INTER = {
    "black": ["/usr/share/fonts/opentype/inter/InterDisplay-Black.otf", "/usr/share/fonts/opentype/inter/Inter-Black.otf"],
    "bold": ["/usr/share/fonts/opentype/inter/Inter-Bold.otf"],
    "medium": ["/usr/share/fonts/opentype/inter/Inter-Medium.otf"],
}


class RenderError(Exception):
    pass


def font(lang: str, weight: str, size: int) -> ImageFont.FreeTypeFont:
    lists = _INTER[weight] if lang == "en" else {"black": _CJK, "bold": _CJK_BOLD, "medium": _CJK_MED}[weight]
    if lang == "en":
        lists = lists + {"black": _CJK, "bold": _CJK_BOLD, "medium": _CJK_MED}[weight]
    for p in lists:
        if os.path.exists(p):
            # .ttc 안의 2번째 글꼴(index 1)이 한국어(KR)예요
            return ImageFont.truetype(p, size, index=1 if p.endswith(".ttc") else 0)
    raise RenderError("영상 글꼴이 없어요. 작업기 이미지에 fonts-noto-cjk를 설치해 주세요.")


def ease(t: float) -> float:
    return 0.5 - 0.5 * math.cos(math.pi * min(1.0, max(0.0, t)))


@dataclass
class Scene:
    kind: str  # story | title | end
    dur: float
    clip: str | None = None  # 움직이는 컷 (mp4)
    still: bytes | None = None  # 움직이는 컷이 없으면 정지 그림을 천천히 확대해요
    words: list[tuple[str, float]] = field(default_factory=list)
    highlight: set[str] = field(default_factory=set)
    audio: str | None = None  # 내레이션 mp3
    audio_at: float = NOFF


@dataclass
class Promo:
    lang: str
    title: str
    tagline: str
    cta: str
    url: str
    cover: bytes
    scenes: list[Scene]
    music: str | None = None
    mood: str = "mystic"  # 음악이 없을 때 깔 소리와 제목 쿵 소리를 분위기에 맞춰요


class ClipReader:
    """컷 영상을 앞에서부터 한 장씩 읽어요. 끝나면 마지막 장을 계속 보여 줘요."""

    def __init__(self, path: str):
        vf = f"fps={FPS},scale={FRAME_W}:{FRAME_H}:force_original_aspect_ratio=increase,crop={FRAME_W}:{FRAME_H}"
        self.p = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-i", path, "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                                  stdout=subprocess.PIPE)
        self.n = -1
        self.last: Image.Image | None = None

    def frame(self, i: int) -> Image.Image:
        size = FRAME_W * FRAME_H * 3
        while self.n < i:
            raw = self.p.stdout.read(size) if self.p.stdout else b""
            if len(raw) < size:
                break
            self.last = Image.frombytes("RGB", (FRAME_W, FRAME_H), raw)
            self.n += 1
        if self.last is None:
            raise RenderError("컷 영상을 읽지 못했어요")
        return self.last

    def close(self) -> None:
        if self.p.stdout:
            self.p.stdout.close()
        self.p.kill()
        self.p.wait()


def _cover_fit(im: Image.Image, w: int, h: int) -> Image.Image:
    r = max(w / im.width, h / im.height)
    im = im.resize((max(1, round(im.width * r)), max(1, round(im.height * r))), Image.LANCZOS)
    x, y = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((x, y, x + w, y + h))


def _blur_bg(im: Image.Image, dim: float = 0.3) -> Image.Image:
    small = _cover_fit(im, W // 6, H // 6).filter(ImageFilter.GaussianBlur(6))
    return ImageEnhance.Brightness(small.resize((W, H), Image.BILINEAR)).enhance(dim)


def _gradients() -> tuple[Image.Image, Image.Image]:
    bottom = Image.new("L", (1, H), 0)
    top = Image.new("L", (1, H), 0)
    for y in range(H):
        t = max(0.0, (y - 1150) / (H - 1150))
        bottom.putpixel((0, y), int(255 * min(1, t * 1.25) * 0.92))
        top.putpixel((0, y), int(200 * max(0.0, 1 - y / 320)))
    return bottom.resize((W, H)), top.resize((W, H))


class Renderer:
    def __init__(self, promo: Promo):
        self.p = promo
        self.bottom, self.top = _gradients()
        cover = Image.open(io.BytesIO(promo.cover)).convert("RGB")
        self.cover_bg = _blur_bg(cover, 0.3)
        self.title_bg = ImageEnhance.Brightness(_cover_fit(cover, W, H)).enhance(0.3).filter(ImageFilter.GaussianBlur(2))
        self.readers: dict[int, ClipReader] = {}
        self.stills: dict[int, Image.Image] = {}
        self.bgs: dict[int, Image.Image] = {}
        wm = ASSETS / "wordmark-white.png"
        self.wordmark = Image.open(wm).convert("RGBA") if wm.exists() else None
        self.cap_font = font(promo.lang, "bold", 82 if promo.lang == "en" else 76)
        self.label_font = font(promo.lang, "medium", 30)

    # ── 장면별 그리기 ──

    def _story_frame(self, idx: int, s: Scene, t: float) -> Image.Image:
        if s.clip:
            r = self.readers.get(idx)
            if r is None:
                r = self.readers[idx] = ClipReader(s.clip)
            pic = r.frame(int(t * FPS))
        else:
            base = self.stills.get(idx)
            if base is None:
                base = self.stills[idx] = _cover_fit(Image.open(io.BytesIO(s.still or self.p.cover)).convert("RGB"), int(FRAME_W * 1.12), int(FRAME_H * 1.12))
            # 정지 그림은 천천히 1.1배까지 다가가요
            z = 1.0 + 0.1 * ease(t / s.dur)
            cw, ch = base.width / z, base.height / z
            cx, cy = base.width / 2, base.height / 2
            pic = base.crop((int(cx - cw / 2), int(cy - ch / 2), int(cx + cw / 2), int(cy + ch / 2))).resize((FRAME_W, FRAME_H), Image.BILINEAR)
        bg = self.bgs.get(idx)
        if bg is None:
            bg = self.bgs[idx] = _blur_bg(pic)
        fr = bg.convert("RGBA")
        fr.paste(pic, (0, FRAME_Y))
        for g in (self.bottom, self.top):
            dark = Image.new("RGBA", (W, H), (0, 0, 0, 255))
            dark.putalpha(g)
            fr.alpha_composite(dark)
        d = ImageDraw.Draw(fr)
        label = "   ".join(" ".join(w) for w in self.p.title.upper().split()) if self.p.lang == "en" else self.p.title
        d.text(((W - self.label_font.getlength(label)) / 2, 72), label, font=self.label_font, fill=(255, 255, 255, 200))
        self._caption(fr, s, t)
        return fr

    def _caption(self, fr: Image.Image, s: Scene, t: float) -> None:
        f = self.cap_font
        sp = f.getlength(" ")
        lines: list[list[tuple[str, float, float]]] = []
        cur: list[tuple[str, float, float]] = []
        cw = 0.0
        for w, st in s.words:
            lw = f.getlength(w)
            if cur and cw + sp + lw > 940:
                lines.append(cur)
                cur, cw = [], 0.0
            cw += (sp if cur else 0) + lw
            cur.append((w, st, lw))
        if cur:
            lines.append(cur)
        lh = 102
        y0 = 1640 - (len(lines) * lh) // 2 + 30
        tn = t - s.audio_at
        hl = {h.lower().strip(".,!?…\"'") for h in s.highlight}
        for li, line in enumerate(lines):
            total = sum(x[2] for x in line) + sp * (len(line) - 1)
            x = (W - total) / 2
            for w, st, lw in line:
                a = max(0.0, min(1.0, (tn - st + 0.05) / 0.18))
                if a > 0:
                    dy = int((1 - ease(a)) * 24)
                    col = ORANGE if w.lower().strip(".,!?…\"'") in hl else (255, 255, 255)
                    lay = Image.new("RGBA", (int(lw) + 40, lh + 40), (0, 0, 0, 0))
                    ImageDraw.Draw(lay).text((20, 20), w, font=f, fill=col + (int(255 * a),), stroke_width=6, stroke_fill=(0, 0, 0, int(210 * a)))
                    fr.alpha_composite(lay, (int(x) - 20, y0 + li * lh + dy - 20))
                x += lw + sp

    def _wrap(self, text: str, f: ImageFont.FreeTypeFont, maxw: int) -> list[str]:
        words, lines, cur = text.split(), [], ""
        for w in words:
            nxt = (cur + " " + w).strip()
            if cur and f.getlength(nxt) > maxw:
                lines.append(cur)
                cur = w
            else:
                cur = nxt
        if cur:
            lines.append(cur)
        return lines

    def _title_frame(self, s: Scene, t: float) -> Image.Image:
        fr = self.title_bg.copy().convert("RGBA")
        d = ImageDraw.Draw(fr)
        a = ease(t / 0.7)
        size = 150 if self.p.lang == "en" else 132
        f = font(self.p.lang, "black", int(size * (1 + (1 - a) * 0.12)))
        title = self.p.title.upper() if self.p.lang == "en" else self.p.title
        lines = self._wrap(title, f, 960)
        y = 860 - len(lines) * (size + 26) // 2
        for line in lines:
            d.text(((W - f.getlength(line)) / 2, y), line, font=f, fill=(255, 255, 255, int(255 * a)))
            y += size + 26
        b = ease((t - 0.7) / 0.7)
        lw = int(220 * b)
        d.rectangle(((W - lw) // 2, y + 20, (W + lw) // 2, y + 23), fill=(255, 255, 255, int(160 * b)))
        f2 = font(self.p.lang, "medium", 46)
        for i, line in enumerate(self._wrap(self.p.tagline, f2, 900)):
            d.text(((W - f2.getlength(line)) / 2, y + 50 + i * 62), line, font=f2, fill=LIME + (int(255 * b),))
        return fr

    def _end_frame(self, s: Scene, t: float) -> Image.Image:
        fr = Image.new("RGBA", (W, H), ORANGE + (255,))
        a = ease(t / 0.6)
        if self.wordmark is not None:
            sc = 0.62 * (0.92 + 0.08 * a)
            wm = self.wordmark.resize((int(self.wordmark.width * sc), int(self.wordmark.height * sc)), Image.LANCZOS)
            lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            lay.paste(wm, ((W - wm.width) // 2, 760 - wm.height // 2), wm)
            lay.putalpha(Image.eval(lay.getchannel("A"), lambda v: int(v * a)))
            fr.alpha_composite(lay)
        d = ImageDraw.Draw(fr)
        b = ease((t - 0.45) / 0.6)
        f1, f2 = font(self.p.lang, "black", 88), font(self.p.lang, "bold", 52)
        y = 960
        for line in self._wrap(self.p.cta, f1, 980):
            d.text(((W - f1.getlength(line)) / 2, y), line, font=f1, fill=LIME + (int(255 * b),))
            y += 110
        d.text(((W - f2.getlength(self.p.url)) / 2, y + 20), self.p.url, font=f2, fill=(255, 255, 255, int(255 * b)))
        return fr

    def frame_of(self, idx: int, t: float) -> Image.Image:
        s = self.p.scenes[idx]
        if s.kind == "title":
            return self._title_frame(s, t)
        if s.kind == "end":
            return self._end_frame(s, t)
        return self._story_frame(idx, s, t)

    def close(self) -> None:
        for r in self.readers.values():
            r.close()
        self.readers.clear()


def timeline(scenes: list[Scene]) -> tuple[list[float], float]:
    starts, acc = [], 0.0
    for s in scenes:
        starts.append(acc)
        acc += s.dur - XF
    return starts, acc + XF


def render(promo: Promo, out_path: str, workdir: str | None = None) -> float:
    """영상 파일을 만들고 길이(초)를 돌려줘요."""
    if not shutil.which("ffmpeg"):
        raise RenderError("작업기에 ffmpeg가 없어요")
    starts, total = timeline(promo.scenes)
    tmp = tempfile.mkdtemp(dir=workdir)
    silent = os.path.join(tmp, "video.mp4")
    rd = Renderer(promo)
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                           "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", silent], stdin=subprocess.PIPE)
    try:
        for n in range(int(total * FPS)):
            t = n / FPS
            act = [(i, t - starts[i]) for i, s in enumerate(promo.scenes) if starts[i] <= t < starts[i] + s.dur]
            if not act:
                act = [(len(promo.scenes) - 1, promo.scenes[-1].dur - 0.01)]
            fr = rd.frame_of(*act[0])
            if len(act) > 1:
                i2, t2 = act[1]
                fr = Image.blend(fr, rd.frame_of(i2, t2), min(1.0, t2 / XF))
            assert ff.stdin is not None
            ff.stdin.write(fr.convert("RGB").tobytes())
    finally:
        rd.close()
        if ff.stdin:
            ff.stdin.close()
        ff.wait()
    if ff.returncode != 0:
        raise RenderError("영상 인코딩에 실패했어요")
    _mix(promo, starts, total, silent, out_path)
    shutil.rmtree(tmp, ignore_errors=True)
    return total


def _mix(promo: Promo, starts: list[float], total: float, video: str, out: str) -> None:
    """내레이션을 장면에 맞춰 놓고, 배경음악(없으면 낮은 울림)을 목소리 밑으로 줄여요."""
    ins: list[str] = ["-i", video]
    f: list[str] = []
    voices = []
    for i, s in enumerate(promo.scenes):
        if s.audio:
            n = len(ins) // 2
            ins += ["-i", s.audio]
            ms = int((starts[i] + s.audio_at) * 1000)
            f.append(f"[{n}:a]aresample=44100,aformat=channel_layouts=stereo,adelay={ms}|{ms},volume=1.6[v{n}]")
            voices.append(f"[v{n}]")
    if promo.music:
        n = len(ins) // 2
        ins += ["-i", promo.music]
        f.append(f"[{n}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:{total},volume=0.55,afade=t=in:d=0.8,afade=t=out:st={max(0, total - 2.2)}:d=2.2[bed0]")
    elif promo.mood in ("dark", "action"):
        # 음악이 없으면 낮은 울림과 심장 박동을 만들어 깔아요 (돈이 들지 않아요). 음산·긴장 분위기에만 써요
        f.append(f"anoisesrc=color=brown:amplitude=0.3:d={total},lowpass=f=220,volume=0.55[nz]")
        f.append(f"aevalsrc='0.18*sin(2*PI*55*t)*(0.7+0.3*sin(2*PI*0.2*t))+0.1*sin(2*PI*82.4*t)':d={total}:s=44100[dr]")
        f.append(f"aevalsrc='0.9*sin(2*PI*46*t)*(exp(-16*mod(t,1.3))+0.55*exp(-16*mod(t+1.02,1.3)))':d={total}:s=44100,afade=t=in:d=3[hb]")
        f.append(f"[nz][dr][hb]amix=inputs=3:normalize=0,aformat=channel_layouts=stereo,afade=t=in:d=1.2,afade=t=out:st={max(0, total - 2.2)}:d=2.2[bed0]")
    else:
        # 음산하지 않은 작품은 밝은 화음(장3화음)을 부드럽게 깔아요. 심장 박동·낮은 울림은 넣지 않아요
        f.append(f"aevalsrc='0.07*sin(2*PI*261.6*t)+0.06*sin(2*PI*329.6*t)+0.05*sin(2*PI*392*t)+0.04*sin(2*PI*523.3*t)*(0.6+0.4*sin(2*PI*0.25*t))':d={total}:s=44100,"
                 f"aformat=channel_layouts=stereo,afade=t=in:d=1.5,afade=t=out:st={max(0, total - 2.2)}:d=2.2[bed0]")
    title_i = next((i for i, s in enumerate(promo.scenes) if s.kind == "title"), None)
    if voices:
        f.append("".join(voices) + f"amix=inputs={len(voices)}:normalize=0,asplit=2[voice][sc]")
        f.append("[bed0][sc]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=300[bed]")
    else:
        f.append("[bed0]anull[bed]")
    mix = ["[bed]"] + (["[voice]"] if voices else [])
    if title_i is not None and promo.mood in ("dark", "action", "mystic"):
        ms = int(starts[title_i] * 1000)
        f.append(f"aevalsrc='1.0*sin(2*PI*(70-35*t)*t)*exp(-2.2*t)':d=3.5:s=44100,adelay={ms}|{ms},aformat=channel_layouts=stereo[boom]")
        mix.append("[boom]")
    f.append("".join(mix) + f"amix=inputs={len(mix)}:normalize=0,alimiter=limit=0.9[a]")
    r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *ins, "-filter_complex", ";".join(f), "-map", "0:v", "-map", "[a]",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", out], capture_output=True, text=True)
    if r.returncode != 0:
        raise RenderError(f"소리 합치기에 실패했어요: {r.stderr[-400:]}")


def small_copy(src: str, dst: str) -> None:
    """상세 페이지용 720p 가벼운 판."""
    r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", "scale=720:1280", "-c:v", "libx264", "-preset", "medium",
                        "-crf", "24", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", dst], capture_output=True, text=True)
    if r.returncode != 0:
        raise RenderError(f"720p 만들기에 실패했어요: {r.stderr[-300:]}")


def poster(src: str, at: float) -> bytes:
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", f"{at:.2f}", "-i", src, "-frames:v", "1", "-vf", "scale=720:1280",
                        "-f", "image2", "-c:v", "mjpeg", "-q:v", "3", "-"], capture_output=True)
    if r.returncode != 0 or not r.stdout:
        raise RenderError("첫 화면 그림을 뽑지 못했어요")
    return r.stdout


def audio_seconds(path: str) -> float:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def story_duration(narration_seconds: float) -> float:
    """내레이션이 끝나고 0.6초 쉬게. 최소 3.6초. 내레이션이 길면 그만큼 늘려요 (다음 장면과 목소리가 겹치지 않게.
    컷 영상은 5초라 넘는 동안은 마지막 장면이 멈춰 보여요)."""
    return round(max(3.6, NOFF + narration_seconds + 0.6), 3)


def title_duration(narration_seconds: float) -> float:
    """제목 화면: 0.7초 뒤 제목을 읽고, 다 읽은 뒤 0.6초 쉬고 끝 화면과 겹치는 시간(XF)이 지나야 넘어가요. 최소 3.2초."""
    return round(max(3.2, 0.7 + narration_seconds + 0.6 + XF), 3)


def end_duration(narration_seconds: float) -> float:
    """끝 화면: 0.55초 뒤 끝 문구를 읽고, 다 읽은 뒤 1.2초 머물러요 (영상이 끝나며 목소리가 잘리지 않게). 최소 3.4초."""
    return round(max(3.4, 0.55 + narration_seconds + 1.2), 3)


def scene_from(kind: str, **kw: Any) -> Scene:
    return Scene(kind=kind, **kw)
