# mjx-driver

Clean, offline-only BLE controller for `HH-CAR(BLE)` (`TCHH1`) ride-on cars.

## Security Audit Summary (`com.lskj.xpscar_1.0.2.apk`)
- **Removed:** `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_BACKGROUND_LOCATION`, `REQUEST_COMPANION_RUN_IN_BACKGROUND`, `AD_ID`, Google Play Billing, Firebase/Datatransport, Unity Analytics (`collect.analytics.unity3d.com`), and cleartext HTTP URL (`http://www.hhdz8888.com/mmjsyysxy.html`).
- **Malware/RCE scan:** 0 `Runtime.exec`, 0 `DexClassLoader`, 0 custom `X509TrustManager`/`ALLOW_ALL_HOSTNAME_VERIFIER` patterns found.
- **Hardening in `mjx-driver`:**
  - Zero `INTERNET` permission (100% offline).
  - `BLUETOOTH_SCAN` uses `neverForLocation` on Android 12+; `ACCESS_FINE_LOCATION` capped at `maxSdkVersion="30"`.
  - `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, single exported launcher activity.

## Build APK
JDK 17 + Android SDK are required to compile the APK:
1. Open `E:\personal\mjx-drive\android` in Android Studio and click **Build > Build APK(s)**, OR
2. Push to GitHub and run `.github/workflows/build-apk.yml` (GitHub Actions) to download `mjx-driver-debug-apk`.
