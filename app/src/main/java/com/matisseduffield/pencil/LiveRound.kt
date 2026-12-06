package com.matisseduffield.pencil

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * The round being played, in a notification that stays while the round does: your score against par,
 * the hole you are on, your partners' scores and a strip of the holes played, drawn in the look of
 * the iPhone's lock screen card. The screens send what to show after each change, or null when no round is on.
 *
 * The phone's permission to post notifications is asked for once, the first time a round is on.
 * Saying no is respected: the app never asks again, and Settings can turn it on later.
 */
class LiveRound(private val activity: ComponentActivity) {
    private companion object {
        const val CHANNEL = "round"
        const val ID = 1
        const val ASKED = "askedNotifications"
        const val ACCENT = 0xFFFF8C4A.toInt()
        const val TEXT = 0xFFEAEAEA.toInt()
        val HOLES = listOf(
            R.id.h0, R.id.h1, R.id.h2, R.id.h3, R.id.h4, R.id.h5, R.id.h6, R.id.h7, R.id.h8,
            R.id.h9, R.id.h10, R.id.h11, R.id.h12, R.id.h13, R.id.h14, R.id.h15, R.id.h16, R.id.h17,
        )
    }

    // Looked up when first used: this is made with the activity, before it can hand out system services.
    private val manager by lazy { activity.getSystemService(NotificationManager::class.java) }
    private var waiting: JSONObject? = null
    private val ask = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val card = waiting
        waiting = null
        if (granted && card != null) post(card)
    }

    fun show(card: JSONObject?) {
        if (card == null) {
            waiting = null
            manager.cancel(ID)
            return
        }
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
            // Low: it appears and changes without a sound or a banner.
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

        val holes = card.optInt("holes")
        val progress = when {
            thru == 0 -> "not started"
            thru >= holes -> "all $holes"
            else -> "thru $thru"
        }
        val others = card.optJSONArray("others")
        val partners = (0 until minOf(3, others?.length() ?: 0)).mapNotNull { others?.optJSONObject(it) }

        // Drawn by the app, in the look of the iPhone's lock screen card. (Android draws a Live Update from its
        // own template only, so this is an ordinary pinned notification: no score chip in the status bar.)
        fun fill(v: RemoteViews) {
            v.setTextViewText(R.id.score, score)
            v.setTextViewText(R.id.thru, progress)
            v.setTextViewText(R.id.hole, "Hole $hole")
            v.setTextViewText(R.id.par, if (par > 0) "Par $par" else "")
        }
        val small = RemoteViews(activity.packageName, R.layout.live_round_small).also(::fill)
        val big = RemoteViews(activity.packageName, R.layout.live_round_big).also(::fill)
        big.setTextViewText(R.id.course, card.optString("course"))
        listOf(R.id.p0 to (R.id.p0_score to R.id.p0_name), R.id.p1 to (R.id.p1_score to R.id.p1_name), R.id.p2 to (R.id.p2_score to R.id.p2_name))
            .forEachIndexed { i, (box, texts) ->
                val p = partners.getOrNull(i)
                big.setViewVisibility(box, if (p == null) View.GONE else View.VISIBLE)
                if (p != null) {
                    big.setTextViewText(texts.first, p.optString("score"))
                    big.setTextViewText(texts.second, p.optString("name"))
                }
            }
        val strip = card.optString("strip")
        val at = card.optInt("at")
        HOLES.forEachIndexed { i, id ->
            val c = strip.getOrNull(i)
            big.setViewVisibility(id, if (c == null) View.GONE else View.VISIBLE)
            if (c != null) big.setInt(id, "setColorFilter", if (i == at && c == '-') TEXT else colourOf(c))
        }
        val everyone = (listOf(me) + partners).joinToString(" · ") { it.optString("name") + " " + it.optString("score") }

        val open = PendingIntent.getActivity(
            activity, 0,
            Intent(activity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = Notification.Builder(activity, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_round)
            .setColor(ACCENT)
            // Read out by screen readers, and shown where the phone can't draw the card.
            .setContentTitle("Hole $hole" + (if (par > 0) " · Par $par" else ""))
            .setContentText(everyone)
            .setSubText(card.optString("course"))
            .setCustomContentView(small)
            .setCustomBigContentView(big)
            .setStyle(Notification.DecoratedCustomViewStyle())
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        runCatching { manager.notify(ID, builder.build()) }
    }

    /** A hole's colour (src/lib.js): u under par, p par, b bogey, d double, w worse, n no par, - not yet. */
    private fun colourOf(c: Char): Int = when (c) {
        'u' -> 0xFF6AA8F0.toInt()
        'p' -> 0xFF4DBB7F.toInt()
        'b' -> 0xFFE9B949.toInt()
        'd' -> 0xFFEF8A4C.toInt()
        'w' -> 0xFFEC6A6E.toInt()
        'n' -> 0xFF6E6E72.toInt()
        else -> 0xFF333336.toInt()
    }
}
