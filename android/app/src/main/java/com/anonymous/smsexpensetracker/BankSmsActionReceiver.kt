package com.anonymous.smsexpensetracker

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat

class BankSmsActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION_PROMPT) return
    val id = intent.getStringExtra(EXTRA_SMS_ID) ?: return
    val action = intent.getStringExtra(EXTRA_ACTION) ?: return
    when {
      action.startsWith("category:") -> {
        val category = action.substringAfter("category:")
        SmsQueue.setCategory(context, id, category)
        val sms = SmsQueue.get(context, id) ?: return
        val notification = NotificationCompat.Builder(context, BankSmsReceiver.CHANNEL_ID)
          .setSmallIcon(context.applicationInfo.icon)
          .setContentTitle("Category saved on this device")
          .setContentText("${SmsQueue.merchant(sms.body)} · $category")
          .setAutoCancel(true)
          .build()
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
          .notify(BankSmsReceiver.notificationId(id), notification)
      }
      action == "not-now" -> {
        SmsQueue.markSkipped(context, id)
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
          .cancel(BankSmsReceiver.notificationId(id))
      }
      action == "already-added" -> {
        SmsQueue.markAlreadyAdded(context, id)
        val notification = NotificationCompat.Builder(context, BankSmsReceiver.CHANNEL_ID)
          .setSmallIcon(context.applicationInfo.icon)
          .setContentTitle("Marked as already added")
          .setContentText("We won't add this SMS as another transaction.")
          .setAutoCancel(true)
          .build()
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
          .notify(BankSmsReceiver.notificationId(id), notification)
      }
      action == "more" -> {
        SmsQueue.openCategorize(context, id)
        val openIntent = Intent(context, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
          putExtra("smsExpenseOpenCategorize", id)
        }
        context.startActivity(openIntent)
      }
    }
    SmsInboxEvents.emit(context)
  }

  companion object {
    const val ACTION_PROMPT = "com.anonymous.smsexpensetracker.CATEGORIZE_SMS"
    const val EXTRA_SMS_ID = "sms_id"
    const val EXTRA_ACTION = "prompt_action"
  }
}
