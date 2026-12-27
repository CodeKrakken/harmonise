package com.codekrakken.harmonise

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise
import com.facebook.react.uimanager.ViewManager

private object ControlledSession {
  private val accounts = setOf(
    "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
    "user_3NCHELukSMVhUMljqjxzWVcOUck",
    "user_3NCHYu2ESwFuPGbXeAV9OX45xGl"
  )
  private var current: Pair<String, String>? = null
  private var approved: Pair<String, String>? = null

  @Synchronized fun set(user: String?, session: String?) {
    val next = if (BuildConfig.HARMONISE_CONTROLLED_TEST &&
      user in accounts && session != null && session.matches(Regex("^sess_[A-Za-z0-9]+$"))) {
      Pair(user!!, session)
    } else null
    if (current != next) approved = null
    current = next
  }

  @Synchronized fun get(): Pair<String, String>? = current

  @Synchronized fun lock() {
    approved = current
  }

  @Synchronized fun approvedSession(): String? =
    if (current != null && current == approved) current?.second else null
}

class ControlledSessionModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "HarmoniseControlledSession"

  @ReactMethod fun setSession(user: String?, session: String?) {
    ControlledSession.set(user, session)
  }

  @ReactMethod fun getApprovedSession(promise: Promise) {
    promise.resolve(ControlledSession.approvedSession())
  }
}

class ControlledSessionPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(ControlledSessionModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class ControlledSessionProvider : ContentProvider() {
  override fun onCreate() = true

  override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
    selectionArgs: Array<out String>?, sortOrder: String?): Cursor {
    if (!BuildConfig.HARMONISE_CONTROLLED_TEST || Binder.getCallingUid() != Process.SHELL_UID ||
      uri.path != "/current" || projection != null || selection != null ||
      selectionArgs != null || sortOrder != null) {
      throw SecurityException("Controlled session access denied.")
    }
    return MatrixCursor(arrayOf("user_id", "session_id", "locked")).apply {
      ControlledSession.get()?.let {
        addRow(arrayOf(it.first, it.second, if (ControlledSession.approvedSession() == it.second) 1 else 0))
      }
    }
  }

  override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
    if (!BuildConfig.HARMONISE_CONTROLLED_TEST || Binder.getCallingUid() != Process.SHELL_UID ||
      method != "lock" || arg != null || (extras != null && !extras.isEmpty)) {
      throw SecurityException("Controlled session access denied.")
    }
    ControlledSession.lock()
    return Bundle.EMPTY
  }

  override fun getType(uri: Uri): String? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri? = throw SecurityException("Read only.")
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
    throw SecurityException("Read only.")
  override fun update(uri: Uri, values: ContentValues?, selection: String?,
    selectionArgs: Array<out String>?): Int = throw SecurityException("Read only.")
}
