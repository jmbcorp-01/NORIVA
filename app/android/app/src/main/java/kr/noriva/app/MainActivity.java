package kr.noriva.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 앱 안에 직접 만든 기능: 웹소설 듣기 (ListenPlugin)
        registerPlugin(ListenPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
