package com.notchlyrics.android.media

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow

object MediaSessionEvents {
    private val _events = MutableSharedFlow<Long>(extraBufferCapacity = 1)
    val events = _events.asSharedFlow()
    fun ping() {
        _events.tryEmit(System.currentTimeMillis())
    }
}

class NotchLyricsNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        MediaSessionEvents.ping()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        // Media sessions often update notifications; use as a cheap refresh signal.
        MediaSessionEvents.ping()
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        MediaSessionEvents.ping()
    }
}
