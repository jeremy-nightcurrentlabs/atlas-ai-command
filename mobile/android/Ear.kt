package com.atlasaicommand.mobile

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Base64
import android.util.Log
import kotlin.concurrent.thread

/**
 * One turn of talking: the microphone as plain sound, a tenth of a second at a time, for a minute at most. Nothing of it is written down or
 * kept here, and no speech recognition of Android or Google is used. MainActivity.kt says who may be spoken to, and when.
 *
 * say("on", the speed), then say("sound", base64) for each piece, and at the end say("over", "end"), or say("no", "taken") when it did not work.
 * It is called from a thread of its own.
 */
internal class Ear(private val say: (String, String) -> Unit) {
  @Volatile private var on = true

  fun stop() {
    on = false
  }

  fun start() {
    thread(name = "atlas-ear") {
      var mic: AudioRecord? = null
      try {
        mic = open()
        if (mic == null) return@thread say("no", "taken")
        mic.startRecording()
        // Another app, or a phone call, has it.
        if (mic.recordingState != AudioRecord.RECORDSTATE_RECORDING) return@thread say("no", "taken")
        if (on) say("on", mic.sampleRate.toString())
        val piece = ByteArray(mic.sampleRate / 10 * 2)
        var left = mic.sampleRate * 2 * MOST_SECONDS
        while (on && left > 0) {
          val n = mic.read(piece, 0, piece.size)
          if (n <= 0) break
          left -= n
          if (on) say("sound", Base64.encodeToString(piece, 0, n, Base64.NO_WRAP))
        }
        if (on) say("over", "end")
      } catch (e: Throwable) {
        Log.w("Atlas", "The microphone stopped", e)
        if (on) say("no", "taken")
      } finally {
        try { mic?.release() } catch (e: Throwable) { Log.w("Atlas", "The microphone could not be given back", e) }
      }
    }
  }

  /** As the PC wants it, where the phone can: 16,000 times a second. Every phone can do the last one, and the page makes it fit. */
  @SuppressLint("MissingPermission")
  private fun open(): AudioRecord? {
    for (rate in intArrayOf(16_000, 48_000, 44_100)) {
      val least = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      if (least <= 0) continue
      // VOICE_RECOGNITION is only how the microphone is set: for speech, without effects. Nothing is recognised by it.
      val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, rate * 2))
      if (mic.state == AudioRecord.STATE_INITIALIZED) return mic
      mic.release()
    }
    return null
  }

  private companion object {
    const val MOST_SECONDS = 60
  }
}
