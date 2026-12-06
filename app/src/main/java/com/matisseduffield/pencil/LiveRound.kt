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
    private val ask = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val card = waiting
        waiting = null
        if (granted && card != null) post(card)
    }

    fun show(card: JSONObject?) {
        android.util.Log.i("PencilLive", "show " + card + " allowed=" + allowed())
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
            // Low: it appears and changes without a sound or a banner. (A Live Update only needs more than Minimum.)
            val channel = NotificationChannel(CHANNEL, activity.getString(R.string.round_channel), NotificationManager.IMPORTANCE_LOW)
            channel.description = activity.getString(R.string.round_channel_about)
            channel.setShowBadge(false)
            manager.createNotificationChannel(channel)
        }
        val me = card.optJSONObject("me") ?: return
        val score = me.optString("score")
        val thru = me.optInt("thru")
        val holes = card.optInt("holes")
        val hole = card.optInt("hole")
        val par = card.optInt("par")

        val title = when {
            thru == 0 -> "Not started"
            thru >= holes -> "$score · all $holes holes"
            else -> "$score thru $thru"
        }
        val where = "Hole $hole" + (if (par > 0) " · Par $par" else "") + " · " + card.optString("course")
        val others = card.optJSONArray("others")
        val group = (0 until (others?.length() ?: 0)).mapNotNull { others?.optJSONObject(it) }
            .joinToString("   ") { it.optString("name") + " " + it.optString("score") }

        val open = PendingIntent.getActivity(
            activity, 0,
            Intent(activity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = Notification.Builder(activity, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_round)
            .setColor(ACCENT)
            .setContentTitle(title)
            .setContentText(where)
            .setStyle(Notification.BigTextStyle().bigText(if (group.isEmpty()) where else "$where\n$group"))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        builder.extras.putBoolean(PROMOTED, true)
        // The few characters in the status bar chip, where the phone has one: your score.
        if (Build.VERSION.SDK_INT >= 36 && thru > 0) runCatching {
            Notification.Builder::class.java.getMethod("setShortCriticalText", CharSequence::class.java).invoke(builder, score)
        }
        try { manager.notify(ID, builder.build()); android.util.Log.i("PencilLive", "posted " + title) } catch (e: Throwable) { android.util.Log.e("PencilLive", "notify failed", e) }
    }
}
