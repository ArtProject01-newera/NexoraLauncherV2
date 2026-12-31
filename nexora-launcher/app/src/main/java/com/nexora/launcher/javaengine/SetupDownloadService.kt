package com.nexora.launcher.javaengine

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.nexora.launcher.MainActivity
import com.nexora.launcher.R
import java.util.Locale

/**
 * Android Foreground Service that executes the Download First installation queue
 * reliably in the background even if dialogs are closed, UI navigates away, or the
 * Activity is recreated by the OS.
 */
class SetupDownloadService : Service() {

    private lateinit var queueManager: DownloadFirstQueueManager
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastNotifyMs = 0L

    override fun onCreate() {
        super.onCreate()
        queueManager = DownloadFirstQueueManager.getInstance(this)
        ensureNotificationChannel()
        queueManager.setServiceListener { snap ->
            updateNotificationFromSnapshot(snap, force = !snap.queueActive)
            if (!snap.queueActive && !queueManager.isRunning()) {
                releaseWakeLock()
                if (snap.pausedOffline) {
                    stopForeground(STOP_FOREGROUND_DETACH)
                } else {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    showCompletionNotification(snap)
                    stopSelf()
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_RESUME_PENDING
        val mcVersion = intent?.getStringExtra(EXTRA_MC_VERSION).orEmpty()
            .ifBlank { queueManager.persistedMcVersion() }

        when (action) {
            ACTION_CANCEL -> {
                queueManager.cancelQueue()
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_INSTALL_ALL -> {
                promoteToForeground(buildNotification("Menyiapkan antrean Xora…", "Memeriksa komponen wajib", 0, true))
                acquireWakeLock()
                queueManager.enqueueAllRequired(mcVersion)
            }
            ACTION_INSTALL_SINGLE, ACTION_RETRY_COMPONENT -> {
                val compId = intent?.getStringExtra(EXTRA_COMPONENT_ID).orEmpty()
                if (compId.isNotBlank()) {
                    promoteToForeground(buildNotification("Memproses komponen…", compId, 0, true))
                    acquireWakeLock()
                    queueManager.enqueueSingle(compId, mcVersion, isRetry = action == ACTION_RETRY_COMPONENT)
                } else {
                    stopSelf()
                }
            }
            ACTION_RESUME_PENDING -> {
                if (queueManager.hasPendingPersistedQueue()) {
                    promoteToForeground(buildNotification("Melanjutkan antrean Xora…", "Memulihkan progres unduhan", 0, true))
                    acquireWakeLock()
                    val started = queueManager.resumePendingQueueIfAny()
                    if (!started && !queueManager.isRunning()) {
                        releaseWakeLock()
                        stopForeground(STOP_FOREGROUND_DETACH)
                    }
                } else {
                    stopSelf()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        queueManager.setServiceListener(null)
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promoteToForeground(notification: Notification) {
        val typed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            }
        } else {
            null
        }
        if (typed == null || typed.isFailure) {
            runCatching {
                startForeground(NOTIFICATION_ID, notification)
            }.onFailure { err ->
                android.util.Log.w("SetupDownloadService", "startForeground failed", err)
            }
        }
    }

    private fun acquireWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NexoraLauncher:SetupDownload").apply {
                setReferenceCounted(false)
                acquire(30 * 60 * 1000L) // 30-minute safety cap
            }
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        wakeLock = null
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "Unduhan Setup Xora",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Progres unduhan dan instalasi komponen wajib Xora Launcher"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun updateNotificationFromSnapshot(snap: RealSetupSnapshot, force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - lastNotifyMs < 500L) return
        lastNotifyMs = now
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val title = when {
            snap.pausedOffline -> "Antrean ditunda (Offline)"
            !snap.activeComponentName.isNullOrBlank() -> "${snap.activeComponentName} (${snap.completedCount}/${snap.totalRequiredCount})"
            snap.setupComplete -> "Setup Xora selesai"
            else -> "Menyiapkan Xora (${snap.completedCount}/${snap.totalRequiredCount})"
        }
        val text = when {
            snap.pausedOffline -> "Menunggu koneksi internet untuk melanjutkan…"
            snap.activePhaseLabel != null -> "${snap.activePhaseLabel} · ${snap.overallProgressPct}%"
            snap.failedCount > 0 -> "${snap.completedCount} selesai · ${snap.failedCount} gagal"
            else -> "${formatBytes(snap.totalBytesDownloaded)} / ${formatBytes(snap.totalBytesExpected)}"
        }
        runCatching {
            nm.notify(NOTIFICATION_ID, buildNotification(title, text, snap.overallProgressPct, snap.overallProgressPct == 0 && snap.queueActive))
        }
    }

    private fun showCompletionNotification(snap: RealSetupSnapshot) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val title = if (snap.setupComplete) {
            "Setup Xora selesai"
        } else if (snap.failedCount > 0) {
            "Setup Xora belum lengkap (${snap.failedCount} gagal)"
        } else {
            return
        }
        val body = if (snap.setupComplete) {
            "Semua ${snap.totalRequiredCount} komponen wajib terpasang dan tervalidasi."
        } else {
            "${snap.completedCount}/${snap.totalRequiredCount} komponen wajib selesai. Buka launcher untuk Coba lagi."
        }
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(openPending)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        runCatching { nm.notify(COMPLETE_NOTIFICATION_ID, notif) }
    }

    private fun buildNotification(
        title: String,
        text: String,
        progressPct: Int,
        indeterminate: Boolean
    ): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            100,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val cancelIntent = Intent(this, SetupDownloadService::class.java).apply {
            action = ACTION_CANCEL
        }
        val cancelPending = PendingIntent.getService(
            this,
            102,
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openPending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, progressPct.coerceIn(0, 100), indeterminate)
            .addAction(0, "Batalkan", cancelPending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun formatBytes(bytes: Long): String = when {
        bytes <= 0L -> "0 B"
        bytes < 1024L -> "$bytes B"
        bytes < 1024L * 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
        bytes < 1024L * 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
        else -> String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0))
    }

    companion object {
        private const val CHANNEL_ID = "nexora_setup_downloads"
        private const val NOTIFICATION_ID = 4101
        private const val COMPLETE_NOTIFICATION_ID = 4102

        const val ACTION_INSTALL_ALL = "com.nexora.launcher.action.INSTALL_ALL"
        const val ACTION_INSTALL_SINGLE = "com.nexora.launcher.action.INSTALL_SINGLE"
        const val ACTION_RETRY_COMPONENT = "com.nexora.launcher.action.RETRY_COMPONENT"
        const val ACTION_RESUME_PENDING = "com.nexora.launcher.action.RESUME_PENDING"
        const val ACTION_CANCEL = "com.nexora.launcher.action.CANCEL_SETUP"

        const val EXTRA_MC_VERSION = "extra_mc_version"
        const val EXTRA_COMPONENT_ID = "extra_component_id"

        private fun dispatch(context: Context, intent: Intent) {
            val started = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && intent.action != ACTION_CANCEL) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
            if (started.isFailure) {
                android.util.Log.w(
                    "SetupDownloadService",
                    "Service dispatch failed for ${intent.action}; using in-process queue fallback",
                    started.exceptionOrNull()
                )
                runInProcessFallback(context.applicationContext, intent)
            }
        }

        private fun runInProcessFallback(appContext: Context, intent: Intent) {
            val qm = DownloadFirstQueueManager.getInstance(appContext)
            val mcVersion = intent.getStringExtra(EXTRA_MC_VERSION).orEmpty()
                .ifBlank { qm.persistedMcVersion() }
            when (intent.action) {
                ACTION_CANCEL -> qm.cancelQueue()
                ACTION_INSTALL_ALL -> qm.enqueueAllRequired(mcVersion)
                ACTION_INSTALL_SINGLE, ACTION_RETRY_COMPONENT -> {
                    val compId = intent.getStringExtra(EXTRA_COMPONENT_ID).orEmpty()
                    if (compId.isNotBlank()) {
                        qm.enqueueSingle(compId, mcVersion, isRetry = intent.action == ACTION_RETRY_COMPONENT)
                    }
                }
                ACTION_RESUME_PENDING -> qm.resumePendingQueueIfAny()
            }
        }

        fun startInstallAll(context: Context, mcVersion: String) {
            dispatch(
                context,
                Intent(context, SetupDownloadService::class.java).apply {
                    action = ACTION_INSTALL_ALL
                    putExtra(EXTRA_MC_VERSION, mcVersion)
                }
            )
        }

        fun startInstallSingle(context: Context, componentId: String, mcVersion: String) {
            dispatch(
                context,
                Intent(context, SetupDownloadService::class.java).apply {
                    action = ACTION_INSTALL_SINGLE
                    putExtra(EXTRA_COMPONENT_ID, componentId)
                    putExtra(EXTRA_MC_VERSION, mcVersion)
                }
            )
        }

        fun startRetryComponent(context: Context, componentId: String, mcVersion: String) {
            dispatch(
                context,
                Intent(context, SetupDownloadService::class.java).apply {
                    action = ACTION_RETRY_COMPONENT
                    putExtra(EXTRA_COMPONENT_ID, componentId)
                    putExtra(EXTRA_MC_VERSION, mcVersion)
                }
            )
        }

        fun resumePendingIfAny(context: Context) {
            val qm = DownloadFirstQueueManager.getInstance(context)
            if (qm.hasPendingPersistedQueue() && !qm.isRunning()) {
                dispatch(
                    context,
                    Intent(context, SetupDownloadService::class.java).apply {
                        action = ACTION_RESUME_PENDING
                    }
                )
            }
        }

        fun cancelAll(context: Context) {
            dispatch(
                context,
                Intent(context, SetupDownloadService::class.java).apply {
                    action = ACTION_CANCEL
                }
            )
        }
    }
}
