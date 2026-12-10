package kr.noriva.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;

/**
 * 웹 화면(web/src/lib/listen-player.ts)이 부르는 듣기 기능. 이름은 NorivaListen.
 * 읽을 덩어리 목록을 받아 앱이 차례로 읽고, 어디를 읽는지(index)·끝났는지(done)·멈췄는지(state)를 웹에 알려요.
 */
@CapacitorPlugin(name = "NorivaListen")
public class ListenPlugin extends Plugin {
    private ListenPlayer player;

    @Override
    public void load() {
        player = ListenPlayer.get(getContext());
        player.setEvents(new ListenPlayer.Events() {
            @Override
            public void onIndex(int index) {
                JSObject o = new JSObject();
                o.put("index", index);
                notifyListeners("index", o);
            }

            @Override
            public void onDone() {
                notifyListeners("done", new JSObject());
            }

            @Override
            public void onState(boolean playing) {
                JSObject o = new JSObject();
                o.put("playing", playing);
                notifyListeners("state", o);
            }
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        JSArray arr = call.getArray("items");
        List<String> items = new ArrayList<>();
        try {
            if (arr != null) items = arr.toList();
        } catch (JSONException e) {
            call.reject("items");
            return;
        }
        if (items.isEmpty()) {
            call.reject("items");
            return;
        }
        Double rate = call.getDouble("rate", 1.0);
        player.play(items, call.getInt("start", 0), rate == null ? 1f : rate.floatValue(), call.getString("lang", "ko-KR"),
                call.getString("title", "NORIVA"), call.getString("subtitle", ""));
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        player.pause();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        player.resume();
        call.resolve();
    }

    @PluginMethod
    public void seek(PluginCall call) {
        player.seek(call.getInt("index", 0));
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        Double rate = call.getDouble("rate", 1.0);
        player.setRate(rate == null ? 1f : rate.floatValue());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        player.stop();
        call.resolve();
    }
}
