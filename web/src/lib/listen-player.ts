// 웹소설 듣기 재생기 (브라우저 전용). 화면을 옮겨 다녀도 계속 들리도록 페이지 밖(모듈)에 하나만 둬요.
// 앱 안에서는 앱의 기기 목소리(NorivaListen 플러그인)를 써서 화면을 꺼도 계속 읽고, 안경·이어폰 버튼으로 멈추고 넘겨요.
// 브라우저에서는 브라우저의 읽어 주기(speechSynthesis)를 써요. 둘 다 기기 목소리라 돈이 들지 않아요.
import type { Locale } from "./publish";
import { endNotice, itemIndexForPara, LISTEN_PREFS_KEY, parseListenPrefs, speechLang, type ListenItem, type ListenNext, type ListenPrefs } from "./listen";
import { plugin } from "./native";

export type ListenEpisode = {
  slug: string;
  ep: number;
  seriesTitle: string;
  title: string;
  lang: Locale;
  panelCount: number;
  items: ListenItem[];
  next: ListenNext;
};

export type ListenStatus = "idle" | "loading" | "playing" | "paused" | "notice" | "locked" | "failed";
export type ListenState = { status: ListenStatus; episode: ListenEpisode | null; index: number; prefs: ListenPrefs };

type PlayOpts = { rate: number; lang: string; title: string; subtitle: string };
type EngineEvents = { index: (i: number) => void; done: () => void; playing: (on: boolean) => void };

interface Engine {
  play(texts: string[], start: number, o: PlayOpts): void;
  pause(): void;
  resume(): void;
  seek(index: number): void;
  setRate(rate: number): void;
  stop(): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type NativeListen = {
  play(o: { items: string[]; start: number } & PlayOpts): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(o: { index: number }): Promise<void>;
  setRate(o: { rate: number }): Promise<void>;
  stop(): Promise<void>;
  addListener(event: string, cb: (data: any) => void): Promise<{ remove: () => void }>;
};

/** 앱의 기기 목소리. 화면이 꺼져도 앱이 이어서 읽고, 잠금 화면·안경·이어폰 버튼을 받아요 */
class NativeEngine implements Engine {
  constructor(
    private p: NativeListen,
    ev: EngineEvents,
  ) {
    void p.addListener("index", (d) => ev.index(Number(d?.index) || 0));
    void p.addListener("done", () => ev.done());
    void p.addListener("state", (d) => ev.playing(Boolean(d?.playing)));
  }
  play(items: string[], start: number, o: PlayOpts) {
    void this.p.play({ items, start, ...o });
  }
  pause() {
    void this.p.pause();
  }
  resume() {
    void this.p.resume();
  }
  seek(index: number) {
    void this.p.seek({ index });
  }
  setRate(rate: number) {
    void this.p.setRate({ rate });
  }
  stop() {
    void this.p.stop();
  }
}

/**
 * 브라우저 읽어 주기. 한 덩어리씩 읽고 끝나면 다음 덩어리로 가요.
 * 멈춤은 브라우저마다 pause()가 잘 안 돼서, 지금 덩어리를 취소했다가 다시 읽을 때 처음부터 읽어요.
 */
class WebEngine implements Engine {
  private texts: string[] = [];
  private i = 0;
  private o: PlayOpts = { rate: 1, lang: "ko-KR", title: "", subtitle: "" };
  private token = 0;
  constructor(private ev: EngineEvents) {
    const ms = (navigator as any).mediaSession;
    if (ms) {
      const set = (a: string, f: () => void) => {
        try {
          ms.setActionHandler(a, f);
        } catch {}
      };
      set("play", () => this.resume());
      set("pause", () => this.pause());
      set("nexttrack", () => this.seek(Math.min(this.i + 1, this.texts.length - 1)));
      set("previoustrack", () => this.seek(Math.max(this.i - 1, 0)));
    }
  }
  private voice(): SpeechSynthesisVoice | null {
    const lang = this.o.lang.slice(0, 2);
    const vs = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang));
    // 기기 안 목소리가 길게 읽어도 끊기지 않아요
    return vs.find((v) => v.localService) ?? vs[0] ?? null;
  }
  private speak() {
    const tok = ++this.token;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(this.texts[this.i] ?? "");
    u.lang = this.o.lang;
    u.rate = this.o.rate;
    const v = this.voice();
    if (v) u.voice = v;
    u.onend = () => {
      if (tok !== this.token) return;
      if (this.i + 1 < this.texts.length) {
        this.i += 1;
        this.ev.index(this.i);
        this.speak();
      } else {
        this.ev.playing(false);
        this.ev.done();
      }
    };
    u.onerror = (e) => {
      if (tok !== this.token || e.error === "interrupted" || e.error === "canceled") return;
      this.ev.playing(false);
    };
    speechSynthesis.speak(u);
    this.ev.playing(true);
    const ms = (navigator as any).mediaSession;
    if (ms && typeof MediaMetadata !== "undefined") {
      ms.metadata = new MediaMetadata({ title: this.o.title, artist: this.o.subtitle, album: "NORIVA" });
      ms.playbackState = "playing";
    }
  }
  play(texts: string[], start: number, o: PlayOpts) {
    this.texts = texts;
    this.i = Math.max(0, Math.min(start, texts.length - 1));
    this.o = o;
    this.speak();
  }
  pause() {
    this.token++;
    speechSynthesis.cancel();
    this.ev.playing(false);
    const ms = (navigator as any).mediaSession;
    if (ms) ms.playbackState = "paused";
  }
  resume() {
    this.speak();
  }
  seek(index: number) {
    this.i = Math.max(0, Math.min(index, this.texts.length - 1));
    this.ev.index(this.i);
    this.speak();
  }
  setRate(rate: number) {
    this.o = { ...this.o, rate };
  }
  stop() {
    this.token++;
    speechSynthesis.cancel();
  }
}

const nativeListen = () => plugin<NativeListen>("NorivaListen");

/** 이 기기에서 듣기를 쓸 수 있는지. 예전 안드로이드 앱(플러그인 없음)의 화면은 읽어 주기가 없어 버튼을 숨겨요 */
export function listenSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(nativeListen()) || "speechSynthesis" in window;
}

let state: ListenState = { status: "idle", episode: null, index: 0, prefs: { rate: 1, autoNext: true } };
const subs = new Set<(s: ListenState) => void>();
let engine: Engine | null = null;
let savedPara = 0;
let loadToken = 0;

function set(patch: Partial<ListenState>) {
  state = { ...state, ...patch };
  for (const f of subs) f(state);
}

export function listenState(): ListenState {
  return state;
}

let prefsLoaded = false;

/** 상태가 바뀔 때마다 알려 줘요 (React useSyncExternalStore용). 처음 한 번 이 기기의 듣기 설정을 읽어요 */
export function subscribeListen(f: (s: ListenState) => void): () => void {
  subs.add(f);
  if (!prefsLoaded && typeof window !== "undefined") {
    prefsLoaded = true;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(LISTEN_PREFS_KEY);
    } catch {}
    set({ prefs: parseListenPrefs(raw) });
  }
  return () => {
    subs.delete(f);
  };
}

function getEngine(): Engine {
  if (engine) return engine;
  const ev: EngineEvents = {
    index: (i) => {
      set({ index: i });
      saveProgress(false);
    },
    done: () => void onDone(),
    playing: (on) => {
      if (state.status === "playing" || state.status === "paused") set({ status: on ? "playing" : "paused" });
    },
  };
  const n = nativeListen();
  engine = n ? new NativeEngine(n, ev) : new WebEngine(ev);
  return engine;
}

/** 읽은 위치를 서재에 저장해요 (뷰어에서 스크롤로 읽은 것과 같은 기록) */
function saveProgress(finished: boolean) {
  const e = state.episode;
  if (!e) return;
  const para = finished ? e.panelCount : (e.items[state.index]?.para ?? 0);
  if (para <= savedPara) return;
  savedPara = para;
  const body = JSON.stringify({ slug: e.slug, ep: e.ep, maxPanel: para, panelCount: Math.max(1, e.panelCount) });
  fetch("/api/progress", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

function playOpts(e: ListenEpisode): PlayOpts {
  return { rate: state.prefs.rate, lang: speechLang(e.lang), title: `${e.seriesTitle} ${e.ep}`, subtitle: e.title };
}

/** 회차를 불러와 읽기 시작해요. 같은 회차를 듣는 중이면 그 문단으로 옮겨요 */
export async function startListen(slug: string, ep: number, fromPara = 1): Promise<void> {
  const cur = state.episode;
  if (cur && cur.slug === slug && cur.ep === ep && (state.status === "playing" || state.status === "paused")) {
    const i = itemIndexForPara(cur.items, fromPara);
    getEngine().seek(i);
    set({ status: "playing", index: i });
    return;
  }
  const tok = ++loadToken;
  set({ status: "loading" });
  const r = await fetch(`/api/listen?slug=${encodeURIComponent(slug)}&ep=${ep}`, { cache: "no-store" }).catch(() => null);
  if (tok !== loadToken) return;
  if (!r || !r.ok) {
    set({ status: r?.status === 403 ? "locked" : "failed" });
    return;
  }
  const e = (await r.json()) as ListenEpisode;
  if (tok !== loadToken) return;
  savedPara = 0;
  const i = itemIndexForPara(e.items, fromPara);
  set({ status: "playing", episode: e, index: i });
  try {
    getEngine().play(
      e.items.map((it) => it.text),
      i,
      playOpts(e),
    );
  } catch {
    set({ status: "failed" });
  }
}

/** 회차를 다 읽었을 때: 무료·소장 회차면 다음 화로 이어 읽고, 아니면 소리로 알려 주고 멈춰요 */
async function onDone() {
  const e = state.episode;
  if (!e) return;
  if (state.status === "notice") {
    set({ status: "idle", episode: null });
    return;
  }
  saveProgress(true);
  if (e.next.kind === "continue" && state.prefs.autoNext) {
    await startListen(e.slug, e.next.ep, 1);
    return;
  }
  const notice = endNotice(e.next, e.lang);
  if (!notice) {
    set({ status: "idle", episode: null });
    return;
  }
  set({ status: "notice" });
  getEngine().play([notice], 0, playOpts(e));
}

export function pauseListen() {
  if (state.status !== "playing") return;
  getEngine().pause();
  set({ status: "paused" });
}

export function resumeListen() {
  if (state.status !== "paused") return;
  getEngine().resume();
  set({ status: "playing" });
}

export function stepListen(delta: number) {
  const e = state.episode;
  if (!e || (state.status !== "playing" && state.status !== "paused")) return;
  const i = Math.max(0, Math.min(e.items.length - 1, state.index + delta));
  getEngine().seek(i);
  set({ index: i, status: "playing" });
}

export function setListenPrefs(p: Partial<ListenPrefs>) {
  const prefs = { ...state.prefs, ...p };
  try {
    localStorage.setItem(LISTEN_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
  if (p.rate !== undefined && engine) engine.setRate(prefs.rate);
  set({ prefs });
}

export function stopListen() {
  loadToken++;
  engine?.stop();
  set({ status: "idle", episode: null, index: 0 });
}
