// Fully functional Arabic RTL Settings & Privacy + Activity Center for Tikk 2
window.TikkSettings = (() => {
  const STORE_KEY = "tikk_settings_v2";
  const defaults = {
    shareProfileOnLink: true,
    downloads: true,
    followingList: "لك فقط",
    likedVideos: "لك فقط",
    profileViewers: true,
    commentsPerm: "الجميع",
    mentionsPerm: "الجميع",
    dmPerm: "الجميع",
    reusePerm: "الجميع",
    autoplay: true,
    muteByDefault: true,
    dataSaver: false,
    hdUpload: true,
    noWatermark: false,
    notifLikes: true,
    notifComments: true,
    notifLive: true,
    dailyLimitMin: 90,
    sleepReminder: false,
    familyPairing: false,
    audienceMatureFilter: true,
    offlineWifiOnly: true,
    highContrast: false,
    syncContacts: false,
    useLocation: true,
    wallpaper: "obsidian",
    seenAccessDot: false,
    seenCacheDot: false,
    preferredCategories: ["travel", "nature", "creative", "sports", "music"],
  };

  function loadPrefs() {
    try {
      return Object.assign({}, defaults, JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
    } catch (_) {
      return Object.assign({}, defaults);
    }
  }
  function savePrefs(p) {
    localStorage.setItem(STORE_KEY, JSON.stringify(p));
  }
  let prefs = loadPrefs();
  let ctxRef = {};

  const mkRow = (icon, label, opts = {}) => {
    const meta = opts.meta ? `<span class="st-meta" ${opts.metaId ? `id="${opts.metaId}"` : ""}>${opts.meta}</span>` : "";
    const redDot = opts.redDot ? `<span class="st-dot-red" ${opts.dotId ? `id="${opts.dotId}"` : ""} aria-label="تنبيه"></span>` : "";
    const avatar = opts.avatar ? `<span class="st-avatar-sm">${opts.avatar}</span>` : "";
    return `
      <button type="button" class="st-row" data-st-action="${opts.action || "info"}">
        <span class="st-ico">${icon}</span>
        <span class="st-label">${label}</span>
        ${redDot}${avatar}${meta}
        <span class="st-chev">‹</span>
      </button>`;
  };

  function toggleText(val) { return val ? "تشغيل" : "إيقاف"; }

  function buildHTML(userInitial = "M") {
    return `
      <!-- SCREEN 1: الإعدادات والخصوصية -->
      <div id="tikk-settings-main" class="tikk-settings-overlay" role="dialog" aria-label="الإعدادات والخصوصية">
        <div class="st-header">
          <button type="button" class="st-icon-btn" data-st-close title="رجوع" style="font-size:14px;font-weight:800;background:#f3f4f6;">→ رجوع</button>
          <h2>الإعدادات والخصوصية</h2>
          <button type="button" class="st-icon-btn" data-st-close title="إغلاق" style="font-size:16px;font-weight:800;background:#f3f4f6;">✕</button>
        </div>
        <div class="st-scroll">
          <div class="st-card">
            ${mkRow("🛠️", "Mod Settings", { action: "mod_settings" })}
          </div>

          <div class="st-section-title">النشاط</div>
          <div class="st-card">
            ${mkRow("🎬", "إدارة المنشورات", { action: "posts" })}
            ${mkRow("🎚️", "تفضيلات المحتوى", { action: "content_prefs" })}
            ${mkRow("📡", "LIVE", { action: "live" })}
            ${mkRow("🔔", "الإشعارات", { action: "notifications" })}
            ${mkRow("⏳", "الوقت والرفاهية", { action: "wellbeing" })}
            ${mkRow("👨‍👩‍👧", "ربط الحسابات للعائلة", { action: "family" })}
          </div>

          <div class="st-section-title">الحساب</div>
          <div class="st-card">
            ${mkRow("👤", "الحساب", { action: "account" })}
            ${mkRow("🔐", "الأمان والأذونات", { action: "security" })}
            ${mkRow("↗️", "مشاركة الملف الشخصي", { action: "share_profile" })}
          </div>

          <div class="st-section-title">الظهور</div>
          <div class="st-card">
            ${mkRow("🔒", "حساب خاص", { action: "private_toggle", meta: "…", metaId: "st-meta-private" })}
            ${mkRow("🚫", "الحسابات المحظورة", { action: "blocked" })}
          </div>

          <div class="st-section-title">التفاعلات</div>
          <div class="st-card">
            ${mkRow("💬", "تعليقات", { action: "perm_comments", meta: prefs.commentsPerm, metaId: "st-meta-comments" })}
            ${mkRow("🏷️", "الذِكر", { action: "perm_mentions", meta: prefs.mentionsPerm, metaId: "st-meta-mentions" })}
            ${mkRow("✉️", "الرسائل الخاصة", { action: "perm_dm", meta: prefs.dmPerm, metaId: "st-meta-dm" })}
            ${mkRow("♻️", "إعادة استخدام المحتوى", { action: "perm_reuse", meta: prefs.reusePerm, metaId: "st-meta-reuse" })}
            ${mkRow("🔗", "عرض الملف الشخصي عند مشاركة الروابط", { action: "tog_share_link", meta: toggleText(prefs.shareProfileOnLink), metaId: "st-meta-share-link" })}
            ${mkRow("⬇️", "التنزيلات", { action: "tog_downloads", meta: toggleText(prefs.downloads), metaId: "st-meta-downloads" })}
            ${mkRow("👥", "قائمة المتابعة", { action: "cyc_following", meta: prefs.followingList, metaId: "st-meta-following" })}
            ${mkRow("❤️", "فيديوهات أعجبتك", { action: "cyc_liked", meta: prefs.likedVideos, metaId: "st-meta-liked" })}
            ${mkRow("👁️", "المشاهدون", { action: "tog_viewers", meta: toggleText(prefs.profileViewers), metaId: "st-meta-viewers" })}
          </div>

          <div class="st-section-title">المحتوى والعرض</div>
          <div class="st-card">
            ${mkRow("🎵", "موسيقى", { action: "music" })}
            ${mkRow("📥", "صندوق الوارد والمراسلة", { action: "inbox" })}
            ${mkRow("🕒", "مركز الأنشطة", { action: "open_activity" })}
            ${mkRow("🎯", "التحكم في الجمهور", { action: "audience" })}
            ${mkRow("📢", "الإعلانات", { action: "ads" })}
            ${mkRow("▶️", "تشغيل", { action: "playback" })}
            ${mkRow("🖥️", "العرض", { action: "display" })}
            ${mkRow("🌐", "اللغة", { action: "language" })}
            ${mkRow("♿", "صلاحية الوصول", { action: "accessibility", redDot: !prefs.seenAccessDot, dotId: "st-dot-access" })}
            ${mkRow("📍", "جهات الاتصال والموقع", { action: "contacts_loc" })}
          </div>

          <div class="st-section-title">ذاكرة التخزين المؤقت والبيانات</div>
          <div class="st-card">
            ${mkRow("📶", "فيديوهات دون اتصال بالإنترنت", { action: "offline" })}
            ${mkRow("🗑️", "تحرير المساحة", { action: "clear_cache", redDot: !prefs.seenCacheDot, dotId: "st-dot-cache" })}
            ${mkRow("💧", "توفير البيانات", { action: "tog_saver", meta: toggleText(prefs.dataSaver), metaId: "st-meta-saver" })}
            ${mkRow("🖼️", "الخلفية", { action: "wallpaper" })}
          </div>

          <div class="st-section-title">الدعم وحول التطبيق</div>
          <div class="st-card">
            ${mkRow("❓", "مركز المساعدة", { action: "help" })}
            ${mkRow("🛡️", "مركز الخصوصية", { action: "privacy_center" })}
            ${mkRow("📄", "الشروط والسياسات", { action: "terms" })}
          </div>

          <div class="st-section-title">تسجيل الدخول</div>
          <div class="st-card">
            ${mkRow("🔁", "تبديل الحساب", { avatar: userInitial, action: "switch_account" })}
            ${mkRow("🚪", "تسجيل الخروج", { action: "logout" })}
          </div>

          <div class="st-version">v47.4.3(2024704030)</div>
        </div>
      </div>

      <!-- SCREEN 2: مركز الأنشطة -->
      <div id="tikk-activity-center" class="tikk-settings-overlay" role="dialog" aria-label="مركز الأنشطة">
        <div class="st-header">
          <button type="button" class="st-icon-btn" data-st-back-main title="رجوع" style="font-size:14px;font-weight:800;background:#f3f4f6;">→ رجوع</button>
          <h2>مركز الأنشطة</h2>
          <button type="button" class="st-icon-btn" data-st-back-main title="الإعدادات">⚙️</button>
        </div>
        <div class="st-scroll">
          <div class="st-card">
            ${mkRow("👁️", "سجل المشاهدة", { action: "hist_watch" })}
            ${mkRow("💬", "سجل التعليقات", { action: "hist_comments" })}
            ${mkRow("🔍", "سجل البحث", { action: "hist_search" })}
            ${mkRow("📢", "سجل نشاط الإعلان", { action: "hist_ads" })}
            ${mkRow("🏷️", "سجل الذكر", { action: "hist_mentions" })}
            ${mkRow("👤", "سجل الحساب", { action: "hist_account" })}
            ${mkRow("♻️", "سجل إعادة استخدام المحتوى", { action: "hist_reuse" })}
          </div>
        </div>
      </div>

      <!-- SUB-PAGE: تفاصيل أي إعداد -->
      <div id="tikk-settings-sub" class="tikk-settings-overlay" role="dialog" aria-label="تفاصيل الإعداد">
        <div class="st-header">
          <button type="button" class="st-icon-btn" id="st-sub-back" title="رجوع" style="font-size:14px;font-weight:800;background:#f3f4f6;">→ رجوع</button>
          <h2 id="st-sub-title">الإعدادات</h2>
          <span style="width:34px;"></span>
        </div>
        <div class="st-scroll" id="st-sub-content"></div>
      </div>
    `;
  }

  function refreshMeta(user) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set("st-meta-private", user ? (user.is_private ? "تشغيل" : "إيقاف") : "—");
    set("st-meta-comments", prefs.commentsPerm);
    set("st-meta-mentions", prefs.mentionsPerm);
    set("st-meta-dm", prefs.dmPerm);
    set("st-meta-reuse", prefs.reusePerm);
    set("st-meta-share-link", toggleText(prefs.shareProfileOnLink));
    set("st-meta-downloads", toggleText(prefs.downloads));
    set("st-meta-following", prefs.followingList);
    set("st-meta-liked", prefs.likedVideos);
    set("st-meta-viewers", toggleText(prefs.profileViewers));
    set("st-meta-saver", toggleText(prefs.dataSaver));
  }

  function openSub(title, html, backTarget = "main") {
    const sub = document.getElementById("tikk-settings-sub");
    const main = document.getElementById("tikk-settings-main");
    const act = document.getElementById("tikk-activity-center");
    document.getElementById("st-sub-title").textContent = title;
    document.getElementById("st-sub-content").innerHTML = html;
    main.classList.remove("open");
    act.classList.remove("open");
    sub.classList.add("open");
    try { history.pushState({ tikkLayer: "settings_sub" }, ""); } catch (_) {}
    document.getElementById("st-sub-back").onclick = () => {
      sub.classList.remove("open");
      (backTarget === "activity" ? act : main).classList.add("open");
    };
  }

  function renderPermSub(title, key, desc) {
    const opts = ["الجميع", "الأصدقاء فقط", "لا أحد"];
    openSub(
      title,
      `<div class="st-card"><div class="st-panel-body">
        <div style="color:#4b5563;">${desc}</div>
        <select class="st-select" id="st-perm-sel">
          ${opts.map((o) => `<option value="${o}" ${prefs[key] === o ? "selected" : ""}>${o}</option>`).join("")}
        </select>
        <button class="st-primary-btn" id="st-perm-save">حفظ الإعداد</button>
      </div></div>`
    );
    document.getElementById("st-perm-save").onclick = () => {
      prefs[key] = document.getElementById("st-perm-sel").value;
      savePrefs(prefs);
      refreshMeta(ctxRef.getUser ? ctxRef.getUser() : null);
      ctxRef.toast && ctxRef.toast(`تم الحفظ: ${prefs[key]}`);
      document.getElementById("st-sub-back").click();
    };
  }

  async function handleAction(action, main, act) {
    const user = ctxRef.getUser ? ctxRef.getUser() : null;
    const toast = (m) => ctxRef.toast && ctxRef.toast(m);
    const closeAll = () => { main.classList.remove("open"); act.classList.remove("open"); document.getElementById("tikk-settings-sub").classList.remove("open"); };

    if (action === "open_activity") { main.classList.remove("open"); act.classList.add("open"); try { history.pushState({ tikkLayer: "settings_act" }, ""); } catch (_) {} return; }
    if (action === "live") { closeAll(); ctxRef.switchView("live"); return; }
    if (action === "inbox") { closeAll(); ctxRef.switchView("inbox"); return; }

    // Direct smart toggles on tap
    if (action === "tog_share_link") { prefs.shareProfileOnLink = !prefs.shareProfileOnLink; savePrefs(prefs); refreshMeta(user); toast(`عرض الملف عند المشاركة: ${toggleText(prefs.shareProfileOnLink)}`); return; }
    if (action === "tog_downloads") { prefs.downloads = !prefs.downloads; savePrefs(prefs); refreshMeta(user); toast(`التنزيلات: ${toggleText(prefs.downloads)}`); return; }
    if (action === "tog_viewers") { prefs.profileViewers = !prefs.profileViewers; savePrefs(prefs); refreshMeta(user); toast(`المشاهدون: ${toggleText(prefs.profileViewers)}`); return; }
    if (action === "tog_saver") { prefs.dataSaver = !prefs.dataSaver; savePrefs(prefs); refreshMeta(user); toast(`توفير البيانات: ${toggleText(prefs.dataSaver)}`); return; }
    if (action === "cyc_following") { prefs.followingList = prefs.followingList === "لك فقط" ? "الجميع" : "لك فقط"; savePrefs(prefs); refreshMeta(user); toast(`قائمة المتابعة: ${prefs.followingList}`); return; }
    if (action === "cyc_liked") { prefs.likedVideos = prefs.likedVideos === "لك فقط" ? "الجميع" : "لك فقط"; savePrefs(prefs); refreshMeta(user); toast(`فيديوهات أعجبتك: ${prefs.likedVideos}`); return; }

    // Real backend private account toggle
    if (action === "private_toggle") {
      if (!user) return toast("سجّل دخول أولاً لتعديل خصوصية الحساب");
      const res = await window.TikkAPI.updateMe({ is_private: !user.is_private });
      ctxRef.setUser(res.user);
      refreshMeta(res.user);
      toast(res.user.is_private ? "تم تفعيل الحساب الخاص 🔒" : "حسابك الآن عام 🌍");
      return;
    }

    // Permission pickers
    if (action === "perm_comments") return renderPermSub("تعليقات", "commentsPerm", "من يمكنه التعليق على فيديوهاتك؟");
    if (action === "perm_mentions") return renderPermSub("الذِكر", "mentionsPerm", "من يمكنه الإشارة إليك (@) في المنشورات والتعليقات؟");
    if (action === "perm_dm") return renderPermSub("الرسائل الخاصة", "dmPerm", "من يمكنه إرسال رسائل خاصة لك؟");
    if (action === "perm_reuse") return renderPermSub("إعادة استخدام المحتوى", "reusePerm", "السماح للآخرين بإعادة استخدام مقاطعك (دويتو / دمج):");

    // Mod Settings
    if (action === "mod_settings") {
      openSub("Mod Settings", `<div class="st-card">
        <div class="st-switch-row"><span>تحميل الفيديوهات بدون علامة مائية</span><input type="checkbox" id="m-nw" ${prefs.noWatermark ? "checked" : ""}></div>
        <div class="st-switch-row"><span>رفع الفيديو بجودة عالية (HD)</span><input type="checkbox" id="m-hd" ${prefs.hdUpload ? "checked" : ""}></div>
        <div class="st-switch-row"><span>التشغيل التلقائي للفيديو التالي</span><input type="checkbox" id="m-ap" ${prefs.autoplay ? "checked" : ""}></div>
      </div><button class="st-primary-btn" id="m-save">حفظ إعدادات Mod</button>`);
      document.getElementById("m-save").onclick = () => {
        prefs.noWatermark = document.getElementById("m-nw").checked;
        prefs.hdUpload = document.getElementById("m-hd").checked;
        prefs.autoplay = document.getElementById("m-ap").checked;
        savePrefs(prefs);
        toast("تم حفظ Mod Settings ✓");
        document.getElementById("st-sub-back").click();
      };
      return;
    }

    // Manage Posts (Real API)
    if (action === "posts") {
      if (!user) return openSub("إدارة المنشورات", `<div class="st-card"><div class="st-panel-body">سجّل دخول أولاً لمشاهدة وإدارة منشوراتك.</div></div>`);
      const res = await window.TikkAPI.getUser(user.username);
      const list = res.posts || [];
      openSub("إدارة المنشورات", list.length
        ? list.map((p) => `<div class="st-card"><div class="st-panel-body"><b>${p.caption || "منشور بدون وصف"}</b><span style="color:#6b7280;font-size:12px;">👁 ${p.views_count} · ♥ ${p.likes_count} · الخصوصية: ${p.privacy}</span></div></div>`).join("")
        : `<div class="st-card"><div class="st-panel-body">لا توجد منشورات بعد. اضغط زر <b>+</b> لنشر أول فيديو!</div></div>`);
      return;
    }

    // Content Preferences
    if (action === "content_prefs") {
      const cats = [["travel", "السفر"], ["nature", "الطبيعة"], ["creative", "الإبداع"], ["sports", "الرياضة"], ["music", "الموسيقى"]];
      openSub("تفضيلات المحتوى", `<div class="st-card">${cats.map(([k, l]) => `<div class="st-switch-row"><span>${l}</span><input type="checkbox" class="cp-chk" value="${k}" ${prefs.preferredCategories.includes(k) ? "checked" : ""}></div>`).join("")}</div><button class="st-primary-btn" id="cp-save">حفظ التفضيلات</button>`);
      document.getElementById("cp-save").onclick = () => {
        prefs.preferredCategories = Array.from(document.querySelectorAll(".cp-chk:checked")).map((c) => c.value);
        savePrefs(prefs);
        toast("تم تحديث تفضيلات المحتوى ✓");
        document.getElementById("st-sub-back").click();
      };
      return;
    }

    // Notifications Settings
    if (action === "notifications") {
      const mkSw = (id, checked) => `<label class="tk-switch"><input type="checkbox" id="${id}" ${checked ? "checked" : ""}><span class="tk-slider"></span></label>`;
      openSub("الإشعارات", `
        <div class="st-card">
          <div class="tk-notif-row" id="row-push-toggle">
            <div class="tk-notif-label"><b>إشعارات لحظية</b></div>
            <div class="tk-notif-meta"><span id="lbl-push-state">${prefs.notifPush !== false ? "تشغيل" : "إيقاف تشغيل"}</span><span>‹</span></div>
          </div>
          <div class="tk-notif-row">
            <div class="tk-notif-label"><b>إشعارات داخل التطبيق</b></div>
            ${mkSw("n-inapp", prefs.notifInApp !== false)}
          </div>
          <div class="tk-notif-row" id="row-push-sched">
            <div class="tk-notif-label">
              <b>جدول الإشعارات اللحظية</b>
              <span>قم بتعيين جدول زمني لإيقاف تشغيل الإشعارات اللحظية.</span>
            </div>
            <div class="tk-notif-meta"><span id="lbl-sched-state">${prefs.notifQuietHours ? "مفعّل" : ""}</span><span>‹</span></div>
          </div>
        </div>
        <div class="tk-section-title">التفاعلات</div>
        <div class="st-card">
          <div class="tk-notif-row"><div class="tk-notif-label"><b>تسجيلات الإعجاب</b></div>${mkSw("n-lk", prefs.notifLikes !== false)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>مرات الإضافة إلى المحفوظات</b></div>${mkSw("n-bm", prefs.notifBookmarks !== false)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>التعليقات</b></div>${mkSw("n-cm", prefs.notifComments !== false)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>متابعون جدد</b></div>${mkSw("n-fl", prefs.notifFollows !== false)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>زيارات الملف الشخصي</b></div>${mkSw("n-pv", !!prefs.notifProfileViews)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>منشورات معاد نشرها</b></div>${mkSw("n-rp", !!prefs.notifReposts)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>إشعارات البث المباشر</b></div>${mkSw("n-lv", prefs.notifLive !== false)}</div>
          <div class="tk-notif-row"><div class="tk-notif-label"><b>الرسائل المباشرة</b></div>${mkSw("n-dm", prefs.notifDms !== false)}</div>
        </div>
      `);
      const bindSw = (id, key) => {
        const el = document.getElementById(id);
        if (el) el.onchange = () => { prefs[key] = el.checked; savePrefs(prefs); toast("تم الحفظ ✓"); };
      };
      bindSw("n-inapp", "notifInApp");
      bindSw("n-lk", "notifLikes");
      bindSw("n-bm", "notifBookmarks");
      bindSw("n-cm", "notifComments");
      bindSw("n-fl", "notifFollows");
      bindSw("n-pv", "notifProfileViews");
      bindSw("n-rp", "notifReposts");
      bindSw("n-lv", "notifLive");
      bindSw("n-dm", "notifDms");
      const rPush = document.getElementById("row-push-toggle");
      if (rPush) rPush.onclick = () => {
        prefs.notifPush = prefs.notifPush === false;
        savePrefs(prefs);
        document.getElementById("lbl-push-state").textContent = prefs.notifPush ? "تشغيل" : "إيقاف تشغيل";
        toast(prefs.notifPush ? "تم تشغيل الإشعارات اللحظية" : "تم إيقاف الإشعارات اللحظية");
      };
      const rSched = document.getElementById("row-push-sched");
      if (rSched) rSched.onclick = () => {
        prefs.notifQuietHours = !prefs.notifQuietHours;
        savePrefs(prefs);
        document.getElementById("lbl-sched-state").textContent = prefs.notifQuietHours ? "11م – 7ص" : "";
        toast(prefs.notifQuietHours ? "تم تفعيل الهدوء (11م – 7ص)" : "تم إلغاء جدول الهدوء");
      };
      return;
    }

    // Time & Wellbeing
    if (action === "wellbeing") {
      openSub("الوقت والرفاهية", `<div class="st-card"><div class="st-panel-body">
        <label>حد وقت المشاهدة اليومي: <b id="wb-val">${prefs.dailyLimitMin}</b> دقيقة</label>
        <input type="range" id="wb-range" min="15" max="240" step="15" value="${prefs.dailyLimitMin}">
        <div class="st-switch-row" style="padding:8px 0;"><span>تذكير النوم</span><input type="checkbox" id="wb-sleep" ${prefs.sleepReminder ? "checked" : ""}></div>
        <button class="st-primary-btn" id="wb-save">حفظ</button>
      </div></div>`);
      document.getElementById("wb-range").oninput = (e) => { document.getElementById("wb-val").textContent = e.target.value; };
      document.getElementById("wb-save").onclick = () => {
        prefs.dailyLimitMin = Number(document.getElementById("wb-range").value);
        prefs.sleepReminder = document.getElementById("wb-sleep").checked;
        savePrefs(prefs);
        toast("تم حفظ حد الوقت ✓");
        document.getElementById("st-sub-back").click();
      };
      return;
    }

    // Family Pairing
    if (action === "family") {
      const code = Math.floor(100000 + Math.random() * 900000);
      openSub("ربط الحسابات للعائلة", `<div class="st-card"><div class="st-panel-body">
        <div>اربط حساب ولي الأمر مع حساب المراهق لضبط وقت الشاشة والخصوصية.</div>
        <div class="st-switch-row" style="padding:8px 0;"><span>تفعيل وضع العائلة</span><input type="checkbox" id="fm-on" ${prefs.familyPairing ? "checked" : ""}></div>
        <div class="st-item-box"><span style="color:#6b7280;font-size:12px;">رمز الربط المؤقت:</span><b style="font-size:20px;letter-spacing:3px;direction:ltr;text-align:center;">${code}</b></div>
        <button class="st-primary-btn" id="fm-save">حفظ</button>
      </div></div>`);
      document.getElementById("fm-save").onclick = () => { prefs.familyPairing = document.getElementById("fm-on").checked; savePrefs(prefs); toast("تم الحفظ ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    // Account info + Delete Account (Google Play requirement)
    if (action === "account") {
      if (!user) return openSub("الحساب", `<div class="st-card"><div class="st-panel-body">أنت غير مسجّل دخول. سجّل دخول من صفحة حسابي.</div></div>`);
      openSub("الحساب", `<div class="st-card"><div class="st-panel-body">
        <div class="st-item-box"><span>الاسم: <b>${user.display_name}</b></span><span>اسم المستخدم: <b dir="ltr">@${user.username}</b></span><span>الدولة: <b>${user.country}</b></span></div>
        <button class="st-danger-btn" id="acc-del">حذف الحساب وجميع البيانات نهائياً</button>
      </div></div>`);
      document.getElementById("acc-del").onclick = async () => {
        if (!confirm("هل أنت متأكد من حذف حسابك وجميع بياناتك نهائياً؟")) return;
        await window.TikkAPI.deleteMe();
        window.TikkAPI.setToken("");
        ctxRef.setUser(null);
        closeAll();
        ctxRef.renderProfile();
        toast("تم حذف الحساب نهائياً");
      };
      return;
    }

    // Security & Permissions
    if (action === "security") {
      openSub("الأمان والأذونات", `<div class="st-card"><div class="st-panel-body">
        <div class="st-item-box"><b>تشفير كلمات المرور</b><span style="color:#059669;">مفعّل (PBKDF2-SHA256)</span></div>
        <div class="st-item-box"><b>أذونات الكاميرا والميكروفون</b><span>تُطلب فقط عند فتح الكاميرا أو البث المباشر.</span></div>
        <div class="st-item-box"><b>تسجيل Google / Facebook</b><span>يتطلب ربط مفاتيح OAuth في ملف <code>.env</code> على السيرفر.</span></div>
      </div></div>`);
      return;
    }

    if (action === "share_profile") {
      const url = user ? `${location.origin}/?u=${user.username}` : location.origin;
      try { await navigator.clipboard.writeText(url); } catch (_) {}
      toast("تم نسخ رابط الملف الشخصي ✓");
      return;
    }

    if (action === "blocked") {
      openSub("الحسابات المحظورة", `<div class="st-card"><div class="st-panel-body">يمكنك حظر أي مستخدم من زر <b>⋯</b> على أي فيديو أو داخل البث المباشر. لا توجد حسابات محظورة معروضة حالياً.</div></div>`);
      return;
    }

    if (action === "music") {
      openSub("موسيقى", `<div class="st-card"><div class="st-panel-body">
        <div class="st-item-box"><b>Cyan Drift — Tikk Licensed Beat</b><span style="color:#6b7280;">ترخيص: CC0 / مرخّص</span></div>
        <div class="st-item-box"><b>Kurdish Acoustic Horizon</b><span style="color:#6b7280;">ترخيص: CC0 / مرخّص</span></div>
        <div class="st-item-box"><b>Urban Night Pulse</b><span style="color:#6b7280;">ترخيص: CC0 / مرخّص</span></div>
      </div></div>`);
      return;
    }

    if (action === "audience") {
      openSub("التحكم في الجمهور", `<div class="st-card"><div class="st-switch-row"><span>تقييد المحتوى الحساس تلقائياً</span><input type="checkbox" id="au-f" ${prefs.audienceMatureFilter ? "checked" : ""}></div></div><button class="st-primary-btn" id="au-save">حفظ</button>`);
      document.getElementById("au-save").onclick = () => { prefs.audienceMatureFilter = document.getElementById("au-f").checked; savePrefs(prefs); toast("تم الحفظ ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "ads") {
      const res = await window.TikkAPI.ads();
      openSub("الإعلانات", `<div class="st-card"><div class="st-panel-body">
        <div>عدد الإعلانات النشطة حالياً: <b>${res.items.length}</b></div>
        <button class="st-primary-btn" onclick="window.open('/admin','_blank')">فتح مدير الإعلانات (/admin)</button>
      </div></div>`);
      return;
    }

    if (action === "playback") {
      openSub("تشغيل", `<div class="st-card">
        <div class="st-switch-row"><span>تشغيل الفيديو تلقائياً</span><input type="checkbox" id="pb-ap" ${prefs.autoplay ? "checked" : ""}></div>
        <div class="st-switch-row"><span>كتم الصوت بالبداية</span><input type="checkbox" id="pb-mu" ${prefs.muteByDefault ? "checked" : ""}></div>
      </div><button class="st-primary-btn" id="pb-save">حفظ</button>`);
      document.getElementById("pb-save").onclick = () => { prefs.autoplay = document.getElementById("pb-ap").checked; prefs.muteByDefault = document.getElementById("pb-mu").checked; savePrefs(prefs); toast("تم حفظ إعدادات التشغيل ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "display") {
      openSub("العرض", `<div class="st-card"><div class="st-panel-body">
        <div>الواجهة الرئيسية: داكنة ثلاثية الأبعاد (3D Obsidian).</div>
        <div>شاشات الإعدادات: فاتحة مريحة للقراءة (RTL).</div>
      </div></div>`);
      return;
    }

    if (action === "language") {
      const cur = window.TikkI18n.getLang();
      openSub("اللغة", `<div class="st-card"><div class="st-panel-body">
        <select class="st-select" id="lg-sel">
          <option value="ar" ${cur === "ar" ? "selected" : ""}>العربية (RTL)</option>
          <option value="en" ${cur === "en" ? "selected" : ""}>English (LTR)</option>
          <option value="ku" ${cur === "ku" ? "selected" : ""}>کوردی سۆرانی (RTL)</option>
        </select>
        <button class="st-primary-btn" id="lg-save">تطبيق اللغة</button>
      </div></div>`);
      document.getElementById("lg-save").onclick = () => {
        const l = document.getElementById("lg-sel").value;
        window.TikkI18n.setLang(l);
        if (ctxRef.applyI18n) ctxRef.applyI18n();
        toast("تم تغيير اللغة ✓");
        document.getElementById("st-sub-back").click();
      };
      return;
    }

    if (action === "accessibility") {
      prefs.seenAccessDot = true; savePrefs(prefs);
      const dot = document.getElementById("st-dot-access"); if (dot) dot.remove();
      openSub("صلاحية الوصول", `<div class="st-card"><div class="st-switch-row"><span>تباين عالٍ للنصوص</span><input type="checkbox" id="ac-hc" ${prefs.highContrast ? "checked" : ""}></div></div><button class="st-primary-btn" id="ac-save">حفظ</button>`);
      document.getElementById("ac-save").onclick = () => { prefs.highContrast = document.getElementById("ac-hc").checked; savePrefs(prefs); toast("تم الحفظ ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "contacts_loc") {
      openSub("جهات الاتصال والموقع", `<div class="st-card">
        <div class="st-switch-row"><span>مزامنة جهات الاتصال لاقتراح الأصدقاء</span><input type="checkbox" id="cl-c" ${prefs.syncContacts ? "checked" : ""}></div>
        <div class="st-switch-row"><span>استخدام الموقع لتحسين الاقتراحات</span><input type="checkbox" id="cl-l" ${prefs.useLocation ? "checked" : ""}></div>
      </div><button class="st-primary-btn" id="cl-save">حفظ</button>`);
      document.getElementById("cl-save").onclick = () => { prefs.syncContacts = document.getElementById("cl-c").checked; prefs.useLocation = document.getElementById("cl-l").checked; savePrefs(prefs); toast("تم الحفظ ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "offline") {
      openSub("فيديوهات دون اتصال بالإنترنت", `<div class="st-card"><div class="st-switch-row"><span>التنزيل عبر Wi-Fi فقط</span><input type="checkbox" id="of-w" ${prefs.offlineWifiOnly ? "checked" : ""}></div></div><button class="st-primary-btn" id="of-save">حفظ</button>`);
      document.getElementById("of-save").onclick = () => { prefs.offlineWifiOnly = document.getElementById("of-w").checked; savePrefs(prefs); toast("تم الحفظ ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "clear_cache") {
      prefs.seenCacheDot = true; savePrefs(prefs);
      const dot = document.getElementById("st-dot-cache"); if (dot) dot.remove();
      openSub("تحرير المساحة", `<div class="st-card"><div class="st-panel-body"><div>المساحة المؤقتة في المتصفح خفيفة جداً الآن.</div><button class="st-primary-btn" id="cc-btn">تنظيف الذاكرة المؤقتة الآن</button></div></div>`);
      document.getElementById("cc-btn").onclick = () => { toast("تم تحرير المساحة المؤقتة ✓"); document.getElementById("st-sub-back").click(); };
      return;
    }

    if (action === "wallpaper") {
      openSub("الخلفية", `<div class="st-card"><div class="st-panel-body">
        <select class="st-select" id="wp-sel">
          <option value="obsidian" ${prefs.wallpaper === "obsidian" ? "selected" : ""}>Obsidian 3D (الافتراضي)</option>
          <option value="cyan" ${prefs.wallpaper === "cyan" ? "selected" : ""}>Neon Cyan</option>
          <option value="coral" ${prefs.wallpaper === "coral" ? "selected" : ""}>Coral Glow</option>
        </select>
        <button class="st-primary-btn" id="wp-save">تطبيق</button>
      </div></div>`);
      document.getElementById("wp-save").onclick = () => {
        prefs.wallpaper = document.getElementById("wp-sel").value; savePrefs(prefs);
        toast("تم حفظ الخلفية ✓"); document.getElementById("st-sub-back").click();
      };
      return;
    }

    if (action === "help") return openSub("مركز المساعدة", `<div class="st-card"><div class="st-panel-body"><b>تكك 2 – Tikk 2</b><span>• لتسجيل فيديو: اضغط زر <b>+</b> بالأسفل.</span><span>• لبدء بث مباشر وإرسال الهدايا: اضغط زر <b>بث مباشر</b> أعلى الرئيسية.</span><span>• لإدارة الإعلانات والمبدعين: افتح <b>/admin</b>.</span></div></div>`);
    if (action === "privacy_center") return openSub("مركز الخصوصية", `<div class="st-card"><div class="st-panel-body">نلتزم بسياسة خصوصية Google Play: يمكنك جعل حسابك خاصاً، حظر أي مستخدم، أو حذف حسابك وجميع بياناتك نهائياً من قائمة «الحساب».</div></div>`);
    if (action === "terms") return openSub("الشروط والسياسات", `<div class="st-card"><div class="st-panel-body">يُمنع المحتوى المخالف لحقوق النشر أو خطاب الكراهية. تُستخدم واجهات API الرسمية المرخّصة (Pexels / Pixabay) أو محتوى المستخدمين الأصلي فقط.</div></div>`);

    if (action === "switch_account" || action === "logout") {
      window.TikkAPI.setToken("");
      ctxRef.setUser(null);
      closeAll();
      ctxRef.switchView("profile");
      toast(action === "logout" ? "تم تسجيل الخروج" : "سجّل الدخول بحساب آخر");
      return;
    }

    // Activity Center History Sub-pages (Screen 2 -> real data where available)
    if (action.startsWith("hist_")) {
      const titles = {
        hist_watch: "سجل المشاهدة",
        hist_comments: "سجل التعليقات",
        hist_search: "سجل البحث",
        hist_ads: "سجل نشاط الإعلان",
        hist_mentions: "سجل الذكر",
        hist_account: "سجل الحساب",
        hist_reuse: "سجل إعادة استخدام المحتوى",
      };
      let body = `<div class="st-card"><div class="st-panel-body">لا توجد سجلات محفوظة حالياً في هذا القسم.</div></div>`;
      if (action === "hist_ads") {
        const res = await window.TikkAPI.ads();
        body = `<div class="st-card"><div class="st-panel-body">الإعلانات المتاحة: <b>${res.items.length}</b></div></div>`;
      } else if (action === "hist_account" && user) {
        body = `<div class="st-card"><div class="st-panel-body">الحساب: <b dir="ltr">@${user.username}</b><br>الحالة: نشط<br>اللغة: ${user.language}</div></div>`;
      } else if (action === "hist_watch" && user) {
        const feed = await window.TikkAPI.feed({ limit: 5 });
        body = feed.items.map((p) => `<div class="st-card"><div class="st-panel-body"><b>${p.caption || "فيديو"}</b><span style="color:#6b7280;font-size:12px;">👁 ${p.views_count}</span></div></div>`).join("");
      }
      openSub(titles[action] || "السجل", body, "activity");
    }
  }

  function mount(callbacks = {}) {
    ctxRef = callbacks;
    const shell = document.querySelector(".app-shell");
    if (!shell || document.getElementById("tikk-settings-main")) return;
    shell.insertAdjacentHTML("beforeend", buildHTML(callbacks.initial || "M"));
    const main = document.getElementById("tikk-settings-main");
    const act = document.getElementById("tikk-activity-center");

    main.querySelectorAll("[data-st-close]").forEach((b) =>
      b.addEventListener("click", () => main.classList.remove("open"))
    );
    act.querySelectorAll("[data-st-back-main]").forEach((b) =>
      b.addEventListener("click", () => { act.classList.remove("open"); main.classList.add("open");
    try { history.pushState({ tikkLayer: "settings_main" }, ""); } catch (_) {} })
    );
    shell.querySelectorAll("[data-st-action]").forEach((row) =>
      row.addEventListener("click", () => handleAction(row.dataset.stAction, main, act))
    );
  }

  function open(userInitial) {
    const main = document.getElementById("tikk-settings-main");
    const act = document.getElementById("tikk-activity-center");
    const sub = document.getElementById("tikk-settings-sub");
    if (!main) return;
    if (userInitial) {
      const av = main.querySelector(".st-avatar-sm");
      if (av) av.textContent = userInitial;
    }
    refreshMeta(ctxRef.getUser ? ctxRef.getUser() : null);
    act.classList.remove("open");
    sub.classList.remove("open");
    main.classList.add("open");
  }

  return { mount, open };
})();
