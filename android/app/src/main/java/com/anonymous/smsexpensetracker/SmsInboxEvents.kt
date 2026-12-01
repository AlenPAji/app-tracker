package com.anonymous.smsexpensetracker

import android.content.Context
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.core.DeviceEventManagerModule

object SmsInboxEvents {
  const val QUEUE_CHANGED = "smsInboxChanged"

  fun emit(context: Context) {
    val application = context.applicationContext as? ReactApplication ?: return
    val reactContext: ReactContext =
      application.reactNativeHost.reactInstanceManager.currentReactContext ?: return
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(QUEUE_CHANGED, null)
  }
}
