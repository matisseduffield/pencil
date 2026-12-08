# The app has no reflection or JavaScript interfaces; default rules suffice.

# Credential Manager (Continue with Google) finds its Play services provider by reflection.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** {
  *;
}
