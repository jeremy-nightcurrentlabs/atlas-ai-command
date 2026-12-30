package com.atlasaicommand.mobile

import android.content.Context
import android.net.Uri
import android.net.http.SslCertificate
import java.io.File
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import org.json.JSONObject

/**
 * Your own PCs encrypt with a certificate they signed themselves. The app learned which one it is with your code
 * (src-tauri/src/look.rs) and wrote it down (src-tauri/src/pins.rs). Only that very certificate is accepted, at that address.
 */
internal object OwnPc {
  private fun certificate(context: Context, address: String?): ByteArray? = try {
    val hex = JSONObject(File(context.dataDir, "pins.json").readText()).optString(address ?: "")
    if (hex.isEmpty() || hex.length % 2 != 0) null else hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
  } catch (e: Exception) {
    null
  }

  fun has(context: Context, address: String) = certificate(context, address) != null

  /** The web view does not know this certificate. Is it the one of the PC at that address? */
  fun knows(context: Context, url: String?, shown: SslCertificate?): Boolean {
    val at = Uri.parse(url ?: return false)
    val own = certificate(context, at.encodedAuthority) ?: return false
    // By way of its saved form, because asking for it directly needs Android 10.
    val der = SslCertificate.saveState(shown ?: return false)?.getByteArray("x509-certificate")
    return at.scheme == "https" && der != null && own.contentEquals(der)
  }

  /** For a file: this line takes that one certificate and no other, not even one that a company vouches for. */
  fun only(context: Context, line: HttpsURLConnection) {
    val own = certificate(context, line.url.authority) ?: throw CertificateException("no certificate is known for this PC")
    val trust = object : X509TrustManager {
      override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
        if (chain.isEmpty() || !own.contentEquals(chain[0].encoded)) throw CertificateException("this is not the certificate of your PC")
      }
      override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) = throw CertificateException("never asked")
      override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
    }
    line.sslSocketFactory = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory
    // The certificate itself was compared, to the last byte, so the name in it adds nothing.
    line.setHostnameVerifier { _, _ -> true }
  }
}
