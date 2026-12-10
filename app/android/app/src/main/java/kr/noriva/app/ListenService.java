package kr.noriva.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.media.session.MediaButtonReceiver;

/**
 * 웹소설 듣기 중에 앱이 꺼지지 않게 붙잡아 두는 서비스. 알림 막대에 '듣는 중'과 멈춤·넘기기 단추를 보여 줘요.
 * 블루투스 이어폰·스마트 안경의 버튼 신호(MEDIA_BUTTON)도 여기로 와서 ListenPlayer에 전해요.
 */
public class ListenService extends Service {
    private static final String CHANNEL = "noriva_listen";
    private static final int NOTIF_ID = 4107;
    private static boolean running = false;

    static void start(Context ctx) {
        Intent i = new Intent(ctx, ListenService.class);
        if (running) {
            refresh(ctx);
            return;
        }
        try {
            ContextCompat.startForegroundService(ctx, i);
        } catch (RuntimeException e) {
            // 화면이 꺼진 뒤라 시작할 수 없는 경우: 소리는 계속 나고 알림만 없어요
        }
    }

    static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, ListenService.class));
    }

    static void refresh(Context ctx) {
        if (!running) return;
        try {
            NotificationManagerCompat.from(ctx).notify(NOTIF_ID, build(ctx));
        } catch (SecurityException ignored) {
            // 알림 권한이 없으면 알림만 안 보여요
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ListenPlayer p = ListenPlayer.get(this);
        if (intent != null && Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            MediaButtonReceiver.handleIntent(p.session, intent);
        }
        ServiceCompat.startForeground(this, NOTIF_ID, build(this),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0);
        running = true;
        if (!p.active) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 앱을 최근 목록에서 밀어 닫으면 읽기도 끝내요
        ListenPlayer.get(this).stop();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static Notification build(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "웹소설 듣기", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("듣는 중인 회차와 멈춤·넘기기 단추");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
        ListenPlayer p = ListenPlayer.get(ctx);
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        PendingIntent content = open == null ? null : PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_listen_notif)
                .setContentTitle(p.title)
                .setContentText(p.subtitle)
                .setContentIntent(content)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing(p.playing)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDeleteIntent(MediaButtonReceiver.buildMediaButtonPendingIntent(ctx, PlaybackStateCompat.ACTION_STOP))
                .addAction(android.R.drawable.ic_media_previous, "앞 문장",
                        MediaButtonReceiver.buildMediaButtonPendingIntent(ctx, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
                .addAction(p.playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, p.playing ? "멈추기" : "이어 듣기",
                        MediaButtonReceiver.buildMediaButtonPendingIntent(ctx, PlaybackStateCompat.ACTION_PLAY_PAUSE))
                .addAction(android.R.drawable.ic_media_next, "다음 문장",
                        MediaButtonReceiver.buildMediaButtonPendingIntent(ctx, PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
                .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                        .setMediaSession(p.session.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }
}
