package com.nangong.manga;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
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

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
                return intercept(req.getUrl());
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
    public void onBackPressed() {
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

    private WebResourceResponse intercept(Uri uri) {
        if (!HOST.equals(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null || path.isEmpty()) path = "/";

        if (path.equals("/__proxy")) return proxy(uri);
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
            case 400: return "Bad Request";
            case 404: return "Not Found";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            default: return "Status";
        }
    }

    /**
     * 同源代理：
     * https://ngapp.local/__proxy?u=<urlencoded target>&h=<urlencoded json headers>&m=GET|POST&b=<base64 body>
     */
    private WebResourceResponse proxy(Uri uri) {
        String target = uri.getQueryParameter("u");
        if (target == null || target.isEmpty()) {
            return textResp(400, "text/plain", "missing u");
        }
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            return textResp(400, "text/plain", "bad url");
        }
        HttpURLConnection conn = null;
        try {
            String method = "GET";
            String m = uri.getQueryParameter("m");
            if ("POST".equalsIgnoreCase(m)) method = "POST";

            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestMethod(method);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,zh-TW;q=0.8");

            String hjson = uri.getQueryParameter("h");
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
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            if (is != null) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                is.close();
            }
            byte[] data = bos.toByteArray();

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

            Map<String, String> rh = new HashMap<>();
            rh.put("Access-Control-Allow-Origin", "*");
            String cc = conn.getHeaderField("Cache-Control");
            if (cc != null) rh.put("Cache-Control", cc);

            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = reasonOf(status);

            return new WebResourceResponse(mime, charset, status, reason,
                    rh, new ByteArrayInputStream(data));
        } catch (Exception e) {
            return textResp(502, "text/plain", "[proxy] " + e);
        } finally {
            if (conn != null) conn.disconnect();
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
                o.put("version", "1.0.0");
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
