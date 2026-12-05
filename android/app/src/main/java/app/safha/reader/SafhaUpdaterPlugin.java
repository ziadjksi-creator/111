package app.safha.reader;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Self-update. This is the ONLY code in the app that touches the network, and it only talks to one fixed
 * location (the release branch of the project's own GitHub repo): version.json and safha.apk.
 * JavaScript cannot choose the URL, the WebView CSP still forbids every outgoing request,
 * and nothing about the user or their books is ever sent (plain GETs, no cookies, no identifiers).
 */
@CapacitorPlugin(name = "SafhaUpdater")
public class SafhaUpdaterPlugin extends Plugin {

    private static final String BASE = "https://raw.githubusercontent.com/ziadjksi-creator/111/safha-apk/";
    private static final String ACTION = "app.safha.reader.UPDATE_STATUS";
    private static final int TIMEOUT_MS = 15000;

    private JSONObject lastInfo;
    private BroadcastReceiver receiver;

    @Override
    public void load() {
        receiver =
            new BroadcastReceiver() {
                @Override
                @SuppressWarnings("deprecation")
                public void onReceive(Context context, Intent intent) {
                    int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                        Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                        if (confirm != null) {
                            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            context.startActivity(confirm);
                        }
                        return;
                    }
                    JSObject r = new JSObject();
                    r.put("status", status == PackageInstaller.STATUS_SUCCESS ? "success" : "failure");
                    r.put("code", status);
                    r.put("message", String.valueOf(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)));
                    notifyListeners("installResult", r);
                }
            };
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (IllegalArgumentException ignored) {
                // already unregistered
            }
            receiver = null;
        }
    }

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "update");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, "safha.apk");
    }

    private HttpURLConnection open(String name) throws IOException {
        // The query string only defeats CDN caching of the raw file.
        URL url = new URL(BASE + name + "?t=" + System.currentTimeMillis());
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout(TIMEOUT_MS);
        c.setReadTimeout(TIMEOUT_MS);
        c.setUseCaches(false);
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    private static String sha256Of(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    @PluginMethod
    public void check(final PluginCall call) {
        new Thread(
            () -> {
                HttpURLConnection c = null;
                try {
                    c = open("version.json");
                    int code = c.getResponseCode();
                    if (code != 200) throw new IOException("HTTP " + code);
                    StringBuilder sb = new StringBuilder();
                    try (InputStream in = c.getInputStream()) {
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = in.read(buf)) > 0 && sb.length() < 200000) sb.append(new String(buf, 0, n, "UTF-8"));
                    }
                    JSONObject j = new JSONObject(sb.toString());
                    lastInfo = j;
                    JSObject r = new JSObject();
                    r.put("version", j.getString("version"));
                    r.put("code", j.getInt("code"));
                    r.put("size", j.getLong("size"));
                    r.put("sha256", j.getString("sha256"));
                    JSONArray notes = j.optJSONArray("notes");
                    JSArray out = new JSArray();
                    if (notes != null) for (int i = 0; i < notes.length(); i++) out.put(notes.getString(i));
                    r.put("notes", out);
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject(String.valueOf(e.getMessage()), e);
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        ).start();
    }

    @PluginMethod
    public void download(final PluginCall call) {
        final JSONObject info = lastInfo;
        if (info == null) {
            call.reject("check first");
            return;
        }
        new Thread(
            () -> {
                HttpURLConnection c = null;
                File part = new File(apkFile().getPath() + ".part");
                try {
                    final long expectedSize = info.getLong("size");
                    final String expectedSha = info.getString("sha256").toLowerCase();
                    // Already downloaded (e.g. install was postponed while reading): reuse it after re-verifying.
                    File existing = apkFile();
                    if (existing.exists() && existing.length() == expectedSize && sha256Of(existing).equals(expectedSha)) {
                        JSObject r = new JSObject();
                        r.put("size", expectedSize);
                        call.resolve(r);
                        return;
                    }
                    c = open("safha.apk");
                    int code = c.getResponseCode();
                    if (code != 200) throw new IOException("HTTP " + code);
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    long done = 0;
                    long lastNotify = 0;
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                            md.update(buf, 0, n);
                            done += n;
                            long now = System.currentTimeMillis();
                            if (now - lastNotify > 250) {
                                lastNotify = now;
                                JSObject p = new JSObject();
                                p.put("done", done);
                                p.put("total", expectedSize);
                                notifyListeners("downloadProgress", p);
                            }
                        }
                    }
                    if (done != expectedSize) throw new IOException("size mismatch: " + done + " vs " + expectedSize);
                    StringBuilder hex = new StringBuilder();
                    for (byte b : md.digest()) hex.append(String.format("%02x", b));
                    if (!hex.toString().equals(expectedSha)) throw new IOException("SHA-256 mismatch");
                    File dest = apkFile();
                    if (dest.exists() && !dest.delete()) throw new IOException("cannot replace old update file");
                    if (!part.renameTo(dest)) throw new IOException("cannot finalize update file");
                    JSObject r = new JSObject();
                    r.put("size", done);
                    call.resolve(r);
                } catch (Exception e) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    call.reject(String.valueOf(e.getMessage()), e);
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        ).start();
    }

    @PluginMethod
    public void install(final PluginCall call) {
        final Context ctx = getContext();
        final File apk = apkFile();
        if (!apk.exists()) {
            call.reject("no downloaded update");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject r = new JSObject();
            r.put("status", "needs_permission");
            call.resolve(r);
            return;
        }
        try {
            PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(ctx.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) {
                // Lets Android skip the confirmation when Safha itself is the installer of record.
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            }
            int id = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(id)) {
                try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("safha", 0, apk.length())) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    session.fsync(out);
                }
                Intent intent = new Intent(ACTION).setPackage(ctx.getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pending = PendingIntent.getBroadcast(ctx, id, intent, flags);
                session.commit(pending.getIntentSender());
            }
            JSObject r = new JSObject();
            r.put("status", "started");
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()), e);
        }
    }
}
