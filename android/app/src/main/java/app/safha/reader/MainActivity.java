package app.safha.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SafhaFilesPlugin.class);
        registerPlugin(SafhaUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
