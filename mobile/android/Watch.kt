package com.atlasaicommand.mobile

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import java.io.File
import java.io.IOException
import java.io.Reader
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread
import org.json.JSONObject

/** The PC whose questions this phone waits for, such as "https://192.168.1.20:47800", and the sign-in the web view has for it. */
internal data class Watched(val pc: String, val cookie: String)

/** What was switched on, in the private folder of the app. MainActivity writes it, and Watch works by it. No file: nothing is watched. */
internal object Watching {
  private fun file(context: Context) = File(context.filesDir, "watch.json")

  /**
   * The address of a page, if it is one the app may open: the same as is_on() and is_private() in address.rs. Encrypted when the
   * certificate of that PC is known, and only then. It is put together anew from its numbers, so that nothing else can hide in it.
   */
  fun origin(context: Context, url: String?): String? {
    val at = Uri.parse(url ?: return null)
    val (a, b, c, d, port) = Regex("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{4,5})").matchEntire(at.encodedAuthority ?: "")
      ?.destructured?.toList()?.map { it.toInt() } ?: return null
    val home = a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 100 && b in 64..127)
    if (!home || b > 255 || c > 255 || d > 255 || port !in 1024..65535) return null
    val pc = "$a.$b.$c.$d:$port"
    val scheme = if (OwnPc.has(context, pc)) "https" else "http"
    return if (at.scheme == scheme) "$scheme://$pc" else null
  }

  /** any: also when the certificate of that PC was taken off the phone in the meantime. */
  fun read(context: Context, any: Boolean = false): Watched? = try {
    val all = JSONObject(file(context).readText())
    val pc = all.getString("pc")
    if (any || origin(context, pc) == pc) Watched(pc, all.getString("cookie")) else null
  } catch (e: Exception) {
    null
  }

  fun write(context: Context, watched: Watched) {
    val beside = File(context.filesDir, "watch.new")
    beside.writeText(JSONObject().put("pc", watched.pc).put("cookie", watched.cookie).toString())
    if (!beside.renameTo(file(context))) throw IOException("it could not be written down")
  }

  fun end(context: Context) {
    file(context).delete()
  }
}

/**
 * Says when Atlas needs an answer, when work has ended, and what Atlas says by itself: reminders, the summary of the day, and what it keeps an eye on. There is no server in between, so the phone itself keeps one quiet line
 * open to the PC. Off until it is switched on in the menu of the PC's page.
 *
 * It runs as a program of its own (android:process in prepare.mjs): it goes on when the app is swiped away, and when it breaks down,
 * the app does not. It holds no wake lock: while the phone sleeps deeply, news may come late.
 */
class Watch : Service() {
  private class Ask(val id: String, val title: String)
  private class Done(val id: String, val title: String, val ok: Boolean)

  /** Something Atlas says by itself. buttons: it is a reminder that can be put off or ticked off without the PIN. */
  private class Said(val id: String, val title: String, val text: String, val buttons: Boolean)

  /** Going on makes no sense. The words are for the person. */
  private class Out(val words: String, val old: Boolean) : Exception(words)

  /** The PC said no to what was sent. */
  private class Refused(val code: Int) : IOException("code $code")

  private val main = Handler(Looper.getMainLooper())
  private var notes: NotificationManager? = null
  private var line: Line? = null
  private var asks: List<Ask>? = null

  /** It is quiet on the PC: questions come without a sound. */
  private var quiet = false

  /** Questions that were shown once. One that was swiped away does not come back by itself. */
  private val shown = mutableSetOf<String>()
  private var front = false
  private var name = ""
  private var reached = true

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    try {
      val notes = getSystemService(NotificationManager::class.java)
      this.notes = notes
      notes.createNotificationChannel(NotificationChannel(WATCHING, "Watching your PC", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
      notes.createNotificationChannel(NotificationChannel(QUESTIONS, "Questions", NotificationManager.IMPORTANCE_HIGH))
      notes.createNotificationChannel(NotificationChannel(FINISHED, "Finished work", NotificationManager.IMPORTANCE_DEFAULT))
      notes.createNotificationChannel(NotificationChannel(HOME, "Reminders and Home", NotificationManager.IMPORTANCE_HIGH))
      getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
    } catch (e: Exception) {
      Log.w("Atlas", "Watching begins without all it needs", e)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      if (intent?.action == OFF) return quit(null)
      val now = Watching.read(this) ?: return quit(null)
      // Android may refuse this when it starts the service again by itself. Then it goes on when the app is opened.
      if (Build.VERSION.SDK_INT >= 34) startForeground(WATCH, watching(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(WATCH, watching())
      if (intent?.hasExtra(FRONT) == true) front = intent.getBooleanExtra(FRONT, false)
      if (line?.who != now) {
        // Another PC knows nothing of the reminders of this one.
        if (line != null && line?.who?.pc?.substringAfter("//") != now.pc.substringAfter("//")) clear(true)
        line?.end()
        asks = null
        shown.clear()
        name = ""
        reached = true
        line = Line(now).also { it.start() }
      } else if (front) {
        line?.hurry(false)
      }
      if (intent?.action == TEND) tend(intent.data)
      // A moment later, so that a question does not flash up when somebody only looks away from the app for a second.
      if (front) show() else main.postDelayed({ show() }, 3000)
      return START_STICKY
    } catch (e: Throwable) {
      Log.w("Atlas", "Watching could not begin", e)
      stopSelf()
      return START_NOT_STICKY
    }
  }

  private fun quit(words: String?): Int {
    Watching.end(this)
    if (words != null) try {
      notes?.notify(TOLD, note(FINISHED, words, "Atlas").build())
    } catch (e: Exception) {
      Log.w("Atlas", "It could not be said", e)
    }
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    main.removeCallbacksAndMessages(null)
    line?.end()
    line = null
    try {
      getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    } catch (e: Exception) {
      // It was never registered.
    }
    clear(true)
    super.onDestroy()
  }

  // ---------- what is shown

  /** all: also what Atlas said by itself. That stays when the app is opened, because no page shows a reminder that was due. */
  private fun clear(all: Boolean) {
    try {
      notes?.activeNotifications?.filter { it.id == ASKS || it.id == DONE || (all && it.id == SAID) }?.forEach { notes?.cancel(it.tag, it.id) }
    } catch (e: Exception) {
      Log.w("Atlas", "Notifications could not be taken away", e)
    }
  }

  /** The app is in front with the page of this PC, which shows everything itself. Asked of Android too: the app may have ended without a word. */
  private fun inFront() = front && try {
    getSystemService(ActivityManager::class.java).runningAppProcesses.orEmpty()
      .any { it.processName == packageName && it.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND }
  } catch (e: Exception) {
    false
  }

  /** Makes the notifications match the questions that wait. One that was answered elsewhere goes. */
  private fun show() {
    val open = asks ?: return
    try {
      if (inFront()) {
        shown.clear()
        return clear(false)
      }
      val ids = open.map { it.id }.toSet()
      shown.retainAll(ids)
      notes?.activeNotifications?.filter { it.id == ASKS && it.tag !in ids }?.forEach { notes?.cancel(it.tag, ASKS) }
      for (ask in open) if (shown.add(ask.id)) {
        val hidden = note(QUESTIONS, "Atlas needs your answer", null).build()
        val note = note(QUESTIONS, "Atlas needs your answer", ask.title).setPublicVersion(hidden).setCategory(Notification.CATEGORY_REMINDER)
        // One of a group whose first one alone may ring, and there is none: that is how Android keeps a single one silent.
        if (quiet) note.setGroup("quiet").setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
        notes?.notify(ask.id, ASKS, note.build())
      }
    } catch (e: Exception) {
      Log.w("Atlas", "A question could not be shown", e)
    }
  }

  private fun finished(all: List<Done>) {
    if (inFront()) return
    for (done in all) try {
      val hidden = note(FINISHED, "Atlas has finished something", null).build()
      notes?.notify(done.id, DONE, note(FINISHED, (if (done.ok) "Finished: " else "Did not finish: ") + done.title, null).setPublicVersion(hidden).build())
    } catch (e: Exception) {
      Log.w("Atlas", "Finished work could not be shown", e)
    }
  }

  /** Also while the app is in front: a reminder is meant for this very minute, whatever page is open. */
  private fun told(all: List<Said>) {
    for (said in all) try {
      notes?.notify(said.id, SAID, note(said).build())
    } catch (e: Exception) {
      Log.w("Atlas", "A reminder could not be shown", e)
    }
  }

  private fun note(said: Said): Notification.Builder {
    val note = note(HOME, said.title, said.text).setStyle(Notification.BigTextStyle().bigText(said.text))
      .setPublicVersion(note(HOME, said.title, null).build()).setCategory(Notification.CATEGORY_REMINDER)
    if (said.buttons) for ((words, what) in listOf("Done" to "done", "In 10 minutes" to "later")) {
      // The address makes each button one of its own. It leads only to this service, which nobody else may start.
      val press = Intent(this, Watch::class.java).setAction(TEND).setData(Uri.parse("reminder:${said.id}/$what"))
      note.addAction(Notification.Action.Builder(null, words, PendingIntent.getService(this, 0, press, PendingIntent.FLAG_IMMUTABLE)).build())
    }
    return note
  }

  /** A button of a reminder was pressed. What did not work is said in its place, with the words of the reminder. */
  private fun tend(what: Uri?) {
    val (id, how) = Regex("([0-9a-f]{12})/(done|later)").matchEntire(what?.schemeSpecificPart ?: return)?.destructured ?: return
    val line = line ?: return
    val words = notes?.activeNotifications?.find { it.id == SAID && it.tag == id }?.notification?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: ""
    notes?.cancel(id, SAID)
    thread {
      val bad = try {
        line.send("/api/owner/told/$id", JSONObject().put("later", how == "later"))
        return@thread
      } catch (e: Exception) {
        Log.i("Atlas", "The PC did not take it: $e")
        (e as? Refused)?.code ?: 0
      }
      // Gone on the PC already: then there is nothing left to tick off.
      if (bad == 404 && how == "done") return@thread
      val why = if (bad == 423) "Your PC asks for the PIN. Tap to open Atlas." else if (bad == 0) "Your PC could not be reached. Try again." else "That did not work. Tap to open Atlas."
      main.post { if (this.line === line) told(listOf(Said(id, "Reminder", "$why\n$words".trim(), bad == 0))) }
    }
  }

  /** A tap opens the app at the PC (MainActivity.kt), where the question shows itself. */
  private fun note(channel: String, title: String, words: String?): Notification.Builder {
    val open = Intent(this, MainActivity::class.java).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return Notification.Builder(this, channel)
      .setSmallIcon(R.drawable.ic_atlas)
      .setContentTitle(title)
      .setContentText(words)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
  }

  private fun watching(): Notification {
    val pc = name.ifEmpty { "your PC" }
    val off = PendingIntent.getService(this, 0, Intent(this, Watch::class.java).setAction(OFF), PendingIntent.FLAG_IMMUTABLE)
    val note = note(WATCHING, if (reached) "Watching $pc" else "Can't reach $pc right now", if (reached) null else "Atlas tries again by itself.")
      .setPublicVersion(Notification.Builder(this, WATCHING).setSmallIcon(R.drawable.ic_atlas).setContentTitle("Watching your PC").build())
      .setAutoCancel(false).setOngoing(true).setShowWhen(false)
      .addAction(Notification.Action.Builder(null, "Turn off", off).build())
    if (Build.VERSION.SDK_INT >= 31) note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    return note.build()
  }

  private fun tell(name: String, reached: Boolean) {
    if (name == this.name && reached == this.reached) return
    this.name = name
    this.reached = reached
    try {
      notes?.notify(WATCH, watching())
    } catch (e: Exception) {
      Log.w("Atlas", "The state could not be shown", e)
    }
  }

  // ---------- the line to the PC

  private val network = object : ConnectivityManager.NetworkCallback() {
    private var last: Network? = null
    override fun onAvailable(network: Network) {
      // On another network the old line is dead, but nobody says so.
      val other = last != null && last != network
      last = network
      line?.hurry(other)
    }
    override fun onBlockedStatusChanged(network: Network, blocked: Boolean) {
      if (!blocked) line?.hurry(false)
    }
  }

  private inner class Line(val who: Watched) : Thread("atlas-watch") {
    @Volatile private var over = false
    @Volatile private var open: HttpURLConnection? = null
    private val bell = Object()
    private var rung = false

    /** Says something on the thread of the service, unless this line has ended by then. */
    private fun say(what: () -> Unit) = main.post { if (!over) what() }

    fun end() {
      over = true
      hurry(true)
    }

    /** Do not wait for the next try. drop: the line that is open is not to be trusted. */
    fun hurry(drop: Boolean) {
      synchronized(bell) {
        rung = true
        bell.notifyAll()
      }
      // Never on the main thread: closing an encrypted line sends something.
      if (drop) open?.let { old -> thread { try { old.disconnect() } catch (e: Exception) { /* it was closed already */ } } }
    }

    override fun run() {
      var tries = 0
      while (!over) {
        val began = SystemClock.elapsedRealtime()
        try {
          follow()
        } catch (e: Out) {
          // Where the page of the PC is open, it says itself that nobody is signed in.
          say { quit(if (e.old || !inFront()) e.words else null) }
          return
        } catch (e: Throwable) {
          if (!over) Log.i("Atlas", "The line to the PC ended: $e")
        }
        if (over) return
        // The certificate was taken off the phone, or it was switched off without a word.
        if (Watching.read(this@Watch) != who) {
          say { if (Watching.read(this@Watch) == null) quit(null) }
          return
        }
        // Only a line that held for a while counts as a good one.
        if (SystemClock.elapsedRealtime() - began > 90_000) tries = 0
        val rang = synchronized(bell) {
          val until = SystemClock.elapsedRealtime() + PAUSES[minOf(tries, PAUSES.size - 1)] * 1000L
          while (!rung) {
            val left = until - SystemClock.elapsedRealtime()
            if (left <= 0) break
            bell.wait(left)
          }
          rung.also { rung = false }
        }
        tries = if (rang) 1 else tries + 1
        if (tries == 3) say { tell(this@Watch.name, false) }
      }
    }

    /** One line, from its beginning to its end. */
    private fun follow() {
      val me = get("/api/me")
      if (!me.optBoolean("owner")) throw Out(SIGNED_OUT, false)
      val rig = me.optString("rig").filter { !it.isISOControl() && Character.getType(it) != Character.FORMAT.toInt() }.take(60)
      val line = ask("/api/events?only=owner", 60_000)      // the PC says something every 25 seconds
      try {
        line.inputStream.reader().buffered().use { words ->
          news()
          say { tell(rig, true) }
          var last = SystemClock.elapsedRealtime()
          while (!over) {
            if ((next(words) ?: return) != "event: owner") continue
            // While Atlas works, much changes at once. One look at it is enough.
            val rest = last + 1500 - SystemClock.elapsedRealtime()
            if (rest > 0) sleep(rest)
            while (words.ready()) next(words) ?: return
            if (over) return
            last = SystemClock.elapsedRealtime()
            news()
          }
        }
      } finally {
        line.disconnect()
      }
    }

    /** The next row. Rows may be very long (whole answers), and only short ones matter here. */
    private fun next(words: Reader): String? {
      val row = StringBuilder()
      while (true) {
        val c = words.read()
        if (c < 0) return null
        if (c == '\n'.code) return row.toString()
        if (row.length < 100) row.append(c.toChar())
      }
    }

    private fun news() {
      val file = File(filesDir, "watch-since.json")
      // By the clock of the PC. The first time only the clock is taken: what ended before is no news.
      val since = try {
        JSONObject(file.readText()).let { if (it.getString("pc") == who.pc) it.getLong("at") else 0L }
      } catch (e: Exception) {
        0L
      }
      val now = get("/api/owner/news?since=$since")
      val open = rows(now, "asks").map { Ask(it.getString("id"), short(it.optString("title"))) }
      val done = if (since == 0L) emptyList() else rows(now, "done").filter { it.optLong("at") > since }.map { Done(it.getString("id"), short(it.optString("title")), it.optBoolean("ok", true)) }
      val told = if (since == 0L) emptyList() else rows(now, "told").filter { it.optLong("at") > since }
        .map { Said(it.getString("id"), short(it.optString("title")), lines(it.optString("text")), it.optBoolean("buttons") && ID.matches(it.getString("id"))) }
      val at = now.optLong("at")
      if (at > 0 && at != since) try {
        file.writeText(JSONObject().put("pc", who.pc).put("at", at).toString())
      } catch (e: IOException) {
        Log.w("Atlas", "The time could not be written down", e)
      }
      say {
        asks = open
        quiet = now.optBoolean("quiet")
        show()
        finished(done)
        told(told)
      }
    }

    private fun rows(all: JSONObject, name: String) = all.optJSONArray(name).let { l -> (0 until minOf(l?.length() ?: 0, 30)).mapNotNull { l?.optJSONObject(it) } }
    private fun short(words: String) = words.replace(Regex("\\s+"), " ").trim().take(200)
    private fun lines(words: String) = words.lines().map { short(it) }.filter { it.isNotEmpty() }.take(8).joinToString("\n")

    /** Sends something small. It throws when the PC did not take it. */
    fun send(path: String, what: JSONObject) = ask(path, 20_000, what.toString().toByteArray()).disconnect()

    private fun get(path: String): JSONObject {
      val line = ask(path, 20_000)
      try {
        val text = line.inputStream.reader().use { r ->
          val all = StringBuilder()
          val part = CharArray(8192)
          while (true) {
            val n = r.read(part)
            if (n < 0) break
            all.append(part, 0, n)
            if (all.length > 1_000_000) throw IOException("too long")
          }
          all.toString()
        }
        return JSONObject(text)
      } finally {
        line.disconnect()
      }
    }

    /** Plain http goes only through a VPN, which encrypts it. Without one the sign-in would go in the open to whoever has this address on the network the phone is in now. */
    private fun closed() = who.pc.startsWith("https://") || getSystemService(ConnectivityManager::class.java).let { it.getNetworkCapabilities(it.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }

    private fun ask(path: String, silence: Int, what: ByteArray? = null): HttpURLConnection {
      if (!closed()) throw IOException("Tailscale or the VPN is off")
      val line = URL(who.pc + path).openConnection() as HttpURLConnection
      if (line is HttpsURLConnection) OwnPc.only(this@Watch, line)
      line.instanceFollowRedirects = false
      line.useCaches = false
      line.connectTimeout = 10_000
      line.readTimeout = silence
      line.setRequestProperty("Cookie", who.cookie)
      line.setRequestProperty("Accept-Encoding", "identity")      // packed, an event could wait for the next one
      if (what == null) open = line
      if (over) throw IOException("switched off")
      if (what != null) {
        line.doOutput = true
        line.setRequestProperty("Content-Type", "application/json")
        line.setFixedLengthStreamingMode(what.size)      // and so it is never sent twice
        line.outputStream.use { it.write(what) }
      }
      val code = line.responseCode
      if (code == 200) return line
      line.disconnect()
      if (what != null) throw Refused(code)
      if (code == 401) throw Out(SIGNED_OUT, false)
      // Before this it has said that this is the owner's phone, so the PC only does not know the question.
      if (code == 404 && path.startsWith("/api/owner/")) throw Out("Notifications need a newer Atlas on your PC. They are off now.", true)
      throw IOException("code $code")
    }
  }

  internal companion object {
    const val OFF = "com.atlasaicommand.mobile.OFF"
    const val OPEN = "com.atlasaicommand.mobile.OPEN"
    const val FRONT = "front"
    private const val TEND = "com.atlasaicommand.mobile.TEND"
    private const val WATCHING = "watching"
    private const val QUESTIONS = "questions"
    private const val FINISHED = "finished"
    private const val HOME = "home"
    private const val WATCH = 1
    private const val ASKS = 2
    private const val DONE = 3
    private const val TOLD = 4
    private const val SAID = 5
    private const val SIGNED_OUT = "This phone is no longer signed in"

    private val ID = Regex("[0-9a-f]{12}")

    /** Seconds between two tries. */
    private val PAUSES = intArrayOf(2, 5, 15, 30, 60, 120, 300)
  }
}
