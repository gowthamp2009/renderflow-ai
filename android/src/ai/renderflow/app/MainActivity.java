package ai.renderflow.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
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

/**
 * RenderFlow AI for Android.
 *
 * The rendering engine (Python/Kokoro/Whisper/Chrome/ffmpeg) runs on the user's PC; this app
 * is the portable Studio: a WebView that talks to the RenderFlow server on the same Wi-Fi.
 * First launch (and overflow menu > Server settings) shows a local setup page where the user
 * enters the PC's server address, e.g. 192.168.1.20:8787.
 */
public class MainActivity extends Activity {
  private static final String PREFS = "renderflow";
  private static final String KEY_URL = "server_url";
  private static final int REQ_FILE = 1001;

  private WebView web;
  private ValueCallback<Uri[]> filePathCallback;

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
    menu.add(0, 1, 0, "Server settings");
    menu.add(0, 2, 1, "Reload");
    menu.add(0, 3, 2, "Open in browser");
    return true;
  }

  @Override
  public boolean onOptionsItemSelected(MenuItem item) {
    switch (item.getItemId()) {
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
    if (web != null) {
      web.destroy();
      web = null;
    }
    super.onDestroy();
  }
}
