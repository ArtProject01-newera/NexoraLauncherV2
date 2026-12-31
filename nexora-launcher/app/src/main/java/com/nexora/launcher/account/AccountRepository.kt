package com.nexora.launcher.account

import com.nexora.launcher.javaengine.JavaCoreEngine

enum class AccountType {
    OFFLINE,
    MICROSOFT
}

enum class AuthenticationStatus(val label: String) {
    OFFLINE("Offline"),
    AUTHENTICATED("Authenticated"),
    EXPIRED("Expired"),
    ENTITLEMENT_MISSING("Entitlement Missing"),
    SIGNED_OUT("Signed Out")
}

data class AccountLaunchCheck(
    val allowed: Boolean,
    val reason: String,
    val warning: String?
)

/**
 * Kotlin facade over pure JavaCoreEngine separated account stores:
 * - Offline profiles live solely in `accounts/offline_accounts.json`.
 * - Microsoft account metadata lives solely in `accounts/microsoft_accounts.json`.
 * - Microsoft tokens are encrypted with Android KeyStore AES-256-GCM in `accounts/microsoft_token_vault.enc`.
 */
class AccountRepository {

    fun listAllAccounts(): String = JavaCoreEngine.listAllAccounts()

    fun listOfflineAccounts(): String = JavaCoreEngine.listOfflineAccounts()

    fun listMicrosoftAccounts(): String = JavaCoreEngine.listMicrosoftAccounts()

    fun getAccountByUuid(uuid: String): String = JavaCoreEngine.getAccountByUuid(uuid)

    fun getActiveAccount(): String = JavaCoreEngine.getActiveAccount()

    fun createOfflineAccount(username: String): String {
        val validated = validateUsername(username)
        return JavaCoreEngine.addOfflineAccount(validated)
    }

    fun editOfflineAccount(currentUuid: String, newUsername: String): String {
        val validated = validateUsername(newUsername)
        return JavaCoreEngine.editOfflineAccount(currentUuid, validated)
    }

    fun switchAccount(uuid: String): String = JavaCoreEngine.switchAccount(uuid)

    fun removeAccount(uuid: String): Boolean = JavaCoreEngine.removeAccount(uuid)

    fun checkLaunchPermission(uuid: String, requiresOfficialEntitlement: Boolean): String =
        JavaCoreEngine.checkLaunchPermission(uuid, requiresOfficialEntitlement)

    fun checkServerAccess(uuid: String, serverOnlineMode: Boolean): String =
        JavaCoreEngine.checkServerAccess(uuid, serverOnlineMode)

    fun startMicrosoftDeviceCode(clientId: String): String =
        JavaCoreEngine.startMicrosoftDeviceCode(clientId)

    fun completeMicrosoftAuth(clientId: String, deviceCode: String): String =
        JavaCoreEngine.completeMicrosoftAuth(clientId, deviceCode)

    fun completeMicrosoftFullAuth(
        msaAccessToken: String,
        msaRefreshToken: String?,
        expiresInSec: Long
    ): String = JavaCoreEngine.completeMicrosoftFullAuth(msaAccessToken, msaRefreshToken, expiresInSec)

    fun validateOrRefreshMicrosoftSession(uuid: String, clientId: String): String =
        JavaCoreEngine.validateOrRefreshMicrosoftSession(uuid, clientId)

    fun logoutMicrosoftAccount(uuid: String): String =
        JavaCoreEngine.logoutMicrosoftAccount(uuid)

    companion object {
        private val MINECRAFT_USERNAME_REGEX = Regex("^[A-Za-z0-9_]{3,16}$")

        const val OFFLINE_ONLINE_MODE_WARNING =
            "Offline accounts do not hold official Minecraft Java Edition ownership and cannot join online-mode servers requiring Microsoft authentication."

        fun validateUsername(raw: String): String {
            val trimmed = raw.trim()
            require(trimmed.length in 3..16) {
                "Username must be between 3 and 16 characters."
            }
            require(MINECRAFT_USERNAME_REGEX.matches(trimmed)) {
                "Username may only contain letters (A-Z, a-z), numbers (0-9), and underscores (_)."
            }
            return trimmed
        }

        fun computeOfflineUuid(username: String): String = JavaCoreEngine.computeOfflineUuid(username)

        fun buildLocalOfflineToken(uuid: String): String = "local-offline-$uuid"

        fun rejectOfflineTokenForMicrosoftServices(token: String) {
            require(!token.startsWith("local-offline-")) {
                "Offline tokens cannot be sent to Microsoft, Xbox Live, XSTS, or Minecraft official services."
            }
        }
    }
}
