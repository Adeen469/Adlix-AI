# Adlix apps (Tauri desktop + Android APK)

Same UI components as the website: the apps load the exact Next.js static
export (`out/`) that powers https://ai.adlix.workers.dev. No separate UI code.

## Build in GitHub (easiest)
Actions tab -> "Build Adlix apps" -> Run workflow.
- Desktop installers: Windows (.exe/.msi), macOS (.dmg), Linux (.AppImage/.deb)
- Android: `adlix-android-apk` artifact (.apk, debug-signed for testing)

## Build locally
Desktop:
  bun install
  bunx @tauri-apps/cli@^2 icon public/icon-512.png
  bunx @tauri-apps/cli@^2 build

Android (needs Android Studio SDK + NDK):
  bunx @tauri-apps/cli@^2 android init
  bunx @tauri-apps/cli@^2 android build --apk

Note: sign-in cookies and passkeys are tied to the website origin. In the
apps, Google sign-in opens the system browser; email/password, BYOK and
chat work through the same Adlix API.
