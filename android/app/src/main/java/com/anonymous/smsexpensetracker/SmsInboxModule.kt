package com.anonymous.smsexpensetracker

import android.database.Cursor
import android.net.Uri
import android.provider.Telephony
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableArray
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class SmsInboxModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "SmsInboxBridge"

  @ReactMethod
  fun getPendingMessages(promise: Promise) {
    try {
      promise.resolve(SmsQueue.pending(context).toWritableArray())
    } catch (error: Exception) {
      promise.reject("SMS_QUEUE_READ_FAILED", "Could not read the pending SMS queue", error)
    }
  }

  @ReactMethod
  fun acknowledgeMessage(id: String, promise: Promise) {
    try {
      SmsQueue.acknowledge(context, id)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SMS_QUEUE_ACK_FAILED", "Could not acknowledge the SMS queue item", error)
    }
  }

  @ReactMethod
  fun setEnabledSenders(headers: ReadableArray, promise: Promise) {
    try {
      val values = (0 until headers.size()).mapNotNull { headers.getString(it) }.toSet()
      SmsQueue.setEnabledHeaders(context, values)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SMS_SENDER_SETTINGS_FAILED", "Could not save enabled bank senders", error)
    }
  }

  @ReactMethod
  fun setInboxScanSince(sinceEpoch: Double, promise: Promise) {
    try {
      SmsQueue.setLastInboxScan(context, sinceEpoch.toLong())
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SMS_SCAN_WINDOW_FAILED", "Could not save the SMS tracking start time", error)
    }
  }

  @ReactMethod
  fun startBackgroundSync(promise: Promise) {
    if (context.checkSelfPermission(android.Manifest.permission.READ_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      promise.reject("SMS_PERMISSION_DENIED", "READ_SMS permission is required for background inbox sync")
      return
    }
    try {
      val request = PeriodicWorkRequestBuilder<SmsInboxWorker>(6, TimeUnit.HOURS).build()
      WorkManager.getInstance(context).enqueueUniquePeriodicWork(
        "bank-sms-inbox-scan",
        ExistingPeriodicWorkPolicy.KEEP,
        request,
      )
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SMS_BACKGROUND_SYNC_FAILED", "Could not schedule background inbox sync", error)
    }
  }

  @ReactMethod
  fun scanInbox(sinceEpoch: Double, promise: Promise) {
    if (context.checkSelfPermission(android.Manifest.permission.READ_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      promise.reject("SMS_PERMISSION_DENIED", "READ_SMS permission is required to scan the inbox")
      return
    }
    var cursor: Cursor? = null
    try {
      val output = Arguments.createArray()
      val uri: Uri = Telephony.Sms.Inbox.CONTENT_URI
      cursor = context.contentResolver.query(
        uri,
        arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
        "${Telephony.Sms.DATE} >= ?",
        arrayOf(sinceEpoch.toLong().toString()),
        "${Telephony.Sms.DATE} ASC",
      )
      cursor?.use { rows ->
        val addressIndex = rows.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
        val bodyIndex = rows.getColumnIndexOrThrow(Telephony.Sms.BODY)
        val dateIndex = rows.getColumnIndexOrThrow(Telephony.Sms.DATE)
        while (rows.moveToNext()) {
          val sender = rows.getString(addressIndex) ?: continue
          val body = rows.getString(bodyIndex) ?: continue
          if (!SmsQueue.senderEnabled(context, sender) || !SmsQueue.isTransactionAlert(body)) continue
          output.pushMap(
            Arguments.createMap().apply {
              putString("id", "${sender}:${rows.getLong(dateIndex)}:${body.hashCode()}")
              putString("sender", sender)
              putString("body", body)
              putDouble("timestamp", rows.getLong(dateIndex).toDouble())
              putBoolean("notificationShown", false)
              putBoolean("skipped", false)
              putBoolean("openCategorize", false)
            },
          )
        }
      }
      SmsQueue.setLastInboxScan(context, System.currentTimeMillis())
      promise.resolve(output)
    } catch (error: Exception) {
      promise.reject("SMS_INBOX_SCAN_FAILED", "Could not scan the SMS inbox", error)
    } finally {
      cursor?.close()
    }
  }

  private fun List<QueuedBankSms>.toWritableArray(): WritableArray {
    val output = Arguments.createArray()
    forEach { item ->
      output.pushMap(
        Arguments.createMap().apply {
          putString("id", item.id)
          putString("sender", item.sender)
          putString("body", item.body)
          putDouble("timestamp", item.timestamp.toDouble())
          item.category?.let { putString("category", it) }
          putBoolean("skipped", item.skipped)
          putBoolean("notificationShown", item.notificationShown)
          putBoolean("openCategorize", item.openCategorize)
          putBoolean("alreadyAdded", item.alreadyAdded)
        },
      )
    }
    return output
  }
}
