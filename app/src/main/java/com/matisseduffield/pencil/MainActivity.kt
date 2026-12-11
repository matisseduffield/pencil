package com.matisseduffield.pencil

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.matisseduffield.pencil.updates.AppUpdates
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlinx.coroutines.launch

/**
 * Hosts the screens in web/ (bundled as assets) in a WebView. The asset loader serves them from a
 * real https origin that never changes, so what the screens save (rounds, courses, settings) stays put.
 *
 * The screens are drawn edge to edge and told how much room the status bar and the home bar take.
 * A message bridge, limited to that origin, lends them what a page can't do alone: the share sheet,
 * keeping the screen on while scoring, a tick under the thumb, and the round in a notification. The scan screen shows the camera
 * live in its own frame; the photo picker and the permission prompts are the phone's own.
 */
class MainActivity : ComponentActivity() {
    private companion object {
        const val APP_HOST = WebViewAssetLoader.DEFAULT_DOMAIN
        const val APP_ORIGIN = "https://$APP_HOST"
        const val BRIDGE_NAME = "pencilApp"
        const val STATE_URL = "url"

        // A card picture is a few hundred kilobytes and an export smaller still.
        const val MAX_SHARED_CHARS = 12 * 1024 * 1024
        val SHARED_TYPES = mapOf("image/png" to "png", "text/csv" to "csv", "application/json" to "json")

        // A scorecard photo taken in the camera app waits in the app's cache only as long as the
        // screen needs to read it.
        const val PHOTO_KEPT_MS = 2 * 60 * 1000L
    }

    private lateinit var web: WebView
    private val updates = AppUpdates(this)
    private val live = LiveRound(this)
    private var page: JavaScriptReplyProxy? = null
    private var startUrl = "$APP_ORIGIN/"
    private var started = false
    private var crashed = false
    private var insetJs = ""
    private var insetScript: ScriptHandler? = null

    // The file input on the scan screen: what it is waiting for, and where the camera puts a photo.
    private var chosen: ValueCallback<Array<Uri>>? = null
    private var photo: Uri? = null
    private val clearPhotos = Runnable { File(cacheDir, "camera").listFiles()?.forEach { it.delete() } }

    private var locationAnswer: GeolocationPermissions.Callback? = null
    private var locationOrigin: String? = null

    private val takePhoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        answerChooser(if (saved) photo else null)
        web.removeCallbacks(clearPhotos)
        web.postDelayed(clearPhotos, PHOTO_KEPT_MS)
    }
    private val pickPhoto = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        answerChooser(uri)
    }
    // Settings, Restore: the phone's own file picker, for a backup file saved earlier.
    private val pickFile = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        answerChooser(uri)
    }
    // The scan screen's own viewfinder: the page asks for the camera, and the phone asks the player once.
    private var cameraAsk: PermissionRequest? = null
    private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraAsk?.let { if (granted) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }
        cameraAsk = null
        sendInfo()
    }
    private val askLocation = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        locationAnswer?.invoke(locationOrigin, granted, false)
        locationAnswer = null
        sendInfo()
    }

    // The screens keep their own history, so Back walks it. With nothing behind, Back is left to
    // the system and its preview.
    private val pageBack = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (web.canGoBack()) web.goBack() else isEnabled = false
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Edge to edge, dark only: light icons in both bars, and no grey scrim over the tab bar.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false

        // Test builds can be looked into from a computer (chrome://inspect); released ones cannot.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val files = WebViewAssetLoader.AssetsPathHandler(this)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/") { path -> files.handle(path.ifEmpty { "index.html" }) }
            .build()

        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.page_bg))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.setGeolocationEnabled(true)
            settings.setSupportMultipleWindows(false)
            settings.setSupportZoom(false)
            settings.mediaPlaybackRequiresUserGesture = true
            // The scorecard's rows are sized to the type, so the type keeps its size.
            settings.textZoom = 100
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assets.shouldInterceptRequest(request.url)

                // If Android ends the page's renderer (low memory), start the screen again rather
                // than letting the whole app crash. After a real crash it starts from Home.
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    crashed = detail.didCrash()
                    recreate()
                    return true
                }

                // The app's own screens stay here. Privacy, Terms, the map credit and Feedback open
                // in the browser or the mail app. Nothing else is opened at all.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url
                    if (url.scheme == "https" && url.host == APP_HOST) return false
                    when (url.scheme) {
                        "https" -> runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                        "mailto" -> runCatching { startActivity(Intent(Intent.ACTION_SENDTO, url)) }
                    }
                    return true
                }

                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    pageBack.isEnabled = view.canGoBack()
                }

                // For a WebView too old to run a script before the page: set the insets once it is up.
                override fun onPageCommitVisible(view: WebView, url: String?) {
                    if (insetScript == null && insetJs.isNotEmpty()) view.evaluateJavascript(insetJs, null)
                }
            }

            webChromeClient = object : WebChromeClient() {
                // The two buttons on the scan screen: the shutter opens the phone's camera app, the
                // other opens the phone's photo picker. Either way the app gets one picture back.
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams,
                ): Boolean {
                    chosen?.onReceiveValue(null)
                    chosen = callback
                    try {
                        // (An app that declares the camera permission may only open the camera app once it is allowed.)
                        if (params.acceptTypes.any { it.contains("json") }) {
                            // File managers disagree about what kind of file a backup is, so any file may be chosen;
                            // the screens only accept one that reads as a Pencil backup.
                            pickFile.launch("*/*")
                        } else if (params.isCaptureEnabled && hasCameraApp() && cameraAllowed()) {
                            val dir = File(cacheDir, "camera").apply { mkdirs() }
                            dir.listFiles()?.forEach { it.delete() }
                            val file = File(dir, "card-${System.currentTimeMillis()}.jpg")
                            photo = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
                            takePhoto.launch(photo!!)
                        } else {
                            pickPhoto.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        }
                    } catch (e: Exception) {
                        answerChooser(null)
                    }
                    return true
                }

                // The live picture in the scan screen's frame. Only the app's own screens may have it, only
                // the camera (never the microphone), and only once the player has said yes to the phone.
                override fun onPermissionRequest(request: PermissionRequest) {
                    val own = request.origin.toString().trimEnd('/') == APP_ORIGIN
                    val wantsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    when {
                        !own || !wantsCamera || request.resources.size != 1 -> request.deny()
                        cameraAllowed() -> request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                        else -> {
                            cameraAsk?.deny()
                            cameraAsk = request
                            askCamera.launch(Manifest.permission.CAMERA)
                        }
                    }
                }

                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (cameraAsk === request) cameraAsk = null
                }

                // "Courses near me": the phone asks once; after that the answer is remembered by Android.
                override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                    when {
                        origin.trimEnd('/') != APP_ORIGIN -> callback.invoke(origin, false, false)
                        locationAllowed() -> callback.invoke(origin, true, false)
                        else -> {
                            locationAnswer?.invoke(locationOrigin, false, false)
                            locationOrigin = origin
                            locationAnswer = callback
                            askLocation.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
                        }
                    }
                }
            }
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.page_bg))
            addView(web)
        }
        // The page runs under the status bar and the home bar and is told their heights. Only the
        // keyboard, and bars or cut-outs at the sides, take room away from it.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, 0, bars.right, ime.bottom)
            val density = resources.displayMetrics.density
            setInsets(bars.top / density, if (ime.bottom > 0) 0f else bars.bottom / density)
            // The first screen is loaded once the insets are known, so it never jumps.
            if (!started) {
                started = true
                web.loadUrl(startUrl)
            }
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, BRIDGE_NAME, setOf(APP_ORIGIN)) { _, message, origin, isMainFrame, reply ->
                if (isMainFrame && origin == APP_ORIGIN.toUri()) onPageMessage(message, reply)
            }
        }
        onBackPressedDispatcher.addCallback(this, pageBack)

        // Started again (Android ended the app while it was away): reopen the screen it was on.
        savedInstanceState?.getString(STATE_URL)?.takeIf(::isOwnPage)?.let { startUrl = it }
        if (savedInstanceState == null) clearPhotos.run()

        updates.start(firstCreate = savedInstanceState == null)
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        web.resumeTimers()
        // Location may have been switched in Settings while the app was away.
        sendInfo()
        updates.onResume()
    }

    override fun onPause() {
        web.onPause()
        // Nothing runs in the background. A photo being read when the app is left carries on next time.
        if (chosen == null) web.pauseTimers()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!crashed) web.url?.takeIf(::isOwnPage)?.let { outState.putString(STATE_URL, it) }
    }

    override fun onDestroy() {
        web.removeCallbacks(clearPhotos)
        chosen?.onReceiveValue(null)
        chosen = null
        web.destroy()
        super.onDestroy()
    }

    /** Tells the screens how much room the status bar and the home bar take, in their own pixels. */
    @SuppressLint("RequiresFeature")
    private fun setInsets(top: Float, bottom: Float) {
        val js = String.format(
            Locale.US,
            "document.documentElement.style.setProperty('--sat','%.2fpx');document.documentElement.style.setProperty('--sab','%.2fpx');",
            top, bottom,
        )
        if (js == insetJs) return
        insetJs = js
        // Before a page starts, so its first frame is already in the right place; and now, for a page that is up.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            insetScript?.remove()
            insetScript = WebViewCompat.addDocumentStartJavaScript(web, js, setOf(APP_ORIGIN))
        }
        if (started) web.evaluateJavascript(js, null)
    }

    private fun answerChooser(uri: Uri?) {
        chosen?.onReceiveValue(uri?.let { arrayOf(it) })
        chosen = null
    }

    private fun hasCameraApp(): Boolean =
        Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(packageManager) != null

    private fun cameraAllowed(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun locationAllowed(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun onPageMessage(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val msg = runCatching { JSONObject(message.data ?: return) }.getOrNull() ?: return
        when (msg.optString("type")) {
            "hello" -> {
                page = reply
                sendInfo()
            }
            "share" -> runCatching {
                val send = Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, msg.optString("text").take(4000))
                startActivity(Intent.createChooser(send, null))
            }
            "shareFile" -> runCatching { shareFile(msg.optString("name"), msg.optString("mime"), msg.optString("data")) }
            // Settings, Erase: the last file handed to the share sheet and any card photo still held go too.
            "forget" -> runCatching {
                File(cacheDir, "shared").listFiles()?.forEach { it.delete() }
                File(cacheDir, "camera").listFiles()?.forEach { it.delete() }
            }
            // While the hole-by-hole screen is open, unless the player chose Auto-lock.
            "awake" -> runOnUiThread {
                if (msg.optBoolean("on")) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            // System touch feedback; Android skips it if touch feedback is switched off. A tap by default, a tick
            // for a small change, and from Android 11 its own "done" and "no" (a plain tap before that).
            "haptic" -> web.performHapticFeedback(
                when (msg.optString("kind")) {
                    "tick" -> HapticFeedbackConstants.CLOCK_TICK
                    "ok" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
                    "no" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.VIRTUAL_KEY
                },
            )
            // The page has seen real use: Google Play's own review sheet, if Play shows it.
            "review" -> StoreReview.ask(this)
            // The round being played, in a notification that stays while it does (null: none is on).
            "live" -> runOnUiThread { live.show(msg.optJSONObject("round")) }
            // Continue with Google, for the optional account: Google's token goes back to the page, which
            // sends it to the server. Apple is the iPhone app's only.
            "signIn" -> if (msg.optString("provider") == "google") {
                lifecycleScope.launch { runCatching { page?.postMessage(GoogleSignIn.run(this@MainActivity).toString()) } }
            } else {
                runCatching { page?.postMessage(JSONObject().put("type", "signIn").put("provider", msg.optString("provider")).put("error", "unavailable").toString()) }
            }
        }
    }

    /**
     * A card picture, the spreadsheet export or a backup, written to the app's cache and handed to
     * the share sheet. Only those three kinds of file, and only one is kept at a time.
     */
    private fun shareFile(name: String, mime: String, data: String) {
        val ext = SHARED_TYPES[mime] ?: return
        if (data.isEmpty() || data.length > MAX_SHARED_CHARS) return
        val bytes = Base64.decode(data, Base64.DEFAULT)
        val dir = File(cacheDir, "shared").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val stem = name.substringBeforeLast('.').replace(Regex("[^A-Za-z0-9 _-]"), "").trim().take(60).ifEmpty { "pencil" }
        val file = File(dir, "$stem.$ext").apply { writeBytes(bytes) }
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType(mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(null, uri)
        startActivity(Intent.createChooser(send, null))
    }

    /** Only the bundled screens themselves, never another site, are reopened after a restart. */
    private fun isOwnPage(url: String): Boolean {
        val uri = url.toUri()
        return uri.scheme == "https" && uri.host == APP_HOST
    }

    /** The app's version, and whether location and the camera are already allowed, for the screens that show or use them. */
    @SuppressLint("RequiresFeature")
    private fun sendInfo() {
        val info = JSONObject()
            .put("type", "info")
            .put("version", BuildConfig.VERSION_NAME)
            .put("location", locationAllowed())
            .put("camera", cameraAllowed())
            // The ways into an account this app can do itself (email is always there).
            .put("signIn", org.json.JSONArray(if (GoogleSignIn.available) listOf("google") else emptyList<String>()))
        runCatching { page?.postMessage(info.toString()) }
    }
}
