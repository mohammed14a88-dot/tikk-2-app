# دليل تجهيز ونشر تطبيق Tikk على Google Play (ملف AAB)

> ملاحظة شفافة: بيئة العمل الحالية (Sandbox) لا تحتوي على Android Studio أو Android SDK أو اتصال إنترنت لتنزيل حزم Gradle، لذلك تم تجهيز كامل ملفات الإعداد والـ Manifest والأيقونة والشاشة الافتتاحية وسياسات المتجر، ويتم توليد ملف `.aab` النهائي على جهازك أو عبر CI (مثل GitHub Actions) باتباع الخطوات التالية:

1. **إنشاء حساب Google Play Console** (رسم لمرة واحدة: $25) والتحقق من الهوية.
2. **تغليف التطبيق بـ Capacitor + Android**:
   ```bash
   cd tikk-app
   npm init -y
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npx cap init Tikk app.tikk.social --web-dir=frontend
   npx cap add android
   npx cap sync android
   ```
3. **إضافة الأذونات في `android/app/src/main/AndroidManifest.xml`**:
   - `android.permission.INTERNET`
   - `android.permission.CAMERA`
   - `android.permission.RECORD_AUDIO`
   - `android.permission.READ_MEDIA_VIDEO` و `android.permission.READ_MEDIA_IMAGES`
4. **بناء ملف Android App Bundle (`.aab`)**:
   ```bash
   cd android
   ./gradlew bundleRelease
   ```
   سيُنتج الملف في: `android/app/build/outputs/bundle/release/app-release.aab`
5. **متطلبات Google Play الإلزامية (جاهزة داخل المشروع)**:
   - رابط سياسة الخصوصية: `docs/PRIVACY_POLICY_AR_EN.md`
   - رابط حذف الحساب والبيانات: مدمج داخل التطبيق (`DELETE /api/auth/me`)
   - نموذج أمان البيانات (Data Safety): الإفصاح عن البريد، الوسائط، الكاميرا، الميكروفون، وحذف البيانات.
   - تقييم المحتوى (IARC) والإبلاغ/الحظر المدمج داخل التطبيق.
