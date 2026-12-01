package com.anonymous.smsexpensetracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Telephony
import android.util.Log
import androidx.core.app.NotificationCompat

class BankSmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
    if (messages.isEmpty()) return

    val sender = messages.first().originatingAddress.orEmpty()
    if (!SmsQueue.senderEnabled(context, sender)) return
    val body = messages.joinToString(separator = "") { it.messageBody.orEmpty() }
    val timestamp = messages.first().timestampMillis
    val queued = try {
      SmsQueue.enqueue(context, sender, body, timestamp)
    } catch (error: Exception) {
      Log.e(TAG, "Could not persist incoming bank SMS", error)
      return
    } ?: return
    SmsInboxEvents.emit(context)
    if (queued.notificationShown) showPrompt(context, queued)
  }

  internal fun showPrompt(context: Context, sms: QueuedBankSms) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Categorize spends", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Quickly categorize new bank payments"
          lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        },
      )
    }
    val merchant = SmsQueue.merchant(sms.body)
    val suggested = suggestedCategory(merchant)
    val contentPending = actionPending(context, sms, "more", 0)
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle("₹${SmsQueue.amount(sms.body) ?: ""} to $merchant")
      .setContentText("What was this for?")
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(contentPending)
      .addAction(0, suggested, actionPending(context, sms, "category:$suggested", 1))
      .addAction(0, "Already added", actionPending(context, sms, "already-added", 2))
      .addAction(0, "Not now", actionPending(context, sms, "not-now", 3))
    manager.notify(notificationId(sms.id), builder.build())
  }

  private fun actionPending(context: Context, sms: QueuedBankSms, action: String, requestCodeSeed: Int): PendingIntent {
    val intent = Intent(context, BankSmsActionReceiver::class.java).apply {
      this.action = BankSmsActionReceiver.ACTION_PROMPT
      putExtra(BankSmsActionReceiver.EXTRA_SMS_ID, sms.id)
      putExtra(BankSmsActionReceiver.EXTRA_ACTION, action)
    }
    return PendingIntent.getBroadcast(
      context, sms.id.hashCode() * 31 + requestCodeSeed, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun suggestedCategory(merchant: String): String = when {
    Regex("swiggy|zomato|food|cafe|restaurant", RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Food"
    Regex("uber|ola|metro|irctc|travel", RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Travel"
    Regex("amazon|flipkart|myntra|shopping", RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Shopping"
    Regex("airtel|jio|bill|recharge", RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Bills"
    else -> "Other"
  }

  companion object {
    private const val TAG = "BankSmsReceiver"
    const val CHANNEL_ID = "categorize-spends-native"
    fun notificationId(id: String): Int = id.hashCode()
  }
}
