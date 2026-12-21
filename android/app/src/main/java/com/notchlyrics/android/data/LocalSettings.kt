package com.notchlyrics.android.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class LocalSettings(context: Context) {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences = createPrefs(appContext)

    private fun createPrefs(context: Context): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                "notchlyrics_secure_settings",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            // Fallback for devices/environments where encrypted prefs are unavailable.
            context.getSharedPreferences("notchlyrics_settings", Context.MODE_PRIVATE)
        }
    }

    fun getOffsetMs(trackKey: String): Long = prefs.getLong(offsetKey(trackKey), 0L)

    fun setOffsetMs(trackKey: String, offsetMs: Long) {
        prefs.edit().putLong(offsetKey(trackKey), offsetMs.coerceIn(-10_000L, 10_000L)).apply()
    }

    fun getDefaultOffsetMs(): Long = prefs.getLong("default_offset_ms", 0L)
    fun setDefaultOffsetMs(value: Long) { prefs.edit().putLong("default_offset_ms", value.coerceIn(-10_000L, 10_000L)).apply() }

    fun getCommunityBaseUrl(): String = prefs.getString("community_base_url", "") ?: ""
    fun setCommunityBaseUrl(value: String) { prefs.edit().putString("community_base_url", value.trim()).apply() }

    fun getCommunityToken(): String = prefs.getString("community_token", "") ?: ""
    fun setCommunityToken(value: String) { prefs.edit().putString("community_token", value.trim()).apply() }

    private fun offsetKey(trackKey: String): String = "offset_" + trackKey.hashCode().toString()
}
