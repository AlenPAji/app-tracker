package com.anonymous.smsexpensetracker

import android.content.Context
import android.database.Cursor
import android.provider.Telephony
import android.util.Log
import androidx.work.Worker
import androidx.work.WorkerParameters

class SmsInboxWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    if (applicationContext.checkSelfPermission(android.Manifest.permission.READ_SMS) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return Result.success()

    var cursor: Cursor? = null
    return try {
      val now = System.currentTimeMillis()
      val since = SmsQueue.lastInboxScan(applicationContext).takeIf { it > 0L } ?: now - 7L * 60L * 60L * 1000L
      cursor = applicationContext.contentResolver.query(
        Telephony.Sms.Inbox.CONTENT_URI,
        arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
        "${Telephony.Sms.DATE} >= ?",
        arrayOf(since.toString()),
        "${Telephony.Sms.DATE} ASC",
      )
      cursor?.use { rows ->
        val senderIndex = rows.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
        val bodyIndex = rows.getColumnIndexOrThrow(Telephony.Sms.BODY)
        val dateIndex = rows.getColumnIndexOrThrow(Telephony.Sms.DATE)
        var latest = since
        while (rows.moveToNext()) {
          val sender = rows.getString(senderIndex) ?: continue
          val body = rows.getString(bodyIndex) ?: continue
          val timestamp = rows.getLong(dateIndex)
          latest = maxOf(latest, timestamp)
          val sms = SmsQueue.enqueue(applicationContext, sender, body, timestamp) ?: continue
          SmsInboxEvents.emit(applicationContext)
          if (sms.notificationShown) BankSmsReceiver().showPrompt(applicationContext, sms)
        }
        SmsQueue.setLastInboxScan(applicationContext, maxOf(latest, now))
      } ?: SmsQueue.setLastInboxScan(applicationContext, now)
      Result.success()
    } catch (error: SecurityException) {
      Log.w(TAG, "SMS permission was revoked; skipping background scan")
      Result.success()
    } catch (error: Exception) {
      Log.e(TAG, "Background SMS inbox scan failed", error)
      Result.retry()
    } finally {
      cursor?.close()
    }

  }

  companion object {
    private const val TAG = "SmsInboxWorker"
  }
}
