package app.safha.reader;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.Window;
import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * File access through the Storage Access Framework. No storage permissions are requested.
 * Picked URIs get a persistable read grant so they survive app restarts and reboots.
 */
@CapacitorPlugin(name = "SafhaFiles")
public class SafhaFilesPlugin extends Plugin {

    private static final long DEFAULT_CACHE_MAX_BYTES = 2L * 1024 * 1024 * 1024;

    // ---------- pickers ----------

    @PluginMethod
    public void pickPdfs(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "onPickPdfsResult");
    }

    @ActivityCallback
    private void onPickPdfsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray files = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    files.put(describePicked(clip.getItemAt(i).getUri(), true));
                }
            } else if (data.getData() != null) {
                files.put(describePicked(data.getData(), true));
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onPickFolderResult");
    }

    @ActivityCallback
    private void onPickFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getData() != null) {
            Uri tree = data.getData();
            boolean persisted = takePersistable(tree);
            ret.put("treeUri", tree.toString());
            ret.put("persisted", persisted);
        }
        call.resolve(ret);
    }

    // ---------- tree listing ----------

    @PluginMethod
    public void listPdfsInTree(PluginCall call) {
        String treeStr = call.getString("treeUri");
        if (treeStr == null) {
            call.reject("treeUri is required");
            return;
        }
        try {
            Uri tree = Uri.parse(treeStr);
            JSArray files = new JSArray();
            walkTree(tree, DocumentsContract.getTreeDocumentId(tree), files, 0);
            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("listPdfsInTree failed: " + e.getMessage(), e);
        }
    }

    private void walkTree(Uri tree, String parentId, JSArray out, int depth) {
        if (depth > 20) return;
        ContentResolver resolver = getContext().getContentResolver();
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        String[] projection = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        List<String> dirs = new ArrayList<>();
        try (Cursor c = resolver.query(children, projection, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    dirs.add(id);
                    continue;
                }
                boolean isPdf =
                    "application/pdf".equals(mime) || (name != null && name.toLowerCase(Locale.ROOT).endsWith(".pdf"));
                if (!isPdf) continue;
                JSObject o = new JSObject();
                o.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                o.put("displayName", name == null ? "book.pdf" : name);
                o.put("size", c.isNull(3) ? -1L : c.getLong(3));
                o.put("lastModified", c.isNull(4) ? 0L : c.getLong(4));
                o.put("persisted", true);
                out.put(o);
            }
        }
        for (String dir : dirs) {
            walkTree(tree, dir, out, depth + 1);
        }
    }

    // ---------- reading ----------

    /** Reads the first `length` bytes (default 64KB) as base64, plus the total size. Never loads the whole file. */
    @PluginMethod
    public void readHead(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("uri is required");
            return;
        }
        int length = call.getInt("length", 65536);
        Uri uri = Uri.parse(uriStr);
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) {
                call.reject("MISSING");
                return;
            }
            byte[] buf = new byte[length];
            int off = 0;
            while (off < length) {
                int n = in.read(buf, off, length - off);
                if (n < 0) break;
                off += n;
            }
            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(Arrays.copyOf(buf, off), Base64.NO_WRAP));
            ret.put("size", querySize(uri));
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("NO_PERMISSION", e);
        } catch (Exception e) {
            call.reject("MISSING", e);
        }
    }

    /** Copies the document into the app cache (streamed, never Base64) and prunes the cache (LRU). */
    @PluginMethod
    public void copyToCache(PluginCall call) {
        String uriStr = call.getString("uri");
        String key = call.getString("key");
        if (uriStr == null || key == null) {
            call.reject("uri and key are required");
            return;
        }
        long maxBytes = call.getLong("maxBytes", DEFAULT_CACHE_MAX_BYTES);
        Uri uri = Uri.parse(uriStr);
        File dir = new File(getContext().getCacheDir(), "books");
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("cannot create cache dir");
            return;
        }
        File out = new File(dir, key.replaceAll("[^A-Za-z0-9._-]", "_") + ".pdf");
        try {
            long srcSize = querySize(uri);
            boolean cached = out.exists() && srcSize > 0 && out.length() == srcSize;
            if (cached) {
                out.setLastModified(System.currentTimeMillis());
            } else {
                File tmp = new File(dir, out.getName() + ".tmp");
                try (
                    InputStream in = getContext().getContentResolver().openInputStream(uri);
                    FileOutputStream fos = new FileOutputStream(tmp)
                ) {
                    if (in == null) {
                        call.reject("MISSING");
                        return;
                    }
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                    }
                }
                if (out.exists() && !out.delete()) {
                    call.reject("cannot replace cached file");
                    return;
                }
                if (!tmp.renameTo(out)) {
                    call.reject("cannot finalize cached file");
                    return;
                }
                out.setLastModified(System.currentTimeMillis());
            }
            pruneCache(dir, maxBytes, out);
            JSObject ret = new JSObject();
            ret.put("path", out.getAbsolutePath());
            ret.put("size", out.length());
            ret.put("cached", cached);
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("NO_PERMISSION", e);
        } catch (Exception e) {
            call.reject("MISSING", e);
        }
    }

    private void pruneCache(File dir, long maxBytes, File keep) {
        File[] files = dir.listFiles((d, name) -> name.endsWith(".pdf") || name.endsWith(".tmp"));
        if (files == null) return;
        long total = 0;
        for (File f : files) total += f.length();
        if (total <= maxBytes) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File f : files) {
            if (total <= maxBytes) break;
            if (f.equals(keep)) continue;
            long len = f.length();
            if (f.delete()) total -= len;
        }
    }

    // ---------- access check ----------

    @PluginMethod
    public void checkAccess(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("uri is required");
            return;
        }
        String status = "ok";
        try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(uriStr))) {
            if (in == null) status = "missing";
        } catch (SecurityException e) {
            status = "no_permission";
        } catch (Exception e) {
            status = "missing";
        }
        JSObject ret = new JSObject();
        ret.put("status", status);
        call.resolve(ret);
    }

    // ---------- update (opens the system browser; the app itself stays offline) ----------

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://github.com/")) {
            call.reject("only https://github.com/ links are allowed");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("cannot open link: " + e.getMessage(), e);
        }
    }

    // ---------- immersive reading (hide / show the system bars) ----------

    @PluginMethod
    public void setImmersive(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (enabled) {
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars());
            }
        });
        call.resolve();
    }

    // ---------- helpers ----------

    private boolean takePersistable(Uri uri) {
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return true;
        } catch (SecurityException e) {
            return false;
        }
    }

    private JSObject describePicked(Uri uri, boolean persist) {
        boolean persisted = persist && takePersistable(uri);
        String name = null;
        long size = -1;
        long lastModified = 0;
        ContentResolver resolver = getContext().getContentResolver();
        try (
            Cursor c = resolver.query(
                uri,
                new String[] {
                    OpenableColumns.DISPLAY_NAME,
                    OpenableColumns.SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                },
                null,
                null,
                null
            )
        ) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int s = c.getColumnIndex(OpenableColumns.SIZE);
                int m = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                if (n >= 0 && !c.isNull(n)) name = c.getString(n);
                if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
                if (m >= 0 && !c.isNull(m)) lastModified = c.getLong(m);
            }
        } catch (Exception ignored) {
            // some providers reject the extra column; name/size are fetched again below
        }
        if (name == null) name = uri.getLastPathSegment() == null ? "book.pdf" : uri.getLastPathSegment();
        if (size < 0) size = querySize(uri);
        JSObject o = new JSObject();
        o.put("uri", uri.toString());
        o.put("displayName", name);
        o.put("size", size);
        o.put("lastModified", lastModified);
        o.put("persisted", persisted);
        return o;
    }

    private long querySize(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) {
                long s = c.getLong(0);
                if (s >= 0) return s;
            }
        } catch (Exception ignored) {
            // fall through to the file descriptor length
        }
        try (AssetFileDescriptor afd = resolver.openAssetFileDescriptor(uri, "r")) {
            if (afd != null) return afd.getLength();
        } catch (Exception ignored) {
            // unknown size
        }
        return -1;
    }
}
