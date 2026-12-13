package com.matisseduffield.pencil

import android.Manifest
import android.app.AlertDialog
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * The round being played, in a notification that stays while the round does: your score against par,
 * the hole being played, and your partners' scores. On Android 16 and later it asks to be shown as a
 * Live Update, with your score in a chip in the status bar; before that it is an ordinary pinned
 * notification. The screens send what to show after each change, or null when no round is on.
 *
 * The phone's permission to post notifications is asked for once, the first time a round is on.
 * Saying no is respected: the app never asks again, and Settings can turn it on later.
 */
class LiveRound(private val activity: ComponentActivity) {
    private companion object {
        const val CHANNEL = "round"
        const val ID = 1
        const val ASKED = "askedNotifications"
        const val ASKED_LIVE = "askedLiveUpdates"
        // Notification.EXTRA_REQUEST_PROMOTED_ONGOING, by its value: the constant is newer than the SDK the app is built with.
        const val PROMOTED = "android.requestPromotedOngoing"
        const val ACCENT = 0xFFFF8C4A.toInt()
        // The holes still to play: as quiet a grey as Android lets a piece be (it lifts anything fainter).
        const val AHEAD = 0xFF747478.toInt()
        // What the notification keeps to itself either side of the bar, and the gap between two pieces, in dp.
        const val BAR_MARGINS = 100f
        const val BAR_GAP = 4f
    }

    // Looked up when first used: this is made with the activity, before it can hand out system services.
    private val manager by lazy { activity.getSystemService(NotificationManager::class.java) }
    private var waiting: JSONObject? = null
    // The round this notification was last put up for, and a round whose notification the player swiped away:
    // as on the iPhone, that one is not put back while the app runs.
    private var shownFor: String? = null
    private var shownAt = 0L
    private var off: String? = null
    private val ask = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val card = waiting
        waiting = null
        if (granted && card != null) post(card)
    }

    fun show(card: JSONObject?) {
        if (card == null) {
            waiting = null
            shownFor = null
            manager.cancel(ID)
            return
        }
        val id = card.optString("id")
        // Put up for this round before and no longer there: the player swiped it away (or it timed out). The phone
        // lists a notification a moment after it is posted, so one posted in the last few seconds is not judged.
        if (shownFor == id && System.currentTimeMillis() - shownAt > 3000 && manager.activeNotifications.none { it.id == ID }) off = id
        if (off == id) return
        if (!allowed()) {
            waiting = card
            val prefs = activity.getPreferences(Context.MODE_PRIVATE)
            if (Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean(ASKED, false)) {
                prefs.edit().putBoolean(ASKED, true).apply()
                ask.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            return
        }
        post(card)
    }

    private fun allowed(): Boolean = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun post(card: JSONObject) {
        if (manager.getNotificationChannel(CHANNEL) == null) {
            // Low: it appears and changes without a sound or a banner. (A Live Update only needs more than Minimum.)
            val channel = NotificationChannel(CHANNEL, activity.getString(R.string.round_channel), NotificationManager.IMPORTANCE_LOW)
            channel.description = activity.getString(R.string.round_channel_about)
            channel.setShowBadge(false)
            manager.createNotificationChannel(channel)
        }
        val me = card.optJSONObject("me") ?: return
        val score = me.optString("score")
        val thru = me.optInt("thru")
        val hole = card.optInt("hole")
        val par = card.optInt("par")

        // Your score leads, as on the iPhone's lock screen card: "+6 thru 10" as the title, then the hole being
        // played and your partners' scores, and the course in the header. Plain text only: a Live Update (and the
        // phone makers' capsules built on it, such as ColorOS's Fluid Cloud) draws its own layout around it.
        val others = card.optJSONArray("others")
        val partners = (0 until minOf(3, others?.length() ?: 0)).mapNotNull { others?.optJSONObject(it) }
        val holes = card.optInt("holes")
        val where = "Hole $hole" + (if (par > 0) " · Par $par" else "")
        val title = when {
            thru == 0 -> where
            thru >= holes -> "$score · all $holes"
            else -> "$score thru $thru"
        }
        // Partners are named once one of them has a score. Before the first hole and after the last there is
        // no hole to name under the title: the bar says the rest.
        val line = if (partners.none { it.optInt("thru") > 0 }) ""
        else partners.joinToString(" · ") { it.optString("name") + " " + it.optString("score") }
        val text = when {
            thru == 0 || thru >= holes -> line
            line.isNotEmpty() -> "$where · $line"
            else -> where
        }

        val open = PendingIntent.getActivity(
            activity, 0,
            Intent(activity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = Notification.Builder(activity, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_round)
            .setColor(ACCENT)
            .setContentTitle(title)
            .setContentText(text)
            .setSubText(card.optString("course"))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            // As long as the iPhone keeps a Live Activity: if the app is never opened again, it goes.
            .setTimeoutAfter(8 * 60 * 60 * 1000L)
            .setCategory(Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        // Android 16: the nine being played as a row of even pieces, a hole each, in the app's colours.
        val strip = card.optString("strip")
        // TRYOUT: looks to compare on the emulator, picked by the made-up round's id. Removed before release.
        val look = card.optString("id")
        if (look == "v2") builder.setContentTitle(android.text.SpannableString(title).apply {
            setSpan(android.text.style.TypefaceSpan("serif"), 0, length, 0)
        })
        if (look == "v3") {
            val dots = android.text.SpannableStringBuilder(if (text.isEmpty()) "" else text + "\n")
            strip.forEachIndexed { i, c ->
                if (i == 9) dots.append("  ")
                val from = dots.length
                dots.append("\u25CF ")
                dots.setSpan(android.text.style.ForegroundColorSpan(tint(c)), from, from + 1, 0)
            }
            builder.setStyle(Notification.BigTextStyle().bigText(dots))
        } else
        if (Build.VERSION.SDK_INT >= 36 && strip.isNotEmpty()) builder.setStyle(pieces(strip, card.optInt("at"), look == "v2"))
        else builder.setStyle(Notification.BigTextStyle().bigText(text))
        builder.extras.putBoolean(PROMOTED, true)
        // The few characters in the status bar chip, where the phone has one: your score.
        // (Android 16 QPR1's Builder.setShortCriticalText(String), newer than the SDK the app is built with.)
        if (Build.VERSION.SDK_INT >= 36 && thru > 0) runCatching {
            val set = runCatching { Notification.Builder::class.java.getMethod("setShortCriticalText", String::class.java) }
                .getOrElse { Notification.Builder::class.java.getMethod("setShortCriticalText", CharSequence::class.java) }
            set.invoke(builder, score)
        }
        runCatching { manager.notify(ID, builder.build()) }.onSuccess {
            shownFor = card.optString("id")
            shownAt = System.currentTimeMillis()
            offerLiveUpdates()
        }
    }

    /**
     * Some phones keep Live Updates off for an app until the player turns them on (ColorOS, for its Fluid Cloud
     * capsule, and the player can turn them off on any phone). Then the round is only an ordinary notification.
     * The first time that is so, say what it would look like and offer the switch, once: no is respected.
     */
    private fun offerLiveUpdates() {
        if (Build.VERSION.SDK_INT < 36 || activity.isFinishing) return
        val prefs = activity.getPreferences(Context.MODE_PRIVATE)
        if (prefs.getBoolean(ASKED_LIVE, false)) return
        // NotificationManager.canPostPromotedNotifications(), looked up by name as setShortCriticalText is.
        val can = runCatching { NotificationManager::class.java.getMethod("canPostPromotedNotifications").invoke(manager) as Boolean }
            .getOrNull() ?: return
        if (can) return
        prefs.edit().putBoolean(ASKED_LIVE, true).apply()
        AlertDialog.Builder(activity)
            .setTitle(R.string.live_offer_title)
            .setMessage(R.string.live_offer_text)
            .setPositiveButton(R.string.live_offer_yes) { _, _ -> openLiveSettings() }
            .setNegativeButton(R.string.live_offer_no, null)
            .show()
    }

    private fun openLiveSettings() {
        val pkg = activity.packageName
        // Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS, by its value; else the app's notification settings.
        val tries = listOf(
            Intent("android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS").putExtra(Settings.EXTRA_APP_PACKAGE, pkg),
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg),
        )
        for (intent in tries) if (runCatching { activity.startActivity(intent) }.isSuccess) return
    }

    /** A hole's colour, as in the app (src/lib.js): u under par, p par, b bogey, d double, w worse, n no par, - not yet. */
    private fun tint(c: Char): Int = when (c) {
        'u' -> 0xFF6AA8F0.toInt()
        'p' -> 0xFF4DBB7F.toInt()
        'b' -> 0xFFE9B949.toInt()
        'd' -> 0xFFEF8A4C.toInt()
        'w' -> 0xFFEC6A6E.toInt()
        'n' -> 0xFFB4B4B8.toInt()
        else -> AHEAD
    }

    /**
     * The nine being played as a row of even pieces, a hole each in the order played, in the app's colours:
     * the holes with a score lit, the rest grey. No marker: the first grey piece is the hole being played, and
     * the text names it. Android draws at most 10 pieces (more and it paints one plain bar), so an 18-hole
     * round shows the nine it is on, like a line of the card.
     *
     * Android gives every piece but the last a gap taken out of its own length, which leaves the last one
     * longer than the rest. The lengths here make up for that, so all the pieces come out the same.
     */
    @androidx.annotation.RequiresApi(36)
    private fun pieces(strip: String, at: Int, fade: Boolean): Notification.ProgressStyle {
        val here = at.coerceIn(0, strip.length - 1)
        val from = if (strip.length > 9) here / 9 * 9 else 0
        val nine = strip.substring(from, minOf(strip.length, from + 9))
        // The bar is about as wide as the screen less the notification's own margins, and a gap is 4dp.
        val metrics = activity.resources.displayMetrics
        val width = (metrics.widthPixels / metrics.density - BAR_MARGINS).coerceAtLeast(160f)
        val piece = (width - (nine.length - 1) * BAR_GAP) / nine.length
        val segments = nine.mapIndexed { i, c ->
            val length = if (i < nine.length - 1) piece + BAR_GAP else piece
            Notification.ProgressStyle.Segment((length * 100).toInt()).setColor(if (fade && c == '-') 0xFFB4B4B8.toInt() else tint(c))
        }
        // How far along the nine: the pieces before the first one with no score.
        val done = nine.indexOf('-').let { if (it < 0) nine.length else it }
        return Notification.ProgressStyle()
            .setStyledByProgress(fade)
            .setProgressSegments(segments)
            .setProgress(segments.take(done).sumOf { it.length })
    }
}
