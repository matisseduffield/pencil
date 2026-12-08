package com.matisseduffield.pencil

import android.app.Activity
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import org.json.JSONObject

/**
 * Continue with Google, for the optional account (src/app/50-account.js): the phone's own
 * Google sign-in sheet, through Credential Manager. The page gets Google's ID token
 * and sends it to our server, which checks it; nothing is kept here.
 *
 * The token is for our web client (GOOGLE_WEB_CLIENT_ID, not a secret). Without one
 * the app doesn't offer Google at all.
 */
object GoogleSignIn {
    val available: Boolean get() = BuildConfig.GOOGLE_WEB_CLIENT_ID.isNotEmpty()

    suspend fun run(activity: Activity): JSONObject {
        val answer = JSONObject().put("type", "signIn").put("provider", "google")
        if (!available) return answer.put("error", "unavailable")
        return try {
            val option = GetSignInWithGoogleOption.Builder(BuildConfig.GOOGLE_WEB_CLIENT_ID).build()
            val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
            val credential = CredentialManager.create(activity).getCredential(activity, request).credential
            if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                answer.put("idToken", GoogleIdTokenCredential.createFrom(credential.data).idToken)
            } else {
                answer.put("error", "unavailable")
            }
        } catch (e: GetCredentialCancellationException) {
            answer.put("error", "cancel")
        } catch (e: GetCredentialException) {
            answer.put("error", "unavailable")
        } catch (e: Exception) {
            answer.put("error", "unavailable")
        }
    }
}
