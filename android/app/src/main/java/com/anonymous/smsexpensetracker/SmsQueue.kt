package com.anonymous.smsexpensetracker

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

data class QueuedBankSms(
  val id: String,
  val sender: String,
  val body: String,
  val timestamp: Long,
  val category: String? = null,
  val skipped: Boolean = false,
  val notificationShown: Boolean = false,
  val openCategorize: Boolean = false,
  val alreadyAdded: Boolean = false,
  val processed: Boolean = false,
  val actionProcessed: Boolean = false,
)

object SmsQueue {
  private const val PREFS = "bank_sms_queue"
  private const val QUEUE_KEY = "pending"
  private const val SENDERS_KEY = "enabled_headers"
  private const val LAST_INBOX_SCAN_KEY = "last_inbox_scan"
  private val knownHeaders = setOf(
    "HDFCBK", "HDFCBN", "ICICIB", "ICICIT", "ICICIX", "AXISBK", "AXISBN",
    "KOTAKB", "KOTAKN", "IDFCFB", "IDFCFT", "INDUSI", "ILBANK", "YESBNK",
    "YESBND", "FEDBNK", "RBLBNK", "RATNAK", "SBIBNK", "SBINBK", "SBIINB",
    "BOBTXN", "BARODA", "PNBSMS", "PNBBNK", "CANARA", "CNRBNK", "UBIIND",
    "UNIONB", "INDBNK", "BOISMS", "BOIBNK", "IDBIBK", "AIRBNK", "PAYTMB", "JIOBNK",
  )

  @Synchronized
  fun enqueue(context: Context, sender: String, body: String, timestamp: Long): QueuedBankSms? {
    val header = normalizeHeader(sender)
    if (header !in knownHeaders || !isTransactionAlert(body)) return null
    val id = digest("$sender|$timestamp|$body")
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val items = read(prefs.getString(QUEUE_KEY, "[]"))
      .filter { timestamp - it.timestamp <= 60L * 24L * 60L * 60L * 1000L }
      .toMutableList()
    if (items.any { it.id == id }) return items.first { it.id == id }
    val notificationsAllowed =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED
    val item = QueuedBankSms(
      sender = sender,
      body = body,
      timestamp = timestamp,
      id = id,
      notificationShown = isDebit(body) && notificationsAllowed,
    )
    items.add(item)
    check(prefs.edit().putString(QUEUE_KEY, encode(items)).commit()) { "Could not persist incoming SMS" }
    return item
  }

  @Synchronized
  fun pending(context: Context): List<QueuedBankSms> {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return read(prefs.getString(QUEUE_KEY, "[]")).filter {
      !it.processed || (hasAction(it) && !it.actionProcessed)
    }
  }

  fun get(context: Context, id: String): QueuedBankSms? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return read(prefs.getString(QUEUE_KEY, "[]")).firstOrNull { it.id == id }
  }

  fun lastInboxScan(context: Context): Long =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(LAST_INBOX_SCAN_KEY, 0L)

  fun setLastInboxScan(context: Context, epoch: Long) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putLong(LAST_INBOX_SCAN_KEY, epoch)
      .commit()
  }

  @Synchronized
  fun acknowledge(context: Context, id: String) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val items = read(prefs.getString(QUEUE_KEY, "[]")).map {
      if (it.id == id) it.copy(processed = true, actionProcessed = true) else it
    }
    check(prefs.edit().putString(QUEUE_KEY, encode(items)).commit()) {
      "Could not acknowledge SMS queue item"
    }
  }

  @Synchronized
  fun setCategory(context: Context, id: String, category: String) {
    update(context, id) { it.copy(category = category, actionProcessed = false) }
  }

  @Synchronized
  fun markSkipped(context: Context, id: String) {
    update(context, id) { it.copy(skipped = true, actionProcessed = false) }
  }

  @Synchronized
  fun openCategorize(context: Context, id: String) {
    update(context, id) { it.copy(openCategorize = true, actionProcessed = false) }
  }

  @Synchronized
  fun markAlreadyAdded(context: Context, id: String) {
    update(context, id) { it.copy(alreadyAdded = true, actionProcessed = false) }
  }

  @Synchronized
  fun setEnabledHeaders(context: Context, headers: Set<String>) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putStringSet(SENDERS_KEY, headers.map { normalizeHeader(it) }.toSet())
      .commit()
  }

  fun senderEnabled(context: Context, sender: String): Boolean {
    val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(SENDERS_KEY, null)
    val header = normalizeHeader(sender)
    return if (saved == null) header in knownHeaders else header in saved
  }

  fun isDebit(body: String): Boolean =
    Regex("\\b(debit(?:ed)?|deducted|spent|paid|purchase|sent|withdrawn)\\b", RegexOption.IGNORE_CASE).containsMatchIn(body) &&
      !Regex("\\b(refund(?:ed)?|reversed|credited|cashback)\\b", RegexOption.IGNORE_CASE).containsMatchIn(body)

  fun isTransactionAlert(body: String): Boolean {
    if (Regex("\\b(otp|one.time.password|promo|offer|loan|balance\\s+(?:is|enquiry)|available\\s+balance)\\b", RegexOption.IGNORE_CASE).containsMatchIn(body)) return false
    val hasAmount = Regex("(?:₹|INR|Rs\\.?\\s*)\\s*[\\d,]+(?:\\.\\d{1,2})?", RegexOption.IGNORE_CASE).containsMatchIn(body)
    val financialVerb = Regex("\\b(debit(?:ed)?|credit(?:ed)?|deducted|spent|paid|sent|received|refund(?:ed)?|reversed|cashback|withdrawn)\\b", RegexOption.IGNORE_CASE).containsMatchIn(body)
    return hasAmount && financialVerb
  }

  fun normalizeHeader(sender: String): String {
    val clean = sender.trim().uppercase()
    return clean.replace(Regex("^[A-Z]{2}-"), "").replace(Regex("-[A-Z]$"), "").replace("-", "")
  }

  fun amount(body: String): String? =
    Regex("(?:₹|INR|Rs\\.?\\s*)\\s*([\\d,]+(?:\\.\\d{1,2})?)", RegexOption.IGNORE_CASE)
      .find(body)?.groupValues?.getOrNull(1)

  fun merchant(body: String): String {
    val match = Regex("(?:to|at|from|merchant)\\s+(?:VPA\\s+)?([A-Za-z][A-Za-z0-9 .&_-]{1,35}?)(?=\\s+(?:on|ref|upi|txn|avl|a/c|for|was|is|with|using)\\b|[.;,]|$)", RegexOption.IGNORE_CASE)
      .find(body)?.groupValues?.getOrNull(1)?.trim()
    return match?.takeIf { it.isNotBlank() } ?: "bank transaction"
  }

  private fun update(context: Context, id: String, transform: (QueuedBankSms) -> QueuedBankSms) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val items = read(prefs.getString(QUEUE_KEY, "[]")).map { if (it.id == id) transform(it) else it }
    check(prefs.edit().putString(QUEUE_KEY, encode(items)).commit()) { "Could not persist SMS queue action" }
  }

  private fun hasAction(item: QueuedBankSms): Boolean =
    item.category != null || item.skipped || item.openCategorize || item.alreadyAdded

  private fun digest(value: String): String =
    MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

  private fun read(raw: String?): MutableList<QueuedBankSms> {
    val result = mutableListOf<QueuedBankSms>()
    val json = JSONArray(raw ?: "[]")
    for (index in 0 until json.length()) {
      val item = json.optJSONObject(index) ?: continue
      result.add(
        QueuedBankSms(
          id = item.optString("id"),
          sender = item.optString("sender"),
          body = item.optString("body"),
          timestamp = item.optLong("timestamp"),
          category = item.optString("category").takeIf { it.isNotEmpty() },
          skipped = item.optBoolean("skipped"),
          notificationShown = item.optBoolean("notificationShown"),
          openCategorize = item.optBoolean("openCategorize"),
          alreadyAdded = item.optBoolean("alreadyAdded"),
          processed = item.optBoolean("processed"),
          actionProcessed = item.optBoolean("actionProcessed"),
        ),
      )
    }
    return result
  }

  private fun encode(items: List<QueuedBankSms>): String {
    val json = JSONArray()
    items.forEach { item ->
      json.put(
        JSONObject()
          .put("id", item.id)
          .put("sender", item.sender)
          .put("body", item.body)
          .put("timestamp", item.timestamp)
          .put("category", item.category ?: "")
          .put("skipped", item.skipped)
          .put("notificationShown", item.notificationShown)
          .put("openCategorize", item.openCategorize)
          .put("alreadyAdded", item.alreadyAdded)
          .put("processed", item.processed)
          .put("actionProcessed", item.actionProcessed),
      )
    }
    return json.toString()
  }
}
