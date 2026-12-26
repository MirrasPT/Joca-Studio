package studio.joca.voiceproof;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.PixelFormat;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.IBinder;
import android.provider.Settings;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.Toast;
import java.util.Locale;

/** Isolated proof, API 26+. No autolinking. Audio is measured in memory and immediately discarded. */
public final class VoiceBubble extends Service {
    private static final String CHANNEL = "voice-proof";
    private WindowManager windows;
    private Button button;
    private volatile AudioRecord recorder;

    // Call only from the visible Activity's explicit enable button, after both permission grants.
    public static boolean enable(Activity activity) {
        if (!activity.hasWindowFocus() || !Settings.canDrawOverlays(activity) ||
            activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            return false;
        activity.startForegroundService(new Intent(activity, VoiceBubble.class));
        return true;
    }

    private String text(String en, String pt) {
        return "pt".equals(Locale.getDefault().getLanguage()) ? pt : en;
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null || "stop".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (button != null) return START_NOT_STICKY;
        String title = text("Dictation test", "Teste de ditado");
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop = PendingIntent.getService(this, 0,
            new Intent(this, VoiceBubble.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
        startForeground(1, new Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, text("Stop", "Parar"), stop).build()).build());
        windows = getSystemService(WindowManager.class);
        button = new Button(this);
        button.setText(text("Talk", "Falar"));
        button.setOnClickListener(v -> {
            if (recorder != null) { stopRecording(); return; }
            try {
                int min = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                if (min <= 0) throw new IllegalStateException();
                AudioRecord audio = new AudioRecord(MediaRecorder.AudioSource.MIC, 16000,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 8192));
                recorder = audio;
                audio.startRecording();
                button.setText(text("Stop", "Parar"));
                new Thread(() -> measure(audio), "voice-proof").start();
                button.postDelayed(() -> { if (recorder == audio) stopRecording(); }, 60000);
            } catch (RuntimeException error) { failed(); }
        });
        WindowManager.LayoutParams layout = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT);
        layout.gravity = Gravity.END | Gravity.CENTER_VERTICAL;
        try { windows.addView(button, layout); }
        catch (RuntimeException error) { failed(); stopSelf(); }
        return START_NOT_STICKY;
    }

    private void measure(AudioRecord audio) {
        short[] buffer = new short[3200];
        while (recorder == audio) {
            int n = audio.read(buffer, 0, buffer.length);
            if (n <= 0) { button.post(() -> { if (recorder == audio) failed(); }); return; }
            int peak = 0;
            for (int i = 0; i < n; i++) peak = Math.max(peak, Math.abs((int)buffer[i]));
            int percent = peak * 100 / 32768;
            button.post(() -> { if (recorder == audio) button.setText(text("Stop", "Parar") + " · " + percent + "%"); });
        }
    }

    private void failed() {
        stopRecording();
        Toast.makeText(this, text("Check permissions", "Verifica as permissões"), Toast.LENGTH_SHORT).show();
    }

    private void stopRecording() {
        AudioRecord audio = recorder;
        recorder = null;
        if (audio != null) {
            if (audio.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) audio.stop();
            audio.release();
        }
        if (button != null) button.setText(text("Talk", "Falar"));
    }

    @Override public void onDestroy() {
        stopRecording();
        if (button != null && button.isAttachedToWindow()) windows.removeView(button);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
