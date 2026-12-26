package com.nangong.manga;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 南宫漫画 Android 壳：WebView + 虚拟 https 源(资产) + 同源网络代理 + 文件桥。
 * 仅依赖 Android SDK，无第三方库，最低 API 26(Android 8.0)。
 */
public class MainActivity extends Activity {
    private static final String HOST = "ngapp.local";
    private static final int REQ_FILE = 4101;
    private static final int REQ_PERM = 4102;
    private static final String UA =
            "Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private boolean lightTheme = false;
    private boolean nativeFullscreen = false;
    private boolean volumeKeyNav = false; // 漫画 / 小说阅读器打开且启用时接管音量键

    /* ------------------------- 代理缓存（磁盘 LRU + 内存 LRU） ------------------------- */
    private static final long CACHE_TTL_IMAGE = 7L * 24 * 3600 * 1000; // 图片 7 天
    private static final long CACHE_TTL_META = 2L * 60 * 1000;        // 接口 JSON / 文本 2 分钟
    private static final long CACHE_MAX_BYTES = 180L * 1024 * 1024;
    private static final int MEM_MAX_ENTRIES = 96;
    private static final long MEM_MAX_BYTES = 24L * 1024 * 1024;
    private static final int MEM_ENTRY_MAX = 512 * 1024;

    private File proxyCacheDir;
    private final Object cacheLock = new Object();
    private final LinkedHashMap<String, MemEntry> memCache = new LinkedHashMap<String, MemEntry>(0, 0.75f, true);
    private long memBytes = 0;
    private int cacheWrites = 0;

    private static final class MemEntry {
        final String mime;
        final String charset;
        final byte[] data;
        final long expires;

        MemEntry(String mime, String charset, byte[] data, long expires) {
            this.mime = mime == null ? "" : mime;
            this.charset = charset == null ? "" : charset;
            this.data = data;
            this.expires = expires;
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        proxyCacheDir = new File(getCacheDir(), "proxy-cache");
        if (!proxyCacheDir.exists()) proxyCacheDir.mkdirs();

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF0E0E12);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(false);
        }

        webView.addJavascriptInterface(new Bridge(), "Native");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return intercept(req.getUrl(), req.getRequestHeaders());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (HOST.equals(uri.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                volumeKeyNav = false; // 页面重载后等待阅读器重新申请接管
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(null);
                }
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                FrameLayout container = new FrameLayout(MainActivity.this);
                container.setBackgroundColor(0xFF000000);
                container.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                setContentView(container);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                applySystemUi(true);
            }

            @Override
            public void onHideCustomView() {
                exitCustomView(false);
            }
        });

        if (Build.VERSION.SDK_INT >= 19) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        setContentView(webView);

        if (Build.VERSION.SDK_INT < 29
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_PERM);
        }

        webView.loadUrl("https://" + HOST + "/index.html");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(results);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (volumeKeyNav && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getRepeatCount() == 0 && webView != null) {
                final String dir = keyCode == KeyEvent.KEYCODE_VOLUME_UP ? "up" : "down";
                webView.evaluateJavascript(
                        "(function(){try{return (window.__onVolumeKey && window.__onVolumeKey('" + dir + "'))||'0';}catch(e){return '0';}})()",
                        null);
            }
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (volumeKeyNav && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitCustomView(true);
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return (window.__onBack && window.__onBack())?'1':'0';}catch(e){return '0';}})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value == null || !value.contains("1")) {
                            finish();
                        }
                    }
                });
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.onPause();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /* ------------------------- 请求拦截：资产 + 代理 ------------------------- */

    private WebResourceResponse intercept(Uri uri, Map<String, String> reqHeaders) {
        if (!HOST.equals(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null || path.isEmpty()) path = "/";

        if (path.equals("/__proxy")) return proxy(uri);
        if (path.equals("/__stream")) return stream(uri, reqHeaders);
        if (path.equals("/__ping")) {
            return textResp(200, "application/json", "{\"native\":true}");
        }
        if (path.startsWith("/__")) {
            return textResp(404, "text/plain", "not found");
        }

        String asset = "www" + (path.equals("/") ? "/index.html" : path);
        if (asset.endsWith("/")) asset += "index.html";
        try {
            InputStream is = getAssets().open(asset);
            return new WebResourceResponse(mimeOf(asset), "utf-8", is);
        } catch (Exception e) {
            return textResp(404, "text/plain", "not found: " + asset);
        }
    }

    private static String mimeOf(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "application/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    private static WebResourceResponse textResp(int status, String mime, String body) {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse(mime, "utf-8", status, reasonOf(status),
                new HashMap<String, String>(), new ByteArrayInputStream(bytes));
    }

    private static String reasonOf(int status) {
        switch (status) {
            case 200: return "OK";
            case 206: return "Partial Content";
            case 301: return "Moved Permanently";
            case 302: return "Found";
            case 304: return "Not Modified";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 416: return "Range Not Satisfiable";
            case 429: return "Too Many Requests";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            case 503: return "Service Unavailable";
            case 504: return "Gateway Timeout";
            default: return "Status";
        }
    }

    /** 流式转发上游连接：关闭输入流时同时断开连接 */
    private static class ClosingInputStream extends FilterInputStream {
        private final HttpURLConnection conn;

        ClosingInputStream(InputStream in, HttpURLConnection conn) {
            super(in);
            this.conn = conn;
        }

        @Override
        public void close() throws java.io.IOException {
            try {
                super.close();
            } finally {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
        }
    }

    /**
     * 流式代理（视频 / HLS 分片 / MP4）：
     * https://ngapp.local/__stream?u=<urlencoded target>&h=<urlencoded json headers>
     * 直接透传上游字节流，不整段缓冲、不落盘缓存；透传 Range，便于拖动进度。
     */
    private WebResourceResponse stream(Uri uri, Map<String, String> reqHeaders) {
        String target = uri.getQueryParameter("u");
        if (target == null || target.isEmpty()) return textResp(400, "text/plain", "missing u");
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            return textResp(400, "text/plain", "bad url");
        }
        String hjson = uri.getQueryParameter("h");
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9");
            if (hjson != null && !hjson.isEmpty()) {
                JSONObject jh = new JSONObject(hjson);
                Iterator<String> it = jh.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    if ("user-agent".equalsIgnoreCase(k) || "accept-encoding".equalsIgnoreCase(k)
                            || "range".equalsIgnoreCase(k)) continue;
                    String v = jh.optString(k, null);
                    if (v != null) conn.setRequestProperty(k, v);
                }
            }
            String range = null;
            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    if ("range".equalsIgnoreCase(e.getKey())) { range = e.getValue(); break; }
                }
            }
            if (range != null && !range.isEmpty()) conn.setRequestProperty("Range", range);

            int status = conn.getResponseCode();
            InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (is == null) is = new ByteArrayInputStream(new byte[0]);

            String ct = conn.getContentType();
            String mime = "application/octet-stream";
            String charset = "UTF-8";
            if (ct != null) {
                String[] parts = ct.split(";");
                mime = parts[0].trim();
                if (mime.isEmpty()) mime = "application/octet-stream";
                for (String p : parts) {
                    String t = p.trim();
                    if (t.toLowerCase().startsWith("charset=")) charset = t.substring(8).trim().replace("\"", "");
                }
            }

            Map<String, String> rh = new HashMap<>();
            rh.put("Access-Control-Allow-Origin", "*");
            rh.put("Accept-Ranges", "bytes");
            String cl = conn.getHeaderField("Content-Length");
            if (cl != null) rh.put("Content-Length", cl);
            String cr = conn.getHeaderField("Content-Range");
            if (cr != null) rh.put("Content-Range", cr);
            String cc = conn.getHeaderField("Cache-Control");
            if (cc != null) rh.put("Cache-Control", cc);

            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = reasonOf(status);

            InputStream wrapped = new ClosingInputStream(is, conn);
            conn = null; // 连接交给包装流关闭
            return new WebResourceResponse(mime, charset, status, reason, rh, wrapped);
        } catch (Exception e) {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {
                }
            }
            return textResp(502, "text/plain", "[stream] " + e);
        }
    }

    /**
     * 同源代理：
     * https://ngapp.local/__proxy?u=<urlencoded target>&h=<urlencoded json headers>&m=GET|POST&b=<base64 body>&t=<timeout ms>
     * 命中内存/磁盘缓存直接返回；图片缓存 7 天，接口 JSON 缓存 2 分钟；网络失败时回退旧缓存。
     */
    private WebResourceResponse proxy(Uri uri) {
        String target = uri.getQueryParameter("u");
        if (target == null || target.isEmpty()) {
            return textResp(400, "text/plain", "missing u");
        }
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            return textResp(400, "text/plain", "bad url");
        }
        String hjson = uri.getQueryParameter("h");
        String method = "GET";
        String m = uri.getQueryParameter("m");
        if ("POST".equalsIgnoreCase(m)) method = "POST";
        else if ("HEAD".equalsIgnoreCase(m)) method = "HEAD";
        boolean cacheable = "GET".equals(method);
        String key = sha1Hex(target + "\n" + (hjson == null ? "" : hjson) + "\n" + method);
        long now = System.currentTimeMillis();

        if (cacheable && key != null) {
            MemEntry mem = memGet(key, now);
            if (mem != null) return entryResp(mem, now);
            MemEntry disk = diskGet(key, now, true);
            if (disk != null) {
                if (disk.data.length <= MEM_ENTRY_MAX) memPut(key, disk);
                return entryResp(disk, now);
            }
        }

        int timeout = 20000;
        try {
            String ts = uri.getQueryParameter("t");
            if (ts != null && ts.length() > 0) timeout = Integer.parseInt(ts.trim());
        } catch (Exception ignored) {
        }
        if (timeout < 3000) timeout = 3000;
        if (timeout > 60000) timeout = 60000;

        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(Math.min(timeout, 12000));
            conn.setReadTimeout(timeout);
            conn.setRequestMethod(method);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,zh-TW;q=0.8");

            if (hjson != null && !hjson.isEmpty()) {
                JSONObject jh = new JSONObject(hjson);
                Iterator<String> it = jh.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    if ("user-agent".equalsIgnoreCase(k) || "accept-encoding".equalsIgnoreCase(k)) continue;
                    String v = jh.optString(k, null);
                    if (v != null) conn.setRequestProperty(k, v);
                }
            }

            if ("POST".equals(method)) {
                conn.setDoOutput(true);
                String b64 = uri.getQueryParameter("b");
                byte[] body = (b64 == null || b64.isEmpty())
                        ? new byte[0] : Base64.decode(b64, Base64.DEFAULT);
                OutputStream os = conn.getOutputStream();
                os.write(body);
                os.flush();
                os.close();
            }

            int status = conn.getResponseCode();
            InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] data = (is == null || "HEAD".equals(method)) ? new byte[0] : readAll(is);

            String ct = conn.getContentType();
            String mime = "application/octet-stream";
            String charset = "UTF-8";
            if (ct != null) {
                String[] parts = ct.split(";");
                mime = parts[0].trim();
                if (mime.isEmpty()) mime = "application/octet-stream";
                for (String p : parts) {
                    String t = p.trim();
                    if (t.toLowerCase().startsWith("charset=")) {
                        charset = t.substring(8).trim().replace("\"", "");
                    }
                }
            }

            String upstreamCC = conn.getHeaderField("Cache-Control");
            long ttl = status == 200 ? cacheTtl(mime, upstreamCC) : 0;
            if (cacheable && key != null && ttl > 0) {
                MemEntry e = new MemEntry(mime, charset, data, now + ttl);
                diskPut(key, e);
                if (data.length <= MEM_ENTRY_MAX) memPut(key, e);
            }

            Map<String, String> rh = new HashMap<>();
            rh.put("Access-Control-Allow-Origin", "*");
            rh.put("Access-Control-Expose-Headers", "X-NG-Length, Content-Length");
            long declaredLength = conn.getContentLengthLong();
            rh.put("X-NG-Length", String.valueOf(declaredLength > 0 ? declaredLength : data.length));
            if (ttl > 0) rh.put("Cache-Control", "public, max-age=" + (ttl / 1000));
            else if (upstreamCC != null) rh.put("Cache-Control", upstreamCC);

            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = reasonOf(status);

            return new WebResourceResponse(mime, charset, status, reason,
                    rh, new ByteArrayInputStream(data));
        } catch (Exception e) {
            if (cacheable && key != null) {
                MemEntry stale = diskGet(key, now, false);
                if (stale != null) {
                    MemEntry fresh = new MemEntry(stale.mime, stale.charset, stale.data, now + 60 * 1000L);
                    return entryResp(fresh, now);
                }
            }
            return textResp(502, "text/plain", "[proxy] " + e);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /* ------------------------------ 全屏支持 ------------------------------ */

    /** 系统栏显隐：沉浸式全屏或恢复普通状态（带主题的浅色状态栏标记） */
    private void applySystemUi(boolean immersive) {
        Window window = getWindow();
        if (window == null) return;
        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        int immersiveFlags = View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
        int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        if (immersive) {
            flags = (flags & ~lightFlags) | immersiveFlags;
        } else {
            flags &= ~immersiveFlags;
            if (lightTheme) flags |= lightFlags;
            else flags &= ~lightFlags;
        }
        decor.setSystemUiVisibility(flags);
    }

    /** 退出原生视频全屏（onShowCustomView 进入的）；notify=true 时通知 WebView 结束全屏状态 */
    private void exitCustomView(boolean notify) {
        if (customView == null) return;
        View cv = customView;
        WebChromeClient.CustomViewCallback cb = customViewCallback;
        customView = null;
        customViewCallback = null;
        try {
            if (cv.getParent() instanceof ViewGroup) ((ViewGroup) cv.getParent()).removeView(cv);
        } catch (Exception ignored) {
        }
        nativeFullscreen = false;
        if (webView != null) setContentView(webView);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        applySystemUi(false);
        if (notify && cb != null) {
            try { cb.onCustomViewHidden(); } catch (Exception ignored) {
            }
        }
    }

    /* ------------------------------ 缓存实现 ------------------------------ */

    private static byte[] readAll(InputStream is) throws java.io.IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        return bos.toByteArray();
    }

    private static String sha1Hex(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) {
                int v = b & 0xff;
                if (v < 16) sb.append('0');
                sb.append(Integer.toHexString(v));
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static long cacheTtl(String mime, String cc) {
        String mm = mime == null ? "" : mime.toLowerCase();
        if (cc != null && cc.toLowerCase().contains("no-store")) return 0;
        long ttl = 0;
        if (mm.startsWith("image/")) ttl = CACHE_TTL_IMAGE;
        else if (mm.contains("json") || mm.startsWith("text/")) ttl = CACHE_TTL_META;
        else return 0;
        if (cc != null) {
            String low = cc.toLowerCase();
            int i = low.indexOf("max-age=");
            if (i >= 0) {
                int j = i + 8;
                int k = j;
                while (k < low.length() && Character.isDigit(low.charAt(k))) k++;
                if (k > j) {
                    try {
                        long up = Long.parseLong(low.substring(j, k)) * 1000L;
                        if (mm.startsWith("image/")) ttl = Math.max(ttl, up);
                        else ttl = Math.min(ttl, Math.min(up, 10 * 60 * 1000L));
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        return ttl;
    }

    private WebResourceResponse entryResp(MemEntry e, long now) {
        Map<String, String> rh = new HashMap<>();
        rh.put("Access-Control-Allow-Origin", "*");
        rh.put("Cache-Control", "public, max-age=" + Math.max(0, (e.expires - now) / 1000));
        String mime = e.mime.isEmpty() ? "application/octet-stream" : e.mime;
        String charset = e.charset.isEmpty() ? "UTF-8" : e.charset;
        return new WebResourceResponse(mime, charset, 200, "OK", rh, new ByteArrayInputStream(e.data));
    }

    private MemEntry memGet(String key, long now) {
        synchronized (cacheLock) {
            MemEntry e = memCache.get(key);
            if (e == null) return null;
            if (e.expires <= now) {
                memCache.remove(key);
                memBytes -= e.data.length;
                return null;
            }
            return e;
        }
    }

    private void memPut(String key, MemEntry e) {
        synchronized (cacheLock) {
            MemEntry old = memCache.put(key, e);
            if (old != null) memBytes -= old.data.length;
            memBytes += e.data.length;
            Iterator<Map.Entry<String, MemEntry>> it = memCache.entrySet().iterator();
            while ((memCache.size() > MEM_MAX_ENTRIES || memBytes > MEM_MAX_BYTES) && it.hasNext()) {
                Map.Entry<String, MemEntry> ent = it.next();
                memBytes -= ent.getValue().data.length;
                it.remove();
            }
        }
    }

    private MemEntry diskGet(String key, long now, boolean freshOnly) {
        try {
            if (proxyCacheDir == null) return null;
            File meta = new File(proxyCacheDir, key + ".meta");
            File bin = new File(proxyCacheDir, key + ".bin");
            if (!meta.exists() || !bin.exists()) return null;
            String[] lines = new String(readAll(new FileInputStream(meta)), StandardCharsets.UTF_8).split("\n");
            if (lines.length < 3) return null;
            long exp = Long.parseLong(lines[2].trim());
            if (freshOnly && exp <= now) return null;
            byte[] data = readAll(new FileInputStream(bin));
            long outExp = freshOnly ? exp : now + 60 * 1000L;
            return new MemEntry(lines[0].trim(), lines[1].trim(), data, outExp);
        } catch (Exception e) {
            return null;
        }
    }

    private void diskPut(String key, MemEntry e) {
        if (proxyCacheDir == null || key == null) return;
        File tmp = null;
        File mtmp = null;
        try {
            if (!proxyCacheDir.exists()) proxyCacheDir.mkdirs();
            long tid = Thread.currentThread().getId();
            tmp = new File(proxyCacheDir, key + "." + tid + ".tmp");
            FileOutputStream fos = new FileOutputStream(tmp);
            fos.write(e.data);
            fos.flush();
            fos.close();
            File bin = new File(proxyCacheDir, key + ".bin");
            if (bin.exists()) bin.delete();
            if (!tmp.renameTo(bin)) { tmp.delete(); return; }
            bin.setLastModified(System.currentTimeMillis());

            mtmp = new File(proxyCacheDir, key + "." + tid + ".mtmp");
            FileOutputStream mf = new FileOutputStream(mtmp);
            mf.write((e.mime + "\n" + e.charset + "\n" + e.expires + "\n").getBytes(StandardCharsets.UTF_8));
            mf.flush();
            mf.close();
            File meta = new File(proxyCacheDir, key + ".meta");
            if (meta.exists()) meta.delete();
            if (!mtmp.renameTo(meta)) { mtmp.delete(); return; }
        } catch (Exception ignored) {
        } finally {
            if (tmp != null && tmp.exists()) tmp.delete();
            if (mtmp != null && mtmp.exists()) mtmp.delete();
        }
        cacheWrites++;
        if (cacheWrites % 32 == 0) trimDiskCache();
    }

    private void trimDiskCache() {
        try {
            if (proxyCacheDir == null) return;
            File[] files = proxyCacheDir.listFiles();
            if (files == null) return;
            long total = 0;
            for (File f : files) total += f.length();
            if (total <= CACHE_MAX_BYTES) return;
            Arrays.sort(files, new Comparator<File>() {
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            long limit = CACHE_MAX_BYTES * 2 / 3;
            for (int i = 0; i < files.length && total > limit; i++) {
                File f = files[i];
                long len = f.length();
                if (f.delete()) total -= len;
            }
        } catch (Exception ignored) {
        }
    }

    /* ------------------------------ JS 桥 ------------------------------ */

    private String saveFile(String name, String base64, String mime) {
        JSONObject out = new JSONObject();
        try {
            String safe = name == null ? "file.bin" : name.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_");
            if (safe.isEmpty()) safe = "file.bin";
            byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
            String type = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
            String location;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                cv.put(MediaStore.Downloads.MIME_TYPE, type);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/南宫漫画");
                cv.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (item == null) throw new Exception("无法创建下载条目");
                OutputStream os = getContentResolver().openOutputStream(item);
                os.write(data);
                os.flush();
                os.close();
                cv.clear();
                cv.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(item, cv, null, null);
                location = Environment.DIRECTORY_DOWNLOADS + "/南宫漫画/" + safe;
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(
                        Environment.DIRECTORY_DOWNLOADS), "南宫漫画");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, safe);
                FileOutputStream fos = new FileOutputStream(f);
                fos.write(data);
                fos.flush();
                fos.close();
                location = f.getAbsolutePath();
            }
            out.put("ok", true);
            out.put("path", location);
        } catch (Exception e) {
            try {
                // 回退：应用专属外部目录（无需存储权限）
                String safe = name == null ? "file.bin" : name.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_");
                byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = getFilesDir();
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, safe);
                FileOutputStream fos = new FileOutputStream(f);
                fos.write(data);
                fos.flush();
                fos.close();
                out.put("ok", true);
                out.put("path", f.getAbsolutePath());
                out.put("fallback", true);
            } catch (Exception e2) {
                try {
                    out.put("ok", false);
                    out.put("error", String.valueOf(e2));
                } catch (Exception ignored) {
                }
            }
        }
        return out.toString();
    }

    private class Bridge {
        @JavascriptInterface
        public boolean isNative() {
            return true;
        }

        @JavascriptInterface
        public String getInfo() {
            JSONObject o = new JSONObject();
            try {
                o.put("native", true);
                o.put("platform", "android");
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("model", Build.MODEL);
                String ver = "1.0.4";
                try {
                    ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                } catch (Exception ignored) {
                }
                o.put("version", ver);
                o.put("provider", Build.MANUFACTURER);
            } catch (Exception ignored) {
            }
            return o.toString();
        }

        @JavascriptInterface
        public void toast(final String msg) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, msg == null ? "" : msg, Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String saveFile(String name, String base64, String mime) {
            return MainActivity.this.saveFile(name, base64, mime);
        }

        /** 黑白主题切换时同步状态栏 / 导航栏 / WebView 底色。mode: dark | light */
        @JavascriptInterface
        public void setTheme(final String mode) {
            final boolean light = "light".equals(mode);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    lightTheme = light;
                    int bgColor = light ? 0xFFF5F5F7 : 0xFF0E0E12;
                    if (webView != null) webView.setBackgroundColor(bgColor);
                    if (getWindow() != null) {
                        getWindow().setStatusBarColor(bgColor);
                        getWindow().setNavigationBarColor(bgColor);
                        if (customView == null && !nativeFullscreen) applySystemUi(false);
                    }
                }
            });
        }

        /** 横屏全屏：on=true 锁横屏 + 隐藏系统栏；on=false 恢复竖屏与状态栏 */
        @JavascriptInterface
        public void setFullscreen(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    nativeFullscreen = on;
                    if (on) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                        applySystemUi(true);
                    } else {
                        if (customView == null) {
                            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                            applySystemUi(false);
                        }
                    }
                }
            });
        }

        /** 视频播放时保持屏幕常亮 */
        @JavascriptInterface
        public void setKeepScreenOn(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) webView.setKeepScreenOn(on);
                }
            });
        }

        /** 漫画 / 小说阅读器打开且启用音量键控制时，由前端调用开启；关闭阅读器或禁用时传 false */
        @JavascriptInterface
        public void setVolumeKeyNav(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    volumeKeyNav = on;
                }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            try {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                        } catch (Exception ignored) {
                        }
                    }
                });
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void shareText(final String text) {
            try {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(i, "分享"));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
                if (v != null && ms > 0) {
                    v.vibrate(Math.min(ms, 200));
                }
            } catch (Exception ignored) {
            }
        }
    }
}
