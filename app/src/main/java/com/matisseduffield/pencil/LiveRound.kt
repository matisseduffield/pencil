package com.matisseduffield.pencil

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.Icon
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * The round being played, in a notification that stays while the round does: your score against par,
 * the hole you are on, and your partners' scores. On Android 16 and later it asks to be shown as a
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
        // Notification.EXTRA_REQUEST_PROMOTED_ONGOING, by its value: the constant is newer than the SDK the app is built with.
        const val PROMOTED = "android.requestPromotedOngoing"
        const val ACCENT = 0xFFFF8C4A.toInt()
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

        // Laid out as the iPhone's lock screen card: the hole and par on top, your score big (in the badge,
        // with how far through), then your partners' scores.
        val others = card.optJSONArray("others")
        val partners = (0 until minOf(3, others?.length() ?: 0)).mapNotNull { others?.optJSONObject(it) }
        val holes = card.optInt("holes")
        val progress = when {
            thru == 0 -> "start"
            thru >= holes -> "all $holes"
            else -> "thru $thru"
        }
        val title = "Hole $hole" + (if (par > 0) " · Par $par" else "")
        val text = if (partners.isNotEmpty()) partners.joinToString("  ·  ") { it.optString("name") + " " + it.optString("score") }
            else when {
                thru == 0 -> "Not started"
                thru >= holes -> "All $holes holes in"
                else -> "Thru $thru"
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
            .setLargeIcon(badge(score, progress))
            .setSubText(card.optString("course"))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            // As long as the iPhone keeps a Live Activity: if the app is never opened again, it goes.
            .setTimeoutAfter(8 * 60 * 60 * 1000L)
            .setCategory(Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        // Android 16: your card as a bar of coloured holes in the order played, the flag on the hole you're on.
        val bar = card.optString("strip")
        if (Build.VERSION.SDK_INT >= 36 && bar.isNotEmpty()) builder.setStyle(strip(bar, card.optInt("at")))
        else builder.setStyle(Notification.BigTextStyle().bigText(text))
        builder.extras.putBoolean(PROMOTED, true)
        // The few characters in the status bar chip, where the phone has one: your score.
        // (Android 16 QPR1's Builder.setShortCriticalText(String), newer than the SDK the app is built with.)
        if (Build.VERSION.SDK_INT >= 36 && thru > 0) runCatching {
            val set = runCatching { Notification.Builder::class.java.getMethod("setShortCriticalText", String::class.java) }
                .getOrElse { Notification.Builder::class.java.getMethod("setShortCriticalText", CharSequence::class.java) }
            set.invoke(builder, score)
        }
        runCatching { manager.notify(ID, builder.build()) }.onSuccess { shownFor = card.optString("id"); shownAt = System.currentTimeMillis() }
    }

    /**
     * Your score as the iPhone card shows it: big, in a serif, on the app's dark page colour, with how far
     * through in small capitals under it. Android has no place for large type in a Live Update, so it is
     * drawn into the notification's picture.
     */
    private fun badge(score: String, progress: String): Icon {
        val size = 192
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = 0xFF171719.toInt()
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
        paint.textAlign = Paint.Align.CENTER
        paint.color = 0xFFEAEAEA.toInt()
        paint.typeface = Typeface.create(Typeface.SERIF, Typeface.NORMAL)
        paint.textSize = size * when {
            score.length <= 2 -> 0.5f
            score.length == 3 -> 0.4f
            else -> 0.32f
        }
        canvas.drawText(score, size / 2f, size * 0.6f, paint)
        paint.color = ACCENT
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        paint.textSize = size * 0.11f
        paint.letterSpacing = 0.1f
        canvas.drawText(progress.uppercase(), size / 2f, size * 0.8f, paint)
        return Icon.createWithBitmap(bitmap)
    }

    /**
     * Your card as the bar's segments, in the app's colours (src/lib.js): u under par, p par, b bogey,
     * d double, w worse, n no par, - not yet. Android draws at most 10 segments (more and it paints one
     * plain bar), so holes in a row with the same result share a segment, and if that is still too many,
     * the shortest run joins its neighbour.
     */
    @androidx.annotation.RequiresApi(36)
    private fun strip(strip: String, at: Int): Notification.ProgressStyle {
        val runs = mutableListOf<Pair<Char, Int>>()
        for (c in strip) {
            if (runs.isNotEmpty() && runs.last().first == c) runs[runs.size - 1] = c to runs.last().second + 1
            else runs.add(c to 1)
        }
        while (runs.size > 10) {
            val i = runs.indices.minBy { runs[it].second }
            val j = when {
                i == 0 -> 1
                i == runs.size - 1 -> i - 1
                runs[i - 1].second <= runs[i + 1].second -> i - 1
                else -> i + 1
            }
            runs[j] = runs[j].first to runs[j].second + runs[i].second
            runs.removeAt(i)
            // Two neighbours that now match become one.
            var k = 1
            while (k < runs.size) {
                if (runs[k].first == runs[k - 1].first) { runs[k - 1] = runs[k].first to runs[k - 1].second + runs[k].second; runs.removeAt(k) } else k++
            }
        }
        // Two units a hole, so the flag can stand in the middle of the hole you're on.
        val segments = runs.map { (c, n) ->
            Notification.ProgressStyle.Segment(n * 2).setColor(
                when (c) {
                    'u' -> 0xFF6AA8F0.toInt()
                    'p' -> 0xFF4DBB7F.toInt()
                    'b' -> 0xFFE9B949.toInt()
                    'd' -> 0xFFEF8A4C.toInt()
                    'w' -> 0xFFEC6A6E.toInt()
                    'n' -> 0xFF6E6E72.toInt()
                    else -> 0xFF8E8E93.toInt()
                }
            )
        }
        return Notification.ProgressStyle()
            .setStyledByProgress(false)
            .setProgressSegments(segments)
            .setProgress(at.coerceIn(0, strip.length - 1) * 2 + 1)
            .setProgressTrackerIcon(Icon.createWithResource(activity, R.drawable.ic_live_flag))
    }
}
