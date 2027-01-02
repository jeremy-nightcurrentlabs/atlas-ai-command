package com.atlasaicommand.mobile

import android.Manifest
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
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

/** What a phone needs beside the pages: room for the system bars, the question about the local network, the way back, saving files, switching notifications (Watch.kt), and the microphone (Ear.kt). */
class MainActivity : TauriActivity() {
  private var page: WebView? = null
  private var asked = false
  private var resumed = false
  private var touched = 0L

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
    tend()
    if (here() != hears) quiet("left")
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
    if (savedInstanceState == null) bring(intent)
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
    resumed = false
    quiet("left")
    tend()
  }

  override fun onResume() {
    super.onResume()
    resumed = true
    tend()
    waits?.let { hear(it) }
  }

  override fun onUserInteraction() {
    super.onUserInteraction()
    touched = SystemClock.elapsedRealtime()
  }

  // ---------- notifications: Watch.kt does the work, this only switches it

  /**
   * Called by lib.rs. "on", "off" and "ask" come from the page of a PC, which has no say in the address: it is always the page that is
   * shown. "gone 1.2.3.4:47800" comes from the app itself, when a PC is taken off the list.
   */
  fun atlasNotify(what: String) {
    try {
      when {
        what.startsWith("gone ") -> if (Watching.read(this, true)?.pc?.substringAfter("//") == what.substring(5)) unwatch()
        what == "ask" -> { tend(); answer() }
        !byHand() -> Log.w("Atlas", "The page wanted to switch notifications without a touch")
        what == "on" -> askThenWatch()
        what == "off" -> if (here() != null && Watching.read(this)?.pc == here()) { unwatch(); say("Notifications are off."); answer() }
      }
    } catch (e: Throwable) {
      Log.w("Atlas", "Notifications could not be switched", e)
    }
  }

  private fun here() = Watching.origin(this, page?.url)

  /** One touch switches once. A screen reader or a switch presses without touching the app, so with one of them this can not be told. */
  private fun byHand(): Boolean {
    val by = SystemClock.elapsedRealtime() - touched < 3000 || getSystemService(AccessibilityManager::class.java).isEnabled
    touched = -3000
    return by
  }

  private fun askThenWatch() {
    val pc = here() ?: return
    if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(NOTIFY) == PackageManager.PERMISSION_GRANTED) return watch(pc, false)
    val began = SystemClock.elapsedRealtime()
    // Android asks twice at most. After that the answer is no at once, and only its settings help.
    requestPermissions(arrayOf(NOTIFY)) { _ -> watch(pc, SystemClock.elapsedRealtime() - began > 700) }
  }

  private fun watch(pc: String, refused: Boolean) {
    try {
      if (here() != pc) return
      if (!getSystemService(NotificationManager::class.java).areNotificationsEnabled()) {
        say("Android does not let Atlas show notifications. You can allow it in the settings of your phone.")
        if (!refused) startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
        return
      }
      val cookie = CookieManager.getInstance().getCookie("$pc/") ?: return
      Watching.write(this, Watched(pc, cookie))
      tend()
      say("Notifications are on for this PC.")
      answer()
    } catch (e: Throwable) {
      Log.w("Atlas", "Notifications could not be switched on", e)
    }
  }

  private fun unwatch() {
    Watching.end(this)
    stopService(Intent(this, Watch::class.java))
  }

  /** Tells the page of the PC what its row in the menu has to say (on-pc.js). */
  private fun answer() {
    val on = here() != null && Watching.read(this)?.pc == here()
    page?.evaluateJavascript("window.atlasNotify && window.atlasNotify($on)", null)
  }

  /**
   * Keeps what is watched up to date: the sign-in may have changed or ended, and the PC may have begun to encrypt. And it tells the
   * service whether the page of that PC is in front. The service starts here again too, after a restart of the phone for example.
   */
  private fun tend() {
    try {
      val on = Watching.read(this) ?: return
      if (!getSystemService(NotificationManager::class.java).areNotificationsEnabled()) return unwatch()
      val here = here()
      val pc = if (here?.substringAfter("//") == on.pc.substringAfter("//")) here ?: on.pc else on.pc
      // Signed out on this phone: that needs no words.
      val now = Watched(pc, CookieManager.getInstance().getCookie("$pc/") ?: return unwatch())
      if (now != on) Watching.write(this, now)
      // Not startForegroundService: Android ends an app that begins with it and then may not go on. In front, this is enough.
      startService(Intent(this, Watch::class.java).putExtra(Watch.FRONT, resumed && here == pc))
    } catch (e: Throwable) {
      Log.w("Atlas", "Watching could not be brought up to date", e)
    }
  }

  // ---------- the microphone: Ear.kt records, and the page of the PC that is shown gets the sound (src/ui/member/voice.js)

  private var ear: Ear? = null

  /** The PC whose page is being spoken to. */
  private var hears: String? = null

  /** The PC that may be spoken to as soon as the question of Android has gone from the screen. */
  private var waits: String? = null
  private var sign: View? = null

  /**
   * Called by lib.rs. "on" and "off" come from the page of a PC, which has no say in the address: it is always the page that is shown.
   * It can only begin after a touch, in front, and once the person has allowed this very PC. "gone 1.2.3.4:47800" comes from the app
   * itself, when a PC is taken off the list.
   */
  fun atlasMic(what: String) {
    try {
      when {
        what.startsWith("gone ") -> allowed().edit().remove(what.substring(5)).apply()
        what == "off" -> quiet("")
        what != "on" -> Unit
        !byHand() -> {
          Log.w("Atlas", "The page wanted to listen without a touch")
          here()?.let { tell(it, "no", "cancel") }
        }
        else -> here()?.let { askThenHear(it) }
      }
    } catch (e: Throwable) {
      Log.w("Atlas", "The microphone could not be used", e)
      quiet("")
      here()?.let { tell(it, "no", "taken") }
    }
  }

  /** The PCs that may be spoken to. Without it, a yes for your own PC would count for every other one you open. */
  private fun allowed() = getSharedPreferences("microphone", Context.MODE_PRIVATE)
  private fun mayHear() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

  private fun askThenHear(pc: String) {
    val name = pc.substringAfter("//")
    quiet("")
    if (mayHear()) {
      if (allowed().getBoolean(name, false)) return hear(pc)
      AlertDialog.Builder(this).setTitle("Talk to this PC?")
        .setMessage("What you say goes to the PC at $name, and nowhere else. The microphone is on only after you press it.")
        .setPositiveButton("Allow") { _, _ -> allow(name); hear(pc) }
        .setNegativeButton("Cancel") { _, _ -> tell(pc, "no", "cancel") }
        .setOnCancelListener { tell(pc, "no", "cancel") }
        .show()
      return
    }
    // Android asks twice at most. After that the answer is no at once, and only its settings help: the page says so.
    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { _ ->
      if (mayHear()) { allow(name); hear(pc) } else tell(pc, "no", "refused")
    }
  }

  private fun allow(name: String) = allowed().edit().putBoolean(name, true).apply()

  private fun hear(pc: String) {
    waits = null
    if (here() != pc) return
    // The question of Android lies over the app, and its answer comes before the app is in front again.
    if (!resumed) {
      waits = pc
      return
    }
    quiet("")
    hears = pc
    var mine: Ear? = null
    mine = Ear { what, more ->
      runOnUiThread {
        // Only while it is still wanted, so that nothing of an earlier one arrives in the next.
        if (ear === mine && ear != null) {
          tell(pc, what, more)
          if (what != "on" && what != "sound") quiet("")
        }
      }
    }
    ear = mine
    page?.keepScreenOn = true
    // From Android 12 on, the system itself shows that the microphone is on, whatever the page does.
    if (Build.VERSION.SDK_INT < 31) show()
    mine.start()
  }

  /** Ends it. why: what the page is told, if anything. */
  private fun quiet(why: String) {
    val was = ear
    val pc = hears
    ear = null
    hears = null
    // The question of Android may be why the app is not in front. Then it is still waited for.
    if (why.isEmpty()) waits = null
    if (was == null) return
    was.stop()
    page?.keepScreenOn = false
    (sign?.parent as? FrameLayout)?.removeView(sign)
    sign = null
    if (why.isNotEmpty() && pc != null) tell(pc, "over", why)
  }

  private fun show() {
    val all = findViewById<FrameLayout>(android.R.id.content)
    val dots = resources.displayMetrics.density
    sign = TextView(this).apply {
      text = "The microphone is on"
      setTextColor(Color.WHITE)
      setBackgroundColor(Color.parseColor("#a81846"))
      setPadding((12 * dots).toInt(), (4 * dots).toInt(), (12 * dots).toInt(), (4 * dots).toInt())
    }
    all.addView(sign, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
  }

  /** Hands something to the page of that PC and to no other: the page itself looks at its address once more. more: letters of base64, a number or one of our own words. */
  private fun tell(pc: String, what: String, more: String) {
    if (here() != pc) return quiet("")
    val mine = ear
    page?.evaluateJavascript("location.origin === '$pc' && !!window.atlasHeard && window.atlasHeard('$what', '$more') === true") {
      // The page was loaded anew, or does not want it any more.
      if (it != "true" && mine != null && ear === mine) quiet("")
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    bring(intent)
  }

  /** A notification was touched: show the PC it is about. Which one that is stands in the app's own file, not in what was sent. */
  private fun bring(intent: Intent?) {
    if (intent?.action != Watch.OPEN || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val pc = Watching.read(this)?.pc ?: return
    val all = findViewById<View>(android.R.id.content)
    var left = 40
    var opened = false
    var again = 0
    fun step() {
      if (left-- <= 0 || isDestroyed || here() == pc) return
      val page = page
      val url = page?.url
      if (page != null && url != null) {
        if (Uri.parse(url).host != Uri.parse(OWN_PAGE).host) {
          // Another PC is open. The way leads over the list, because only the app's own page may open one.
          if (again-- <= 0) {
            again = 10
            opened = false
            page.loadUrl(OWN_PAGE)
          }
        } else if (!opened) {
          page.evaluateJavascript("!!window.atlasOpen && window.atlasOpen('${pc.substringAfter("//")}')") { if (it == "true") opened = true }
        }
      }
      all.postDelayed(::step, 500)
    }
    step()
  }

  /** Behind the system bars: the colour of the page, Night or Day. */
  private fun paint(config: Configuration) {
    val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(if (night) "#090c14" else "#f6f7f9"))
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
    // By its name as well: it is new in Android 13.
    const val NOTIFY = "android.permission.POST_NOTIFICATIONS"

    // By its name: the constant is missing in older SDKs.
    const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"

    // The same as HOME in lib.rs.
    const val OWN_PAGE = "http://tauri.localhost/"
  }
}
