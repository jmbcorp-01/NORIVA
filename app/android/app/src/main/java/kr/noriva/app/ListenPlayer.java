package kr.noriva.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.content.ContextCompat;
import androidx.media.AudioAttributesCompat;
import androidx.media.AudioFocusRequestCompat;
import androidx.media.AudioManagerCompat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 웹소설 듣기 재생기 (앱 하나에 하나). 휴대폰의 기기 목소리(TextToSpeech)로 한 덩어리씩 읽어요.
 * 미디어 세션을 열어 두어서 잠금 화면·블루투스 이어폰·스마트 안경의 톡·밀기 조작이 여기로 와요.
 * 화면을 꺼도 계속 읽도록 ListenService(포그라운드 서비스)가 앱을 깨워 둬요. 기기 목소리라 돈이 들지 않아요.
 */
public class ListenPlayer {
    public interface Events {
        void onIndex(int index);
        void onDone();
        void onState(boolean playing);
    }

    private static ListenPlayer instance;

    public static synchronized ListenPlayer get(Context ctx) {
        if (instance == null) instance = new ListenPlayer(ctx.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    final MediaSessionCompat session;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsFailed = false;
    private Events events;

    private List<String> items = new ArrayList<>();
    private int index = 0;
    private float rate = 1f;
    private String lang = "ko-KR";
    String title = "";
    String subtitle = "";
    boolean playing = false;
    boolean active = false;
    private int gen = 0;
    private AudioFocusRequestCompat focus;
    private boolean resumeOnFocus = false;
    private boolean noisyRegistered = false;

    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            // 이어폰·안경 연결이 끊기면 휴대폰 스피커로 크게 나오지 않게 멈춰요
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction())) pause();
        }
    };

    private ListenPlayer(Context ctx) {
        this.ctx = ctx;
        this.audio = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        session = new MediaSessionCompat(ctx, "NorivaListen");
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() { resume(); }
            @Override public void onPause() { pause(); }
            @Override public void onStop() { stop(); }
            @Override public void onSkipToNext() { step(1); }
            @Override public void onSkipToPrevious() { step(-1); }
            @Override public void onFastForward() { step(1); }
            @Override public void onRewind() { step(-1); }
        });
    }

    public void setEvents(Events e) {
        this.events = e;
    }

    private void ensureTts(Runnable then) {
        if (ttsReady) {
            then.run();
            return;
        }
        if (tts != null && !ttsFailed) {
            // 준비 중: 끝나면 이어서 해요
            main.postDelayed(() -> ensureTts(then), 200);
            return;
        }
        ttsFailed = false;
        tts = new TextToSpeech(ctx, status -> main.post(() -> {
            if (status != TextToSpeech.SUCCESS) {
                ttsFailed = true;
                tts = null;
                playing = false;
                updateSession();
                if (events != null) events.onState(false);
                return;
            }
            tts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { main.post(() -> finished(id)); }
                @Override public void onError(String id) { main.post(() -> finished(id)); }
                @Override public void onStop(String id, boolean interrupted) {}
            });
            ttsReady = true;
            then.run();
        }));
    }

    public void play(List<String> texts, int start, float rate, String lang, String title, String subtitle) {
        main.post(() -> {
            this.items = new ArrayList<>(texts);
            this.index = Math.max(0, Math.min(start, Math.max(0, texts.size() - 1)));
            this.rate = rate;
            this.lang = lang;
            this.title = title;
            this.subtitle = subtitle;
            this.active = true;
            this.playing = true;
            gen++;
            session.setMetadata(new MediaMetadataCompat.Builder()
                    .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, subtitle)
                    .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, "NORIVA")
                    .build());
            session.setActive(true);
            requestFocus();
            ListenService.start(ctx);
            ensureTts(() -> {
                tts.setLanguage(Locale.forLanguageTag(this.lang));
                tts.setSpeechRate(this.rate);
                speakCurrent();
            });
        });
    }

    private void speakCurrent() {
        if (!playing || tts == null || items.isEmpty()) {
            updateSession();
            return;
        }
        gen++;
        Bundle params = new Bundle();
        tts.speak(items.get(index), TextToSpeech.QUEUE_FLUSH, params, "u" + gen + "_" + index);
        updateSession();
        if (events != null) events.onState(true);
    }

    private void finished(String id) {
        if (!playing || id == null || !id.equals("u" + gen + "_" + index)) return;
        if (index + 1 < items.size()) {
            index++;
            if (events != null) events.onIndex(index);
            speakCurrent();
        } else {
            playing = false;
            updateSession();
            if (events != null) events.onDone();
            // 웹이 다음 화나 안내를 이어 주지 않으면(화면이 멈춰 있는 등) 2분 뒤 알림을 거둬요
            final int doneGen = gen;
            main.postDelayed(() -> {
                if (!playing && gen == doneGen && active) stop();
            }, 120_000);
        }
    }

    public void pause() {
        main.post(() -> {
            if (!playing) return;
            playing = false;
            gen++;
            if (tts != null) tts.stop();
            updateSession();
            if (events != null) events.onState(false);
        });
    }

    public void resume() {
        main.post(() -> {
            if (!active || playing || items.isEmpty()) return;
            playing = true;
            requestFocus();
            ensureTts(this::speakCurrent);
        });
    }

    public void step(int delta) {
        main.post(() -> seekNow(index + delta));
    }

    public void seek(int i) {
        main.post(() -> seekNow(i));
    }

    private void seekNow(int i) {
        if (!active || items.isEmpty()) return;
        index = Math.max(0, Math.min(i, items.size() - 1));
        if (events != null) events.onIndex(index);
        playing = true;
        requestFocus();
        ensureTts(this::speakCurrent);
    }

    public void setRate(float r) {
        main.post(() -> {
            rate = r;
            if (tts != null) tts.setSpeechRate(r);
            if (playing) speakCurrent();
        });
    }

    public void stop() {
        main.post(() -> {
            boolean was = playing;
            playing = false;
            active = false;
            gen++;
            if (tts != null) tts.stop();
            abandonFocus();
            session.setActive(false);
            updateSession();
            ListenService.stop(ctx);
            if (was && events != null) events.onState(false);
        });
    }

    private void updateSession() {
        long actions = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_STOP | PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                | PlaybackStateCompat.ACTION_FAST_FORWARD | PlaybackStateCompat.ACTION_REWIND;
        int st = !active ? PlaybackStateCompat.STATE_STOPPED : playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
        session.setPlaybackState(new PlaybackStateCompat.Builder().setActions(actions).setState(st, index, playing ? rate : 0f).build());
        if (active) ListenService.refresh(ctx);
    }

    private void requestFocus() {
        if (focus == null) {
            focus = new AudioFocusRequestCompat.Builder(AudioManagerCompat.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributesCompat.Builder()
                            .setUsage(AudioAttributesCompat.USAGE_MEDIA)
                            .setContentType(AudioAttributesCompat.CONTENT_TYPE_SPEECH)
                            .build())
                    .setOnAudioFocusChangeListener(change -> {
                        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
                                || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                            // 전화·길 안내가 끼어들면 멈췄다가, 잠깐이었으면 끝난 뒤 다시 읽어요
                            resumeOnFocus = playing && change != AudioManager.AUDIOFOCUS_LOSS;
                            pause();
                        } else if (change == AudioManager.AUDIOFOCUS_GAIN && resumeOnFocus) {
                            resumeOnFocus = false;
                            resume();
                        }
                    }, main)
                    .build();
        }
        AudioManagerCompat.requestAudioFocus(audio, focus);
        if (!noisyRegistered) {
            ContextCompat.registerReceiver(ctx, noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED);
            noisyRegistered = true;
        }
    }

    private void abandonFocus() {
        if (focus != null) AudioManagerCompat.abandonAudioFocusRequest(audio, focus);
        if (noisyRegistered) {
            try {
                ctx.unregisterReceiver(noisy);
            } catch (IllegalArgumentException ignored) {
            }
            noisyRegistered = false;
        }
    }
}
