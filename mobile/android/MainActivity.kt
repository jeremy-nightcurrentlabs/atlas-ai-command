package com.atlasaicommand.mobile

import android.content.ContentValues
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.view.View
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/** What a phone needs beside the pages: room for the system bars, the question about the local network, the way back, and saving files. */
class MainActivity : TauriActivity() {
  private var page: WebView? = null
  private var asked = false

  /**
   * Android's own way back. First the page closes what lies over it (atlasBack in on-pc.js and app.js). Otherwise it leads from a PC
   * to the list, and from the list out of the app. Without this it went through every page seen before, and so from the list to a PC again.
   */
  private val back = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      val page = page
      // A page that hangs must not hold anybody: the second time it is not asked.
      if (page == null || asked) return leave()
      asked = true
      page.evaluateJavascript("!!window.atlasBack && window.atlasBack() === true") { closed ->
        if (asked && closed != "true") leave()
        asked = false
      }
    }
  }

  private fun leave() {
    asked = false
    val page = page
    if (page == null || Uri.parse(page.url ?: OWN_PAGE).host == Uri.parse(OWN_PAGE).host) moveTaskToBack(true) else page.loadUrl(OWN_PAGE)
  }

  /** The callback added last is asked first, and Tauri has one too. By the time a page is there, Tauri has added its own. */
  override fun onWebViewHistoryChanged(webView: WebView) {
    super.onWebViewHistoryChanged(webView)
    back.remove()
    onBackPressedDispatcher.addCallback(this, back)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val all = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(all) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    paint(resources.configuration)
    askForLocalNetwork()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    enableEdgeToEdge()
    paint(newConfig)
  }

  /** Android keeps the sign-in in memory for a while. Written now, it is still there when the app is swiped away. */
  override fun onPause() {
    CookieManager.getInstance().flush()
    super.onPause()
  }

  /** Behind the system bars: the colour of the page, Night or Day. */
  private fun paint(config: Configuration) {
    val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(if (night) "#080d1a" else "#f6f3ea"))
  }

  /** From Android 17 on, an app has to ask before it may reach another device on the home network. */
  private fun askForLocalNetwork() {
    if (Build.VERSION.SDK_INT >= 37 && checkSelfPermission(LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(arrayOf(LOCAL_NETWORK), 1)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
    webView.setDownloadListener { url, _, disposition, type, _ -> save(webView.url, url, disposition, type) }
  }

  /** Saves a file from the PC that is open, or one its page made, in Downloads. */
  private fun save(page: String?, url: String, disposition: String?, type: String?) {
    val from = Uri.parse(page ?: return)
    val own = url.startsWith("data:")
    // Only from the very PC whose page is shown: the sign-in goes along with this request.
    if (from.host == Uri.parse(OWN_PAGE).host || (!own && (Uri.parse(url).scheme != from.scheme || Uri.parse(url).encodedAuthority != from.encodedAuthority))) return
    val cookie = if (own) null else CookieManager.getInstance().getCookie(url)
    say("Saving the file.")
    thread {
      val words = try {
        val name = clean(if (own) nameIn(url) else named(disposition) ?: URLUtil.guessFileName(url, disposition, type))
        open(url, own, cookie).use { input -> write(name, input) }
        "Saved in Downloads: $name"
      } catch (e: Exception) {
        Log.w("Atlas", "A file could not be saved", e)
        "The file could not be saved. Try again."
      }
      runOnUiThread { say(words) }
    }
  }

  private fun open(url: String, own: Boolean, cookie: String?): InputStream {
    if (own) return ByteArrayInputStream(Base64.decode(Uri.decode(url.substringAfter(',')), Base64.DEFAULT))
    val line = URL(url).openConnection() as HttpURLConnection
    if (line is HttpsURLConnection) OwnPc.only(this, line)
    line.instanceFollowRedirects = false
    line.connectTimeout = 10_000
    line.readTimeout = 60_000
    if (cookie != null) line.setRequestProperty("Cookie", cookie)
    if (line.responseCode != 200) throw java.io.IOException("code ${line.responseCode}")
    return line.inputStream
  }

  /** The name the PC gives the file, in the form that keeps every letter. Older versions of Android do not read that form. */
  private fun named(disposition: String?) =
    Regex("filename\\*=UTF-8''([^;\\s]+)", RegexOption.IGNORE_CASE).find(disposition ?: "")?.let { Uri.decode(it.groupValues[1]) }

  private fun nameIn(url: String) = Uri.decode(url.substringBefore(',').substringAfter(";name=", "file.txt").substringBefore(';'))

  /** Only a name: no folders, nothing hidden, and not too long. */
  private fun clean(name: String): String {
    val short = name.substringAfterLast('/').substringAfterLast('\\')
      .filter { !it.isISOControl() && it !in "<>:\"|?*" && Character.getType(it) != Character.FORMAT.toInt() }
      .trim().trimStart('.').takeLast(100)
    return short.ifEmpty { "file" }
  }

  private fun write(name: String, input: InputStream) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, name)
        put(MediaStore.Downloads.MIME_TYPE, type ?: "application/octet-stream")
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val at = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw java.io.IOException("no place")
      try {
        (contentResolver.openOutputStream(at) ?: throw java.io.IOException("no place")).use { copy(input, it) }
        contentResolver.update(at, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
      } catch (e: Exception) {
        contentResolver.delete(at, null, null)
        throw e
      }
    } else {
      // Before Android 10 the shared folder needs a permission for all files. The app's own folder needs none.
      val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw java.io.IOException("no place")
      File(dir, name).outputStream().use { copy(input, it) }
    }
  }

  /** Atlas gives out 20 files of 5 MB at most for one answer. */
  private fun copy(input: InputStream, output: OutputStream) {
    val part = ByteArray(64 * 1024)
    var all = 0L
    while (true) {
      val n = input.read(part)
      if (n < 0) return
      all += n
      if (all > 200L * 1024 * 1024) throw java.io.IOException("too big")
      output.write(part, 0, n)
    }
  }

  private fun say(words: String) = Toast.makeText(this, words, Toast.LENGTH_LONG).show()

  private companion object {
    // By its name: the constant is missing in older SDKs.
    const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"

    // The same as HOME in lib.rs.
    const val OWN_PAGE = "http://tauri.localhost/"
  }
}
