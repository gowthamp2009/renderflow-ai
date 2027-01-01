package ai.renderflow.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.view.Menu;
import android.view.MenuItem;
import android.view.ViewGroup;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * RenderFlow AI for Android.
 *
 * Two ways to use it:
 *  - Offline mode (no PC): assets/offline.html renders a captioned 9:16 video entirely on the
 *    phone. The phone's TextToSpeech engine narrates each line (synthesizeToFile -> WAV, streamed
 *    to JavaScript), the page encodes H.264/AAC with WebCodecs and muxes an MP4, and this class
 *    saves it to Downloads/RenderFlow/ via MediaStore.
 *  - Studio mode (PC engine): the WebView talks to the RenderFlow server on the same Wi-Fi
 *    (full Python/Kokoro/Whisper/Chrome 3D/ffmpeg pipeline stays on the PC).
 * First launch shows setup.html where the user can open Offline mode or enter the PC address.
 */
public class MainActivity extends Activity {
  private static final String PREFS = "renderflow";
  private static final String KEY_URL = "server_url";
  private static final int REQ_FILE = 1001;
  private static final int REQ_STORAGE = 1002;

  private WebView web;
  private ValueCallback<Uri[]> filePathCallback;

  // On-device offline rendering support.
  private TextToSpeech tts;
  private volatile boolean ttsInitDone = false;
  private volatile boolean ttsReady = false;
  private volatile String ttsError = null;
  private final List<TtsRequest> ttsQueue = new ArrayList<TtsRequest>();
  private FileOutputStream offlineOut;
  private File offlineTmp;
  private String offlineName;
  private Uri lastSavedUri;
  private final Handler ui = new Handler(Looper.getMainLooper());

  private static class TtsRequest {
    final String id;
    final String text;
    final double rate;
    TtsRequest(String id, String text, double rate) { this.id = id; this.text = text; this.rate = rate; }
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);

    web = new WebView(this);
    web.setBackgroundColor(Color.parseColor("#06070a"));

    FrameLayout root = new FrameLayout(this);
    root.addView(web, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(root);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(true);
    s.setAllowContentAccess(true);
    s.setLoadWithOverviewMode(true);
    s.setUseWideViewPort(true);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

    web.addJavascriptInterface(new Bridge(), "RenderFlowNative");

    web.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        String scheme = u.getScheme();
        if ("http".equals(scheme) || "https".equals(scheme) || "file".equals(scheme)) return false;
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) { }
        return true;
      }

      @Override
      public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request == null || !request.isForMainFrame()) return;
        Uri u = request.getUrl();
        if (u != null && "file".equals(u.getScheme())) return;
        String failed = u != null ? u.toString() : "";
        String detail = error != null ? String.valueOf(error.getDescription()) : "";
        view.loadUrl("file:///android_asset/error.html?url=" + Uri.encode(failed)
            + "&detail=" + Uri.encode(detail));
      }
    });

    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                       FileChooserParams params) {
        if (filePathCallback != null) filePathCallback.onReceiveValue(null);
        filePathCallback = callback;
        Intent intent;
        try {
          intent = params.createIntent();
        } catch (Exception e) {
          intent = new Intent(Intent.ACTION_GET_CONTENT);
          intent.setType("*/*");
        }
        try {
          startActivityForResult(Intent.createChooser(intent, "Choose file"), REQ_FILE);
        } catch (Exception e) {
          filePathCallback = null;
          Toast.makeText(MainActivity.this, "No file picker available", Toast.LENGTH_SHORT).show();
          return false;
        }
        return true;
      }
    });

    web.setDownloadListener(new DownloadListener() {
      @Override
      public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                  String mimetype, long contentLength) {
        try {
          DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
          req.addRequestHeader("User-Agent", userAgent);
          if (mimetype != null && !mimetype.isEmpty()) req.setMimeType(mimetype);
          req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
          String name = URLUtil.guessFileName(url, contentDisposition, mimetype);
          if (Build.VERSION.SDK_INT >= 29) {
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "RenderFlow/" + name);
          } else {
            req.setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, name);
          }
          DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
          dm.enqueue(req);
          Toast.makeText(MainActivity.this, "Downloading " + name, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
          try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
          } catch (Exception ignored) { }
        }
      }
    });

    initTts();

    String saved = prefs().getString(KEY_URL, null);
    if (saved != null && !saved.isEmpty()) {
      web.loadUrl(saved);
    } else {
      openSetup();
    }
  }

  private SharedPreferences prefs() {
    return getSharedPreferences(PREFS, MODE_PRIVATE);
  }

  private void openSetup() {
    web.loadUrl("file:///android_asset/setup.html");
  }

  private void openOffline() {
    if (Build.VERSION.SDK_INT < 29
        && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
      try {
        requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, REQ_STORAGE);
      } catch (Exception ignored) { }
    }
    web.loadUrl("file:///android_asset/offline.html");
  }

  /* ------------------------------------------------------------------ TextToSpeech bridge */

  private void initTts() {
    try {
      tts = new TextToSpeech(getApplicationContext(), new TextToSpeech.OnInitListener() {
        @Override public void onInit(int status) {
          if (status == TextToSpeech.SUCCESS && tts != null) {
            try {
              int r = tts.setLanguage(Locale.US);
              if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.getDefault());
              }
            } catch (Exception ignored) { }
            try {
              tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String utteranceId) { }
                @Override public void onDone(String utteranceId) { deliverTts(utteranceId, null); }
                @Override public void onError(String utteranceId) {
                  deliverTts(utteranceId, "Phone text-to-speech failed for this line");
                }
                @Override public void onError(String utteranceId, int code) {
                  deliverTts(utteranceId, "Phone text-to-speech failed (code " + code + ")");
                }
              });
            } catch (Exception e) {
              ttsError = "Text-to-speech listener error: " + e.getMessage();
            }
            ttsReady = ttsError == null;
          } else {
            ttsError = "No usable text-to-speech engine on this device";
          }
          ttsInitDone = true;
          runUi(new Runnable() { @Override public void run() { runPendingTts(); } });
        }
      });
    } catch (Exception e) {
      tts = null;
      ttsInitDone = true;
      ttsReady = false;
      ttsError = "Text-to-speech is not available: " + e.getMessage();
    }
  }

  private void runUi(Runnable r) {
    if (Looper.myLooper() == Looper.getMainLooper()) r.run(); else ui.post(r);
  }

  private void evalJs(final String js) {
    if (web == null) return;
    web.evaluateJavascript(js, null);
  }

  private void runPendingTts() {
    if (!ttsInitDone || ttsQueue.isEmpty()) return;
    List<TtsRequest> copy = new ArrayList<TtsRequest>(ttsQueue);
    ttsQueue.clear();
    for (TtsRequest req : copy) {
      if (!ttsReady || tts == null) {
        failTts(req.id, ttsError != null ? ttsError : "Text-to-speech engine unavailable");
      } else {
        runTts(req);
      }
    }
  }

  private static String safeName(String s) {
    if (s == null) return "x";
    String out = s.replaceAll("[^A-Za-z0-9_.-]", "_");
    return out.length() > 60 ? out.substring(0, 60) : out;
  }

  private File ttsFile(String id) {
    File dir = new File(getCacheDir(), "offline-tts");
    if (!dir.exists()) dir.mkdirs();
    return new File(dir, safeName(id) + ".wav");
  }

  private void runTts(TtsRequest req) {
    try {
      float rate = (float) Math.max(0.5, Math.min(2.0, req.rate));
      tts.setSpeechRate(rate);
      File f = ttsFile(req.id);
      if (f.exists()) f.delete();
      int res = tts.synthesizeToFile(req.text, null, f, req.id);
      if (res != TextToSpeech.SUCCESS) failTts(req.id, "Phone text-to-speech rejected this line");
    } catch (Exception e) {
      failTts(req.id, "Text-to-speech error: " + e.getMessage());
    }
  }

  private void deliverTts(final String utteranceId, final String error) {
    if (error != null) { failTts(utteranceId, error); return; }
    final File f = ttsFile(utteranceId);
    new Thread(new Runnable() {
      @Override public void run() {
        try {
          if (!f.exists() || f.length() == 0) {
            failTts(utteranceId, "Phone text-to-speech produced no audio for this line");
            return;
          }
          byte[] bytes = readBytes(f);
          f.delete();
          final String b64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
          final String idq = JSONObject.quote(utteranceId);
          final int chunk = 65536;
          int seq = 0;
          for (int off = 0; off < b64.length(); off += chunk) {
            final String part = b64.substring(off, Math.min(b64.length(), off + chunk));
            final int s = seq++;
            ui.post(new Runnable() {
              @Override public void run() {
                evalJs("window.__rfTtsChunk&&window.__rfTtsChunk(" + idq + "," + s + "," + JSONObject.quote(part) + ")");
              }
            });
          }
          ui.post(new Runnable() {
            @Override public void run() {
              evalJs("window.__rfTtsDone&&window.__rfTtsDone(" + idq + ",null)");
            }
          });
        } catch (Exception e) {
          failTts(utteranceId, "Could not read text-to-speech audio: " + e.getMessage());
        }
      }
    }, "rf-tts-read").start();
  }

  private void failTts(final String id, final String msg) {
    ui.post(new Runnable() {
      @Override public void run() {
        evalJs("window.__rfTtsDone&&window.__rfTtsDone(" + JSONObject.quote(id) + ","
            + JSONObject.quote(msg == null ? "Text-to-speech failed" : msg) + ")");
      }
    });
  }

  private static byte[] readBytes(File f) throws IOException {
    InputStream in = new FileInputStream(f);
    try {
      int len = (int) Math.min(f.length(), Integer.MAX_VALUE);
      byte[] buf = new byte[Math.max(len, 0)];
      int off = 0;
      while (off < buf.length) {
        int r = in.read(buf, off, buf.length - off);
        if (r < 0) break;
        off += r;
      }
      if (off == buf.length) return buf;
      byte[] out = new byte[off];
      System.arraycopy(buf, 0, out, 0, off);
      return out;
    } finally {
      try { in.close(); } catch (Exception ignored) { }
    }
  }

  /* ------------------------------------------------------------------ offline file writer */

  private void closeOfflineOut() {
    if (offlineOut != null) {
      try { offlineOut.flush(); } catch (Exception ignored) { }
      try { offlineOut.close(); } catch (Exception ignored) { }
      offlineOut = null;
    }
  }

  private static void copyFile(File src, OutputStream os) throws IOException {
    InputStream in = new FileInputStream(src);
    try {
      byte[] buf = new byte[64 * 1024];
      int n;
      while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
      os.flush();
    } finally {
      try { in.close(); } catch (Exception ignored) { }
    }
  }

  private String saveOfflineToDownloads(File src) throws IOException {
    String name = offlineName != null ? offlineName : "RenderFlow-Offline.mp4";
    if (Build.VERSION.SDK_INT >= 29) {
      ContentValues v = new ContentValues();
      v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
      v.put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4");
      v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RenderFlow");
      v.put(MediaStore.MediaColumns.IS_PENDING, 1);
      Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
      if (uri == null) throw new IOException("Could not create the Downloads entry");
      OutputStream os = getContentResolver().openOutputStream(uri);
      if (os == null) {
        getContentResolver().delete(uri, null, null);
        throw new IOException("Could not open the Downloads entry");
      }
      try { copyFile(src, os); } finally { try { os.close(); } catch (Exception ignored) { } }
      ContentValues done = new ContentValues();
      done.put(MediaStore.MediaColumns.IS_PENDING, 0);
      getContentResolver().update(uri, done, null, null);
      lastSavedUri = uri;
      src.delete();
      return Environment.DIRECTORY_DOWNLOADS + "/RenderFlow/" + name;
    }
    boolean canPublic = checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        == PackageManager.PERMISSION_GRANTED;
    File base;
    if (canPublic) {
      base = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
    } else {
      File ext = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
      base = ext != null ? ext : getFilesDir();
    }
    File dir = new File(base, "RenderFlow");
    if (!dir.exists() && !dir.mkdirs()) throw new IOException("Could not create " + dir.getAbsolutePath());
    File out = new File(dir, name);
    OutputStream os = new FileOutputStream(out);
    try { copyFile(src, os); } finally { try { os.close(); } catch (Exception ignored) { } }
    lastSavedUri = null;
    src.delete();
    return (canPublic ? Environment.DIRECTORY_DOWNLOADS : "App storage") + "/RenderFlow/" + name;
  }

  /** Accepts "192.168.1.20:8787", "http://host:8787/" etc. Returns a clean http(s) base URL or null. */
  static String normalizeUrl(String input) {
    if (input == null) return null;
    String v = input.trim();
    if (v.isEmpty()) return null;
    if (!v.startsWith("http://") && !v.startsWith("https://")) {
      if (v.contains("://")) return null;
      v = "http://" + v;
    }
    Uri u;
    try {
      u = Uri.parse(v);
    } catch (Exception e) {
      return null;
    }
    if (u.getHost() == null || u.getHost().isEmpty()) return null;
    while (v.endsWith("/")) v = v.substring(0, v.length() - 1);
    return v;
  }

  class Bridge {
    @JavascriptInterface
    public void connect(String input) {
      final String url = normalizeUrl(input);
      runOnUiThread(new Runnable() {
        @Override public void run() {
          if (url == null) {
            Toast.makeText(MainActivity.this,
                "Enter a valid address like 192.168.1.20:8787", Toast.LENGTH_LONG).show();
            return;
          }
          prefs().edit().putString(KEY_URL, url).apply();
          web.loadUrl(url);
        }
      });
    }

    @JavascriptInterface
    public String savedUrl() {
      String s = prefs().getString(KEY_URL, "");
      return s == null ? "" : s;
    }

    @JavascriptInterface
    public void reload() {
      runOnUiThread(new Runnable() {
        @Override public void run() {
          String s = prefs().getString(KEY_URL, null);
          if (s != null && !s.isEmpty()) web.loadUrl(s); else openSetup();
        }
      });
    }

    @JavascriptInterface
    public void openSetup() {
      runOnUiThread(new Runnable() {
        @Override public void run() { MainActivity.this.openSetup(); }
      });
    }

    @JavascriptInterface
    public void openExternal(final String url) {
      runOnUiThread(new Runnable() {
        @Override public void run() {
          try {
            String v = normalizeUrl(url);
            if (v != null && (v.startsWith("http://") || v.startsWith("https://"))) {
              startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(v)));
            }
          } catch (Exception ignored) { }
        }
      });
    }

    @JavascriptInterface
    public void forgetServer() {
      runOnUiThread(new Runnable() {
        @Override public void run() {
          prefs().edit().remove(KEY_URL).apply();
          openSetup();
        }
      });
    }

    @JavascriptInterface
    public void toast(final String msg) {
      runOnUiThread(new Runnable() {
        @Override public void run() {
          Toast.makeText(MainActivity.this, String.valueOf(msg), Toast.LENGTH_SHORT).show();
        }
      });
    }

    // ---- Offline mode (on-phone rendering, no PC) ----

    @JavascriptInterface
    public void openOffline() {
      runOnUiThread(new Runnable() {
        @Override public void run() { MainActivity.this.openOffline(); }
      });
    }

    @JavascriptInterface
    public String ttsStatus() {
      if (tts == null) return "failed:" + (ttsError != null ? ttsError : "Text-to-speech is not available on this device");
      if (!ttsInitDone) return "pending";
      if (!ttsReady) return "failed:" + (ttsError != null ? ttsError : "Text-to-speech engine unavailable");
      return "ready";
    }

    @JavascriptInterface
    public void ttsSpeak(final String reqId, final String text, final double rate) {
      final TtsRequest req = new TtsRequest(reqId, text == null ? "" : text, rate);
      final Runnable task = new Runnable() {
        @Override public void run() {
          if (tts == null) {
            failTts(req.id, ttsError != null ? ttsError : "Text-to-speech is not available on this device");
            return;
          }
          if (!ttsInitDone) { ttsQueue.add(req); return; }
          if (!ttsReady) {
            failTts(req.id, ttsError != null ? ttsError : "Text-to-speech engine unavailable");
            return;
          }
          runTts(req);
        }
      };
      if (Looper.myLooper() == Looper.getMainLooper()) task.run(); else ui.post(task);
    }

    @JavascriptInterface
    public String offlineBegin(String name) {
      try {
        closeOfflineOut();
        if (offlineTmp != null && offlineTmp.exists()) offlineTmp.delete();
        File dir = new File(getCacheDir(), "offline-render");
        if (!dir.exists() && !dir.mkdirs()) return "ERR:Could not create the temporary folder";
        offlineTmp = new File(dir, "render-" + System.currentTimeMillis() + ".mp4");
        offlineOut = new FileOutputStream(offlineTmp);
        String n = name == null ? "" : name.replaceAll("[^A-Za-z0-9_.-]", "_");
        if (n.isEmpty()) n = "RenderFlow-Offline.mp4";
        if (!n.toLowerCase(Locale.US).endsWith(".mp4")) n = n + ".mp4";
        if (n.length() > 90) n = n.substring(0, 86) + ".mp4";
        offlineName = n;
        return "OK";
      } catch (Exception e) {
        return "ERR:" + (e.getMessage() != null ? e.getMessage() : "Could not start saving");
      }
    }

    @JavascriptInterface
    public String offlineChunk(String b64) {
      if (offlineOut == null) return "ERR:Output file is not open";
      try {
        byte[] data = Base64.decode(b64, Base64.DEFAULT);
        offlineOut.write(data);
        return "OK";
      } catch (Exception e) {
        return "ERR:" + (e.getMessage() != null ? e.getMessage() : "Write failed");
      }
    }

    @JavascriptInterface
    public String offlineEnd() {
      try {
        if (offlineOut == null || offlineTmp == null) return "ERR:No video was written";
        closeOfflineOut();
        File src = offlineTmp;
        if (!src.exists() || src.length() == 0) {
          src.delete();
          offlineTmp = null;
          return "ERR:No video data was written";
        }
        String saved = saveOfflineToDownloads(src);
        offlineTmp = null;
        return saved;
      } catch (Exception e) {
        return "ERR:" + (e.getMessage() != null ? e.getMessage() : "Could not save the video");
      }
    }

    @JavascriptInterface
    public void offlineAbort() {
      closeOfflineOut();
      if (offlineTmp != null) {
        try { offlineTmp.delete(); } catch (Exception ignored) { }
        offlineTmp = null;
      }
    }

    @JavascriptInterface
    public void shareLast() {
      final Uri uri = lastSavedUri;
      runOnUiThread(new Runnable() {
        @Override public void run() {
          if (uri == null) {
            Toast.makeText(MainActivity.this,
                "Saved in app storage - open the file from there to share it", Toast.LENGTH_LONG).show();
            return;
          }
          try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("video/mp4");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(send, "Share video"));
          } catch (Exception e) {
            Toast.makeText(MainActivity.this, "No app available to share", Toast.LENGTH_SHORT).show();
          }
        }
      });
    }
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    if (requestCode == REQ_FILE) {
      if (filePathCallback != null) {
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
          if (data.getClipData() != null) {
            int n = data.getClipData().getItemCount();
            results = new Uri[n];
            for (int i = 0; i < n; i++) results[i] = data.getClipData().getItemAt(i).getUri();
          } else if (data.getData() != null) {
            results = new Uri[] { data.getData() };
          }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
      }
      return;
    }
    super.onActivityResult(requestCode, resultCode, data);
  }

  @Override
  public boolean onCreateOptionsMenu(Menu menu) {
    menu.add(0, 4, 0, "Offline mode (on phone)");
    menu.add(0, 1, 1, "Server settings");
    menu.add(0, 2, 2, "Reload");
    menu.add(0, 3, 3, "Open in browser");
    return true;
  }

  @Override
  public boolean onOptionsItemSelected(MenuItem item) {
    switch (item.getItemId()) {
      case 4:
        openOffline();
        return true;
      case 1:
        openSetup();
        return true;
      case 2:
        web.reload();
        return true;
      case 3: {
        String s = prefs().getString(KEY_URL, null);
        if (s != null) {
          try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(s)));
          } catch (Exception ignored) { }
        }
        return true;
      }
      default:
        return super.onOptionsItemSelected(item);
    }
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) {
      web.goBack();
      return;
    }
    String cur = web.getUrl();
    boolean onLocalPage = cur != null && cur.startsWith("file:///android_asset/");
    if (onLocalPage && prefs().getString(KEY_URL, null) != null) {
      new AlertDialog.Builder(this)
          .setTitle("RenderFlow AI")
          .setMessage("Close the app?")
          .setPositiveButton("Exit", new DialogInterface.OnClickListener() {
            @Override public void onClick(DialogInterface d, int w) { finish(); }
          })
          .setNegativeButton("Cancel", null)
          .show();
      return;
    }
    super.onBackPressed();
  }

  @Override
  protected void onDestroy() {
    if (tts != null) {
      try { tts.stop(); } catch (Exception ignored) { }
      try { tts.shutdown(); } catch (Exception ignored) { }
      tts = null;
    }
    closeOfflineOut();
    if (offlineTmp != null) {
      try { offlineTmp.delete(); } catch (Exception ignored) { }
      offlineTmp = null;
    }
    if (web != null) {
      web.destroy();
      web = null;
    }
    super.onDestroy();
  }
}
