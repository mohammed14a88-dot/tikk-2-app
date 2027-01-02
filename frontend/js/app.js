(() => {
  const { t, setLang, getLang } = window.TikkI18n;
  const API = window.TikkAPI;

  const state = {
    user: null,
    feedTab: "foryou",
    exploreSort: "latest",
    exploreCat: "",
    activePostId: null,
    pendingMediaBlob: null,
    pendingMediaType: "video",
    pendingMediaName: "clip.webm",
    isRecording: false,
    activeLiveRoom: null,
    activeDmPeer: null,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const CACHE_USER_KEY = "tikk_cached_user";
  function cacheCurrentUser(user) {
    if (!user) return;
    try { localStorage.setItem(CACHE_USER_KEY, JSON.stringify(user)); } catch (_) {}
  }
  function readCachedUser() {
    try {
      const raw = localStorage.getItem(CACHE_USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  window.tikkGoogleCredential = async (response) => {
    try {
      const res = await API.oauth("google", response.credential);
      API.setToken(res.token);
      state.user = res.user;
      cacheCurrentUser(state.user);
      toast("تم تسجيل الدخول بحساب Google");
      renderProfile();
    } catch (err) {
      toast(err.message || "تعذر تسجيل الدخول باستخدام Google");
    }
  };

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function applyI18n() {
    $$("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    $$("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    if ($("#lang-switcher")) $("#lang-switcher").value = getLang();
  }

  function formatCount(n) {
    n = Number(n || 0);
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "K";
    return String(n);
  }


  function showGiftBurst(g) {
    const shell = $(".app-shell");
    const el = document.createElement("div");
    el.className = "gift-burst";
    el.innerHTML = `<span style="font-size:26px;">${g.icon}</span><span><bdi dir="ltr">@${g.sender_username}</bdi> أرسل ${g.gift_name}</span>`;
    shell.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }

  async function openGiftsSheet() {
    if (!state.user) return toast(t("loginRequired"));
    if (!state.activeLiveRoom) return toast("ادخل بثاً مباشراً أولاً");
    const [gRes, wRes] = await Promise.all([API.gifts(), API.wallet()]);
    openSheet(
      `🎁 هدايا ودعم البث • رصيدك: ${wRes.wallet.coins_balance} 🪙`,
      `<div class="muted" style="margin-bottom:8px;">عملات افتراضية للتجربة (تُربط لاحقاً ببوابة دفع مثل Google Play Billing).</div>
       <div class="gift-grid">
         ${gRes.items.map(g => `
           <button class="gift-item" data-send-gift="${g.id}">
             <span class="g-ico">${g.icon}</span>
             <span style="font-size:12px;font-weight:700;">${g.name_ar}</span>
             <span class="g-cost">🪙 ${g.coin_cost}</span>
           </button>`).join("")}
       </div>`
    );
    $("#sheet-body").querySelectorAll("[data-send-gift]").forEach(btn => {
      btn.onclick = async () => {
        try {
          const res = await API.sendGift(state.activeLiveRoom.id, btn.dataset.sendGift);
          closeSheet();
          showGiftBurst(res.transaction);
          toast(`تم الإرسال! الرصيد المتبقي: ${res.coins_balance} 🪙`);
        } catch (err) { toast(err.message); }
      };
    });
  }


  // ---- TIKK 2 v6: Guaranteed Auto-Pause for Videos & YouTube Iframes ----
  function playYouTubeIframe(ifr) {
    if (!ifr || !ifr.contentWindow) return;
    try {
      ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: "unMute", args: [] }), "*");
      ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: "setVolume", args: [100] }), "*");
      ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [] }), "*");
    } catch (_) {}
  }

  function pauseYouTubeIframe(ifr) {
    if (!ifr || !ifr.contentWindow) return;
    try {
      ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: "pauseVideo", args: [] }), "*");
    } catch (_) {}
  }

  function pauseAllFeedMedia(exceptCard = null) {
    const scroller = $("#feed-scroller");
    if (!scroller) return;
    scroller.querySelectorAll(".video-card").forEach((card) => {
      if (exceptCard && card === exceptCard) return;
      const vid = card.querySelector("video");
      if (vid && !vid.paused) {
        try { vid.pause(); } catch (_) {}
      }
      const ifr = card.querySelector("iframe.post-media");
      if (ifr) pauseYouTubeIframe(ifr);
    });
    stopLiveCaptions();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseAllFeedMedia();
  });

  function switchView(name, pushHist = true) {
    document.body.classList.toggle("on-home-view", name === "home");
    document.body.classList.toggle("on-create-view", name === "create");
    $$(".view").forEach((v) => v.classList.remove("active"));
    $(`#view-${name}`).classList.add("active");
    $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
    if (name !== "home") {
      pauseAllFeedMedia();
    }
    if (name !== "create" && name !== "live") {
      window.TikkCamera.stop();
    }
    if (name === "home") loadFeed();
    if (name === "explore") loadExplore();
    if (name === "live") loadLiveRooms();
    if (name === "inbox") loadInbox();
    if (name === "profile") renderProfile();
    if (name === "create") {
      const pv = $("#create-video-preview");
      if (pv) window.TikkCamera.open(pv).catch((e) => toast(e.message || "يرجى السماح بصلاحية الكاميرا"));
    }
    if (pushHist && name !== "home") {
      try { history.pushState({ tikkView: name }, ""); } catch (_) {}
    }
  }

  function openSheet(title, html) {
    $("#sheet-title").textContent = title;
    $("#sheet-body").innerHTML = html;
    const backdrop = $("#sheet-backdrop");
    // The fullscreen player is mounted on body above the app's normal sheets.
    // Lift the sheet out of the app stacking context while the player is open.
    if (document.getElementById("tk-fs-player")) {
      document.body.appendChild(backdrop);
      backdrop.classList.add("tk-over-player");
    }
    backdrop.classList.add("open");
    try { history.pushState({ tikkLayer: "sheet" }, ""); } catch (_) {}
  }
  function closeSheet() {
    $("#sheet-backdrop").classList.remove("open", "tk-share-mode", "tk-over-player", "tk-comments-mode");
  }


  // ---- TIKK 2 v5: Subtitles, Instant Translation & Player View Modes ----
  const SUBTITLE_LANGS = [
    { code: "ar", label: "🇸🇦 العربية (فصحى)", yt: "ar", tl: "ar", speech: "ar-SA" },
    { code: "ar-IQ", label: "🇮🇶 العراقية", yt: "ar", tl: "ar", speech: "ar-IQ", dialect: "لهجة عراقية" },
    { code: "ar-EG", label: "🇪🇬 المصرية", yt: "ar", tl: "ar", speech: "ar-EG", dialect: "لهجة مصرية" },
    { code: "ar-KW", label: "🇰🇼 الكويتية", yt: "ar", tl: "ar", speech: "ar-KW", dialect: "لهجة كويتية" },
    { code: "ku", label: "کوردی (سۆرانی)", yt: "ckb", tl: "ckb", speech: "ckb-IQ" },
    { code: "en", label: "🇺🇸 English", yt: "en", tl: "en", speech: "en-US" },
    { code: "tr", label: "🇹🇷 Türkçe (التركية)", yt: "tr", tl: "tr", speech: "tr-TR" },
    { code: "ko", label: "🇰🇷 한국어 (الكورية)", yt: "ko", tl: "ko", speech: "ko-KR" },
    { code: "zh-CN", label: "🇨🇳 中文 (الصينية)", yt: "zh-Hans", tl: "zh-CN", speech: "zh-CN" },
    { code: "ja", label: "🇯🇵 日本語 (اليابانية)", yt: "ja", tl: "ja", speech: "ja-JP" },
    { code: "fa", label: "🇮🇷 فارسی (الفارسية)", yt: "fa", tl: "fa", speech: "fa-IR" },
    { code: "hi", label: "🇮🇳 हिन्दी (الهندية)", yt: "hi", tl: "hi", speech: "hi-IN" },
    { code: "fr", label: "🇫🇷 Français (الفرنسية)", yt: "fr", tl: "fr", speech: "fr-FR" },
    { code: "es", label: "🇪🇸 Español (الإسبانية)", yt: "es", tl: "es", speech: "es-ES" },
    { code: "de", label: "🇩🇪 Deutsch (الألمانية)", yt: "de", tl: "de", speech: "de-DE" },
    { code: "ru", label: "🇷🇺 Русский (الروسية)", yt: "ru", tl: "ru", speech: "ru-RU" },
  ];
  let currentSubLang = localStorage.getItem("tikk_sub_lang") || "";
  let liveRec = null;

  function findSubLang(code) {
    return SUBTITLE_LANGS.find((l) => l.code === code) || null;
  }

  function buildYouTubeEmbedUrl(baseUrl, subCode) {
    const clean = String(baseUrl || "").split("?")[0];
    const params = ["rel=0", "playsinline=1", "modestbranding=1", "enablejsapi=1", "autoplay=1", "mute=0", "controls=1"];
    const langObj = findSubLang(subCode);
    if (langObj) {
      params.push("cc_load_policy=1", `cc_lang_pref=${encodeURIComponent(langObj.yt)}`, `hl=${encodeURIComponent(langObj.yt)}`);
    }
    return `${clean}?${params.join("&")}`;
  }

  async function translateText(text, targetCode) {
    const langObj = findSubLang(targetCode);
    if (!text || !langObj) return text;
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(langObj.tl)}&dt=t&q=${encodeURIComponent(text)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("translate failed");
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        return data[0].map((seg) => seg[0]).join("");
      }
    } catch (_) {}
    return text;
  }

  function parseSrtVtt(raw) {
    const lines = String(raw || "").replace(/\r/g, "").split("\n");
    const cues = [];
    const timeToSec = (t) => {
      const m = t.trim().replace(",", ".").match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
      if (!m) return 0;
      return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
    };
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("-->")) {
        const parts = lines[i].split("-->");
        const start = timeToSec(parts[0]);
        const end = timeToSec(parts[1]);
        const textLines = [];
        let j = i + 1;
        while (j < lines.length && lines[j].trim() !== "") {
          textLines.push(lines[j].trim());
          j++;
        }
        if (textLines.length) cues.push({ start, end, text: textLines.join(" ") });
        i = j;
      }
    }
    return cues;
  }

  function stopLiveCaptions() {
    if (liveRec) {
      try { liveRec.stop(); } catch (_) {}
      liveRec = null;
    }
  }

  function setCardSubtitle(card, text) {
    const ov = card.querySelector(".subtitle-overlay");
    if (!ov) return;
    const span = ov.querySelector(".sub-text");
    if (text) {
      span.textContent = text;
      ov.classList.add("show");
    } else {
      span.textContent = "";
      ov.classList.remove("show");
    }
  }

  function openSubtitleSheet(card, post) {
    const active = card.dataset.subLang || currentSubLang || "";
    openSheet(
      "🌐 ترجمة الفيديو واللغات",
      `<div style="display:flex;flex-direction:column;gap:10px;">
        <div class="muted">اختر لغة الترجمة لتفعيل ترجمة YouTube التلقائية أو ترجمة الوصف والصوت على الفيديو مباشرة:</div>
        <div class="sub-lang-grid">
          <button class="sub-lang-btn ${!active ? "active" : ""}" data-pick-sub="">🚫 إيقاف الترجمة</button>
          ${SUBTITLE_LANGS.map((l) => `<button class="sub-lang-btn ${active === l.code ? "active" : ""}" data-pick-sub="${l.code}">${l.label}</button>`).join("")}
        </div>
        <div class="row-wrap">
          <button class="btn grow" id="btn-live-cc">🎙️ ترجمة صوتية فورية (ميكروفون)</button>
          <label class="btn-secondary" style="cursor:pointer;">
            📄 ملف SRT/VTT
            <input type="file" id="sub-file-input" accept=".srt,.vtt,.txt" style="display:none;" />
          </label>
        </div>
        <div class="muted" style="font-size:11.5px;line-height:1.45;">
          ملاحظة تقنية: فيديوهات YouTube تفعل الترجمة الرسمية (CC) تلقائياً حسب اللغة المختارة. أما الترجمة الصوتية الفورية التلقائية <b>لأي فيلم أجنبي</b> داخل السيرفر (بدون ميكروفون) فتحتاج مفتاح سحابي مدفوع مثل OpenAI Whisper + Translation API عند النشر.
        </div>
      </div>`
    );

    $("#sheet-body").querySelectorAll("[data-pick-sub]").forEach((btn) => {
      btn.onclick = async () => {
        const code = btn.dataset.pickSub;
        currentSubLang = code;
        card.dataset.subLang = code;
        if (code) localStorage.setItem("tikk_sub_lang", code);
        else localStorage.removeItem("tikk_sub_lang");

        const pill = card.querySelector("[data-sub-id]");
        const langObj = findSubLang(code);
        if (pill) {
          pill.classList.toggle("active", !!code);
          pill.textContent = code ? `🌐 ${langObj.label.split(" ").pop()}` : "🌐 ترجمة";
        }

        if (post.source_type === "youtube_embed") {
          const ifr = card.querySelector("iframe.post-media");
          if (ifr) ifr.src = buildYouTubeEmbedUrl(post.media_url, code);
        }

        if (!code) {
          setCardSubtitle(card, "");
          stopLiveCaptions();
          closeSheet();
          toast("تم إيقاف الترجمة");
          return;
        }

        const translated = await translateText(post.caption || "", code);
        const note = langObj.dialect ? ` (${langObj.dialect})` : "";
        setCardSubtitle(card, translated || `${langObj.label} مفعّلة`);
        closeSheet();
        toast(`تم تفعيل الترجمة: ${langObj.label}${note}`);
      };
    });

    const liveBtn = $("#btn-live-cc");
    if (liveBtn) {
      liveBtn.onclick = () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          toast("المتصفح الحالي لا يدعم الالتقاط الصوتي المباشر (جرّب Chrome).");
          return;
        }
        if (liveRec) {
          stopLiveCaptions();
          liveBtn.textContent = "🎙️ ترجمة صوتية فورية (ميكروفون)";
          toast("تم إيقاف الترجمة الصوتية الفورية");
          return;
        }
        const targetCode = card.dataset.subLang || currentSubLang || "ar";
        const targetObj = findSubLang(targetCode) || SUBTITLE_LANGS[0];
        liveRec = new SR();
        liveRec.continuous = true;
        liveRec.interimResults = true;
        liveRec.lang = post.language && post.language.startsWith("ar") ? "ar-SA" : (post.language === "tr" ? "tr-TR" : "en-US");
        liveRec.onresult = async (ev) => {
          const last = ev.results[ev.results.length - 1];
          const spoken = last && last[0] ? last[0].transcript.trim() : "";
          if (!spoken) return;
          if (last.isFinal) {
            const tr = await translateText(spoken, targetObj.code);
            setCardSubtitle(card, tr);
          } else {
            setCardSubtitle(card, spoken);
          }
        };
        liveRec.onerror = () => toast("تأكد من صلاحية الميكروفون في Chrome");
        try {
          liveRec.start();
          closeSheet();
          toast(`🎙️ بدأت الترجمة الصوتية الفورية ← ${targetObj.label}`);
        } catch (e) {
          toast("تعذر تشغيل الميكروفون");
        }
      };
    }

    const fileInput = $("#sub-file-input");
    if (fileInput) {
      fileInput.onchange = async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const vid = card.querySelector("video");
        if (!vid) {
          toast("ملفات SRT/VTT تعمل على الفيديوهات المرفوعة (YouTube يستخدم CC تلقائياً)");
          return;
        }
        const cues = parseSrtVtt(await f.text());
        if (!cues.length) return toast("لم يتم العثور على سطور ترجمة صالحة في الملف");
        const targetCode = card.dataset.subLang || currentSubLang || "";
        vid.ontimeupdate = async () => {
          const tNow = vid.currentTime;
          const cue = cues.find((c) => tNow >= c.start && tNow <= c.end);
          if (!cue) return setCardSubtitle(card, "");
          if (targetCode && !cue._trLang) {
            cue._trLang = targetCode;
            cue._trText = await translateText(cue.text, targetCode);
          }
          setCardSubtitle(card, cue._trText || cue.text);
        };
        closeSheet();
        toast(`تم تحميل ${cues.length} سطر ترجمة بنجاح!`);
      };
    }
  }

  // ---- HOME FEED (Vertical Snap + Auto-Play/Pause) ----
  let videoObserver = null;
  async function loadFeed() {
    const scroller = $("#feed-scroller");
    try {
      const data = await API.feed({ tab: state.feedTab, limit: 20 });
      if (!data.items.length) {
        scroller.innerHTML = `<div class="empty-state" style="padding-top:160px;">${t("noPosts")}</div>`;
        return;
      }
      const _niList = JSON.parse(localStorage.getItem("tikk_not_interested") || "[]");
      const _visibleItems = data.items.filter((it) => !_niList.includes(String(it.id)));
      data.items = _visibleItems.length ? _visibleItems : data.items;
      scroller.innerHTML = data.items
        .map((p) => {
          const initials = (p.author.display_name || p.author.username || "T")[0].toUpperCase();
          const mediaHtml =
            p.source_type === "youtube_embed"
              ? `<iframe class="post-media" style="width:100%;height:100%;border:0;background:#000;" src="${buildYouTubeEmbedUrl(p.media_url, currentSubLang)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>`
              : p.media_type === "image"
              ? `<img class="post-media" src="${TikkAPI.apiUrl(p.media_url || "")}" alt="" />`
              : `<video src="${TikkAPI.apiUrl(p.media_url || "")}" playsinline loop muted preload="metadata" data-post-id="${p.id}"></video>`;
          const subLabel = currentSubLang && findSubLang(currentSubLang) ? `🌐 ${findSubLang(currentSubLang).label.split(" ").pop()}` : "🌐 ترجمة";
          return `
          <article class="video-card fit-cover" data-post-id="${p.id}">
            ${mediaHtml}
            <div class="video-overlay-grad"></div>
            <div class="player-tools">
              <button class="tool-pill ${currentSubLang ? "active" : ""}" data-sub-id="${p.id}">${subLabel}</button>
              <button class="tool-pill" data-fs-id="${p.id}">⛶ ملء</button>
              <button class="tool-pill" data-rot-id="${p.id}">⟳ أفقي</button>
              <button class="tool-pill" data-flip-id="${p.id}">⇄ عكس</button>
              <button class="tool-pill" data-fit-id="${p.id}">⤢ ملائمة</button>
            </div>
            <div class="subtitle-overlay"><span class="sub-text"></span></div>
            <div class="video-meta">
              <div class="video-author">
                <bdi dir="ltr">@${p.author.username}</bdi>
                ${p.author.is_verified ? '<span class="badge-verified">✔</span>' : ""}
                <span class="badge-source">${p.country} · ${p.language.toUpperCase()}</span>
              </div>
              <div class="video-caption">${p.caption}</div>
              <div class="video-music">🎵 ${p.music_title} · ${formatCount(p.views_count)} 👁</div>
            </div>
            <div class="action-rail">
              <div class="rail-avatar-wrap">
                ${p.author.avatar_url ? `<img class="rail-avatar" src="${p.author.avatar_url.startsWith('data:') || p.author.avatar_url.startsWith('http') ? p.author.avatar_url : (window.TikkAPI && TikkAPI.apiUrl ? TikkAPI.apiUrl(p.author.avatar_url) : p.author.avatar_url)}" style="object-fit:cover;" alt="" data-open-user="${p.author.username}" onerror="this.outerHTML='<div class=\'rail-avatar\'>${initials}</div>'" />` : `<div class="rail-avatar" data-open-user="${p.author.username}">${initials}</div>`}
                ${
                  state.user && state.user.id !== p.user_id && !p.author.is_following
                    ? `<button class="rail-follow-plus" data-follow-id="${p.user_id}">＋</button>`
                    : ""
                }
              </div>
              <button class="rail-btn ${p.liked ? "liked" : ""}" data-like-id="${p.id}">
                <span class="ico"><svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span><span class="cnt">${formatCount(p.likes_count)}</span>
              </button>
              <button class="rail-btn" data-comment-id="${p.id}">
                <span class="ico"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg></span><span class="cnt">${formatCount(p.comments_count)}</span>
              </button>
              <button class="rail-btn ${p.bookmarked ? "bookmarked" : ""}" data-bookmark-id="${p.id}">
                <span class="ico"><svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.2"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg></span><span class="cnt">حفظ</span>
              </button>
              <button class="rail-btn" data-share-id="${p.id}">
                <span class="ico"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 5v4C7 10 4 15 3 20c2.5-3.5 6-5.1 11-5.1V19l7-7-7-7z"/></svg></span><span class="cnt">مشاركة</span>
              </button>
              <button class="rail-btn" data-report-id="${p.id}" data-report-user="${p.user_id}">
                <span class="ico"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></span>
              </button>
            </div>
          </article>`;
        })
        .join("");

      API.ads().then(adsRes => { if (adsRes.items && adsRes.items.length) { const a = adsRes.items[0]; const adEl = document.createElement("article"); adEl.className = "video-card"; adEl.style.background = "radial-gradient(circle at 30% 30%, rgba(0,240,255,0.28), rgba(255,46,99,0.22), #07090f)"; adEl.innerHTML = `<div class="card" style="width:86%;text-align:center;gap:12px;"><span class="ad-badge">إعلان مموّل • ${a.sponsor_name}</span><h2 style="margin:0;">${a.title}</h2><p class="muted">${a.description||""}</p><a class="btn" style="text-decoration:none;" href="${a.target_url}" target="_blank" id="ad-cta-${a.id}">${a.cta_text}</a></div>`; scroller.appendChild(adEl); const cta = adEl.querySelector(`#ad-cta-${a.id}`); if (cta) cta.onclick = () => API.clickAd(a.id).catch(()=>{}); } }).catch(()=>{});
      if (videoObserver) videoObserver.disconnect();
      videoObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const card = entry.target;
            const vid = card.querySelector("video");
            const ifr = card.querySelector("iframe.post-media");
            if (entry.isIntersecting && entry.intersectionRatio > 0.6) {
              // Pause every other video & YouTube iframe immediately
              pauseAllFeedMedia(card);
              if (vid) {
                vid.muted = false;
                vid.play().catch(() => {
                  vid.muted = true;
                  vid.play().catch(() => {});
                });
              }
              if (ifr) {
                playYouTubeIframe(ifr);
                setTimeout(() => playYouTubeIframe(ifr), 350);
              }
              if (card.dataset.postId) API.viewPost(card.dataset.postId).catch(() => {});
            } else {
              if (vid) vid.pause();
              if (ifr) pauseYouTubeIframe(ifr);
            }
          });
        },
        { root: scroller, threshold: [0.6] }
      );
      let scrollTimer = null;
      scroller.addEventListener("scroll", () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const midY = scroller.getBoundingClientRect().top + scroller.clientHeight / 2;
          let activeCard = null;
          scroller.querySelectorAll(".video-card").forEach((c) => {
            const r = c.getBoundingClientRect();
            if (r.top <= midY && r.bottom >= midY) activeCard = c;
          });
          if (activeCard) pauseAllFeedMedia(activeCard);
        }, 120);
      }, { passive: true });
      scroller.querySelectorAll(".video-card").forEach((c) => {
        const vEl = c.querySelector("video");
        if (vEl) {
          vEl.addEventListener("error", () => {
            c.dataset.broken = "1";
            if (!c.querySelector(".vid-broken-banner")) {
              const b = document.createElement("div");
              b.className = "vid-broken-banner";
              b.style.cssText = "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:#0a0a0a;color:#fff;z-index:2;text-align:center;padding:24px;";
              b.innerHTML = '<div style="font-size:32px;">⚠️</div><div style="font-size:14px;opacity:0.85;">تعذّر تشغيل هذا الفيديو — اسحب للتالي</div>';
              c.appendChild(b);
            }
          });
        }
        videoObserver.observe(c);
        // Tap video to toggle mute/play
        c.addEventListener("click", (e) => {
          if (e.target.closest(".action-rail") || e.target.closest(".video-meta") || e.target.closest(".player-tools")) return;
          const v = c.querySelector("video");
          if (v) {
            v.muted = !v.muted;
            toast(v.muted ? "🔇" : "🔊");
          }
        });
      });

      // Bind v5 player controls (Subtitles, Fullscreen, Rotate, Flip, Fit)
      const postMap = Object.fromEntries(data.items.map((item) => [String(item.id), item]));
      scroller.querySelectorAll("[data-sub-id]").forEach((btn) =>
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const card = btn.closest(".video-card");
          const post = postMap[btn.dataset.subId];
          if (card && post) openSubtitleSheet(card, post);
        })
      );
      scroller.querySelectorAll("[data-fs-id]").forEach((btn) =>
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const card = btn.closest(".video-card");
          if (!card) return;
          const isFs = card.classList.toggle("fs-expanded");
          btn.classList.toggle("active", isFs);
          btn.textContent = isFs ? "✕ تصغير" : "⛶ ملء";
          try {
            if (isFs && !document.fullscreenElement && card.requestFullscreen) {
              await card.requestFullscreen();
            } else if (!isFs && document.fullscreenElement && document.exitFullscreen) {
              await document.exitFullscreen();
            }
          } catch (_) {}
        })
      );
      scroller.querySelectorAll("[data-rot-id]").forEach((btn) =>
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const card = btn.closest(".video-card");
          if (!card) return;
          const isLand = card.classList.toggle("rot-landscape");
          btn.classList.toggle("active", isLand);
          btn.textContent = isLand ? "▯ عمودي" : "⟳ أفقي";
          toast(isLand ? "تم التحويل للشاشة الطويلة / الأفقية" : "تم الرجوع للشاشة العمودية");
        })
      );
      scroller.querySelectorAll("[data-flip-id]").forEach((btn) =>
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const card = btn.closest(".video-card");
          if (!card) return;
          const isFlip = card.classList.toggle("flipped");
          btn.classList.toggle("active", isFlip);
          toast(isFlip ? "تم عكس الشاشة" : "إلغاء عكس الشاشة");
        })
      );
      scroller.querySelectorAll("[data-fit-id]").forEach((btn) =>
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const card = btn.closest(".video-card");
          if (!card) return;
          const isContain = card.classList.contains("fit-contain");
          card.classList.toggle("fit-contain", !isContain);
          card.classList.toggle("fit-cover", isContain);
          btn.classList.toggle("active", !isContain);
          btn.textContent = !isContain ? "↕ ملء" : "⤢ ملائمة";
          toast(!isContain ? "عرض كامل الفيديو بدون قص" : "ملء الشاشة عمودياً");
        })
      );

      // Bind rail actions
      scroller.querySelectorAll("[data-like-id]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          if (!state.user) return toast(t("loginRequired"));
          const res = await API.likePost(btn.dataset.likeId);
          btn.classList.toggle("liked", res.liked);
          btn.querySelector(".cnt").textContent = formatCount(res.likes_count);
        })
      );
      scroller.querySelectorAll("[data-bookmark-id]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          if (!state.user) return toast(t("loginRequired"));
          const res = await API.bookmarkPost(btn.dataset.bookmarkId);
          btn.classList.toggle("bookmarked", res.bookmarked);
          toast(res.bookmarked ? "Saved" : "Removed");
        })
      );
      scroller.querySelectorAll("[data-follow-id]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          if (!state.user) return toast(t("loginRequired"));
          await API.follow(btn.dataset.followId);
          btn.remove();
          toast("Followed!");
        })
      );
      scroller.querySelectorAll("[data-comment-id]").forEach((btn) =>
        btn.addEventListener("click", () => openCommentsSheet(btn.dataset.commentId))
      );
      scroller.querySelectorAll("[data-share-id]").forEach((btn) =>
        btn.addEventListener("click", () => {
          const post = postMap[btn.dataset.shareId];
          const card = btn.closest(".video-card");
          if (post && card) openShareSheet(post, card);
        })
      );
      scroller.querySelectorAll("[data-report-id]").forEach((btn) =>
        btn.addEventListener("click", () => {
          if (!state.user) return toast(t("loginRequired"));
          openSheet(
            t("reportBtn"),
            `<div class="card">
              <button class="btn-danger" id="btn-do-report">${t("reportBtn")}</button>
              <select id="sel-report-cat" style="width:100%;padding:10px;border-radius:10px;background:#192033;color:#fff;border:1px solid rgba(255,255,255,0.18);">
                <option value="child_safety">🚨 خطر على الأطفال (أولوية قصوى)</option>
                <option value="nudity_sexual">🔞 عري أو محتوى جنسي صريح</option>
                <option value="violence">⚠️ عنف أو تهديد أو إيذاء نفس</option>
                <option value="harassment">تنمر أو تحرش أو كراهية</option>
                <option value="spam_scam">احتيال أو سبام</option>
                <option value="other">مخالفة أخرى</option>
              </select>
              <button class="btn-secondary" id="btn-do-block">${t("blockBtn")}</button>
              <button class="btn" id="btn-do-dm">💬 رسالة خاصة</button>
              <button class="btn-secondary" id="btn-do-appeal">⚖️ تقديم استئناف (Appeal)</button>
            </div>`
          );
          $("#btn-do-report").onclick = async () => {
            const cat = $("#sel-report-cat")?.value || "other";
            const res = await API.report({ target_type: "post", target_id: btn.dataset.reportId, category: cat, reason: cat });
            closeSheet();
            toast(res.priority === "critical" ? "تم إرسال بلاغ حماية الأطفال بأولوية قصوى" : "تم استلام البلاغ بنجاح");
          };
          $("#btn-do-appeal").onclick = async () => {
            const msg = prompt("اكتب سبب الاستئناف أو الاعتراض على قرار الرقابة:");
            if (!msg || !msg.trim()) return;
            await API.submitAppeal({ target_type: "post", target_id: btn.dataset.reportId, message: msg.trim() });
            closeSheet();
            toast("تم إرسال طلب الاستئناف للمراجعة");
          };
          $("#btn-do-block").onclick = async () => {
            await API.block(btn.dataset.reportUser);
            closeSheet();
            loadFeed();
            toast("User blocked");
          };
          $("#btn-do-dm").onclick = () => {
            closeSheet();
            state.activeDmPeer = { id: btn.dataset.reportUser, name: "User" };
            switchView("inbox");
            openDmTab(btn.dataset.reportUser, "User");
          };
        })
      );
    } catch (err) {
      scroller.innerHTML = `<div class="empty-state">${err.message}</div>`;
    }
  }

  async function openCommentUserProfile(username) {
    if (!username) return;
    const safe = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
    openSheet("الملف الشخصي", '<div style="padding:24px;text-align:center;">جارٍ تحميل الملف الشخصي...</div>');
    try {
      const data = await API.getUser(username);
      const user = data.user || {};
      const posts = Array.isArray(data.posts) ? data.posts : [];
      const rawAvatar = user.avatar_url || "";
      const avatar = rawAvatar ? (rawAvatar.startsWith("data:") || rawAvatar.startsWith("http") ? rawAvatar : TikkAPI.apiUrl(rawAvatar)) : "";
      const name = safe(user.display_name || user.username || "مستخدم");
      const handle = safe(user.username || username);
      const avatarHtml = avatar
        ? '<img src="' + safe(avatar) + '" alt="" style="width:88px;height:88px;border-radius:50%;object-fit:cover;" onerror="this.style.display=\'none\'">'
        : '<div style="width:88px;height:88px;border-radius:50%;background:#777;color:white;display:grid;place-items:center;font-size:32px;margin:auto;">' + safe(name.slice(0,1)) + '</div>';
      const postHtml = posts.length ? posts.map((post) => {
        const thumb = post.thumbnail_url || post.cover_url || post.video_url || "";
        const url = thumb ? (thumb.startsWith("http") || thumb.startsWith("data:") ? thumb : TikkAPI.apiUrl(thumb)) : "";
        return '<div style="aspect-ratio:9/14;background:#eee;border-radius:8px;overflow:hidden;">' +
          (url ? '<img src="' + safe(url) + '" alt="" style="width:100%;height:100%;object-fit:cover;">' : '<div style="height:100%;display:grid;place-items:center;color:#777;">فيديو</div>') +
          '</div>';
      }).join("") : '<div style="grid-column:1/-1;text-align:center;padding:28px;color:#777;">لا توجد فيديوهات منشورة</div>';
      $("#sheet-body").innerHTML =
        '<div class="tk-other-profile" style="padding:16px;color:#222;background:#fff;min-height:280px;">' +
        '<div style="display:flex;align-items:center;gap:14px;margin-bottom:16px;">' + avatarHtml +
        '<div style="min-width:0;"><h2 style="margin:0 0 5px;font-size:20px;">' + name + (user.is_verified ? ' ✓' : '') + '</h2>' +
        '<div dir="ltr" style="text-align:right;color:#777;">@' + handle + '</div></div></div>' +
        (user.bio ? '<p style="white-space:pre-wrap;margin:10px 0 16px;">' + safe(user.bio) + '</p>' : '') +
        '<div style="display:flex;gap:22px;margin:12px 0 20px;"><span><b>' + Number(user.posts_count || posts.length) + '</b> فيديو</span>' +
        '<span><b>' + Number(user.followers_count || 0) + '</b> متابع</span><span><b>' + Number(user.following_count || 0) + '</b> يتابع</span></div>' +
        '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;">' + postHtml + '</div></div>';
    } catch (err) {
      $("#sheet-body").innerHTML = '<div style="padding:24px;text-align:center;color:#b42318;">تعذر فتح الملف الشخصي: ' + safe(err.message || "حاول مرة أخرى") + '</div>';
    }
  }

  async function openCommentsSheet(postId) {
    openSheet(t("commentsTitle"),
      '<div class="tk-comments" aria-label="التعليقات">' +
        '<div class="tk-comments-summary"><span id="cmt-count">التعليقات</span><span class="tk-comments-sort">الأحدث</span></div>' +
        '<div id="cmt-list" class="tk-comment-list" aria-live="polite"><div class="tk-comments-loading">جارٍ تحميل التعليقات...</div></div>' +
        '<div id="cmt-replying" class="tk-comment-replying" hidden></div>' +
        '<div class="tk-comment-compose"><input id="cmt-input" maxlength="500" autocomplete="off" placeholder="' + t("commentPlaceholder") + '" />' +
        '<button class="tk-comment-send" id="cmt-send" type="button">' + t("sendComment") + '</button></div>' +
      '</div>'
    );
    $("#sheet-backdrop").classList.add("tk-comments-mode");

    const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
    const avatarMarkup = (person) => {
      const name = person.display_name || person.username || "مستخدم";
      const initials = escapeHtml(name.trim().slice(0, 1).toUpperCase() || "م");
      const rawUrl = person.avatar_url || "";
      const avatarUrl = rawUrl ? (rawUrl.startsWith("data:") || rawUrl.startsWith("http") ? rawUrl : TikkAPI.apiUrl(rawUrl)) : "";
      return avatarUrl
        ? '<span class="tk-comment-avatar-wrap"><img class="tk-comment-avatar" src="' + escapeHtml(avatarUrl) + '" alt="" loading="lazy" onerror="this.remove()"><span class="tk-comment-avatar tk-comment-avatar-fallback">' + initials + '</span></span>'
        : '<span class="tk-comment-avatar tk-comment-avatar-fallback">' + initials + '</span>';
    };

    let comments = [];
    let commentsCount = 0;
    let sending = false;
    let replyingTo = null;
    let longPressTimer = null;
    let longPressHandled = false;
    const list = $("#cmt-list");
    const countLabel = $("#cmt-count");
    const input = $("#cmt-input");
    const sendButton = $("#cmt-send");
    const expandedReplies = new Set();

    const updateFeedCount = (count) => {
      $$("[data-comment-id]").forEach((button) => {
        if (String(button.dataset.commentId) === String(postId)) {
          const counter = button.querySelector(".cnt");
          if (counter) counter.textContent = formatCount(count);
        }
      });
    };

    const renderOne = (comment, isReply) => {
      const displayName = escapeHtml(comment.display_name || comment.username || "مستخدم");
      const username = escapeHtml(comment.username || "user");
      const content = escapeHtml(comment.content || "");
      const targetName = comment.reply_to_display_name || comment.reply_to_username || "";
      const replyPrefix = isReply && targetName ? '<span class="tk-comment-reply-prefix">رد على ' + escapeHtml(targetName) + '</span>' : "";
      const likeLabel = Number(comment.likes_count || 0) ? formatCount(comment.likes_count) : "";
      const profileButton = ' type="button" data-cmt-user="' + username + '" style="border:0;background:transparent;padding:0;cursor:pointer;color:inherit;text-align:inherit;"';
      return '<article class="tk-comment-item ' + (isReply ? "tk-comment-reply-item" : "") + '" data-comment-card="' + escapeHtml(comment.id) + '">' +
        '<button' + profileButton + ' class="tk-comment-avatar-button" aria-label="فتح الملف الشخصي">' + avatarMarkup(comment) + '</button>' +
        '<div class="tk-comment-main"><div class="tk-comment-userline"><button' + profileButton + '><strong>' + displayName + '</strong></button>' +
        '<span class="tk-comment-handle">@' + username + '</span>' +
        (comment.is_verified ? '<span class="tk-comment-verified" aria-label="موثق">✓</span>' : '') +
        '</div>' + replyPrefix + '<p class="tk-comment-text">' + content + '</p>' +
        '<div class="tk-comment-meta"><button type="button" data-cmt-reply="' + escapeHtml(comment.id) + '">رد</button>' +
        (!isReply && Number(comment.replies_count || 0) > 0 ? '<button type="button" class="tk-comment-view-replies" data-cmt-toggle-replies="' + escapeHtml(comment.id) + '" aria-expanded="' + (expandedReplies.has(String(comment.id)) ? "true" : "false") + '">' +
          (expandedReplies.has(String(comment.id)) ? "إخفاء الردود" : "عرض المزيد من الردود (" + formatCount(comment.replies_count) + ")") + '</button>' : '') +
        '</div></div>' +
        '<div class="tk-comment-side"><button type="button" class="tk-comment-like ' + (comment.liked ? "is-liked" : "") + '" data-cmt-like="' + escapeHtml(comment.id) + '" aria-pressed="' + (comment.liked ? "true" : "false") + '" aria-label="إعجاب بالتعليق">' +
        '<span>♥</span><small>' + likeLabel + '</small></button>' +
        '<button type="button" class="tk-comment-more" data-cmt-menu="' + escapeHtml(comment.id) + '" aria-label="خيارات التعليق">•••</button></div>' +
      '</article>';
    };

    const renderComments = () => {
      countLabel.textContent = "التعليقات · " + formatCount(commentsCount);
      const roots = comments.filter((c) => !c.parent_id);
      const children = comments.filter((c) => !!c.parent_id);
      if (!roots.length) {
        list.innerHTML = '<div class="tk-comments-empty">لا توجد تعليقات بعد. كن أول من يعلّق.</div>';
      } else {
        list.innerHTML = roots.map((root) => {
          const replies = children.filter((reply) => String(reply.parent_id) === String(root.id));
          const visibleReplies = expandedReplies.has(String(root.id));
          return renderOne(root, false) +
            (visibleReplies && replies.length ? '<div class="tk-comment-replies">' + replies.map((reply) => renderOne(reply, true)).join("") + '</div>' : "");
        }).join("");
      }
      updateFeedCount(commentsCount);
    };

    const reloadComments = async () => {
      const data = await API.getComments(postId);
      comments = Array.isArray(data.items) ? data.items : [];
      commentsCount = Number(data.comments_count ?? comments.length);
      renderComments();
    };

    const clearReplyTarget = () => {
      replyingTo = null;
      const chip = $("#cmt-replying");
      chip.hidden = true;
      chip.innerHTML = "";
      input.placeholder = t("commentPlaceholder");
    };

    const beginReply = (comment) => {
      replyingTo = comment;
      const chip = $("#cmt-replying");
      const name = comment.display_name || comment.username || "مستخدم";
      chip.hidden = false;
      chip.innerHTML = '<span>الرد على <strong>' + escapeHtml(name) + '</strong></span><button type="button" id="cmt-cancel-reply" aria-label="إلغاء الرد">×</button>';
      input.placeholder = "الرد على @" + (comment.username || "user");
      input.focus();
    };

    const showActionMenu = (comment) => {
      const old = $(".tk-comment-action-backdrop");
      if (old) old.remove();
      const layer = document.createElement("div");
      layer.className = "tk-comment-action-backdrop";
      layer.innerHTML = '<div class="tk-comment-action-sheet" role="dialog" aria-label="خيارات التعليق">' +
        '<div class="tk-comment-action-title">خيارات التعليق</div>' +
        '<button type="button" data-comment-action="copy">نسخ التعليق</button>' +
        '<button type="button" data-comment-action="repost">إعادة نشر التعليق</button>' +
        '<button type="button" data-comment-action="save">' + (comment.saved ? "إزالة من المحفوظات" : "حفظ التعليق") + '</button>' +
        (state.user && String(comment.user_id) === String(state.user.id) ? '<button type="button" class="tk-comment-delete-action" data-comment-action="delete">حذف تعليقي</button>' : '') +
        '<button type="button" class="tk-comment-report-action" data-comment-action="report">إبلاغ عن التعليق</button>' +
        '<button type="button" data-comment-action="close">إلغاء</button></div>';
      layer.addEventListener("click", (event) => { if (event.target === layer) layer.remove(); });
      layer.querySelectorAll("[data-comment-action]").forEach((button) => {
        button.onclick = async () => {
          const action = button.dataset.commentAction;
          if (action === "close") { layer.remove(); return; }
          if (!state.user) { layer.remove(); toast(t("loginRequired")); return; }
          try {
            if (action === "copy") {
              const text = comment.content || "";
              if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
              else {
                const temp = document.createElement("textarea"); temp.value = text; document.body.appendChild(temp);
                temp.select(); document.execCommand("copy"); temp.remove();
              }
              toast("تم نسخ التعليق");
              layer.remove();
            } else if (action === "save") {
              const result = await API.saveComment(comment.id);
              comment.saved = !!result.saved;
              toast(comment.saved ? "تم حفظ التعليق" : "تمت إزالة التعليق من المحفوظات");
              layer.remove();
            } else if (action === "repost") {
              const result = await API.repostComment(comment.id);
              comment.reposted = !!result.reposted;
              toast(comment.reposted ? "تمت إعادة نشر التعليق" : "تم إلغاء إعادة النشر");
              layer.remove();
            } else if (action === "delete") {
              if (!state.user || String(comment.user_id) !== String(state.user.id)) {
                toast("يمكنك حذف تعليقاتك فقط");
                layer.remove();
                return;
              }
              if (!window.confirm("هل تريد حذف هذا التعليق نهائياً؟")) return;
              button.disabled = true;
              await API.deleteComment(comment.id);
              layer.remove();
              await reloadComments();
              toast("تم حذف تعليقك");
            } else if (action === "report") {
              layer.querySelector(".tk-comment-action-sheet").innerHTML =
                '<div class="tk-comment-action-title">ما سبب الإبلاغ؟</div>' +
                '<button data-report-category="spam_scam">احتيال أو رسائل مزعجة</button>' +
                '<button data-report-category="harassment">تنمر أو تحرش أو كراهية</button>' +
                '<button data-report-category="nudity_sexual">عري أو محتوى جنسي</button>' +
                '<button data-report-category="violence">عنف أو تهديد</button>' +
                '<button data-report-category="child_safety">خطر على الأطفال</button>' +
                '<button data-report-category="impersonation">انتحال شخصية</button>' +
                '<button data-report-category="other">سبب آخر</button>' +
                '<button data-comment-action="close">إلغاء</button>';
              layer.querySelectorAll("[data-report-category]").forEach((reasonButton) => {
                reasonButton.onclick = async () => {
                  reasonButton.disabled = true;
                  try {
                    await API.report({ target_type: "comment", target_id: comment.id, category: reasonButton.dataset.reportCategory, reason: reasonButton.textContent });
                    toast("تم إرسال البلاغ بنجاح");
                    layer.remove();
                  } catch (err) { toast(err.message || "تعذر إرسال البلاغ"); reasonButton.disabled = false; }
                };
              });
              const close = layer.querySelector('[data-comment-action="close"]');
              if (close) close.onclick = () => layer.remove();
            }
          } catch (err) { toast(err.message || "تعذر تنفيذ العملية"); }
        };
      });
      $(".tk-comments").appendChild(layer);
    };

    try {
      await reloadComments();
    } catch (err) {
      list.innerHTML = '<div class="tk-comments-error">تعذر تحميل التعليقات. ' + escapeHtml(err.message || "") + '</div>';
      countLabel.textContent = "التعليقات";
    }

    const submitComment = async () => {
      if (sending) return;
      if (!state.user) return toast(t("loginRequired"));
      const text = input.value.trim();
      if (!text) return;
      sending = true;
      sendButton.disabled = true;
      sendButton.textContent = "جارٍ الإرسال...";
      try {
        const parentId = replyingTo ? (replyingTo.parent_id || replyingTo.id) : "";
        const replyToId = replyingTo ? replyingTo.id : "";
        const result = await API.addComment(postId, text, parentId, replyToId);
        if (replyingTo) expandedReplies.add(String(parentId));
        comments.unshift(result.comment || {});
        commentsCount = Number(result.comments_count ?? commentsCount + 1);
        input.value = "";
        clearReplyTarget();
        await reloadComments();
        list.scrollTop = 0;
      } catch (err) {
        toast(err.message || "تعذر إرسال التعليق");
      } finally {
        sending = false;
        sendButton.disabled = false;
        sendButton.textContent = t("sendComment");
      }
    };

    list.addEventListener("click", async (event) => {
      const likeButton = event.target.closest("[data-cmt-like]");
      const replyButton = event.target.closest("[data-cmt-reply]");
      const toggleButton = event.target.closest("[data-cmt-toggle-replies]");
      const menuButton = event.target.closest("[data-cmt-menu]");
      const profileButton = event.target.closest("[data-cmt-user]");
      if (profileButton) {
        event.preventDefault();
        event.stopPropagation();
        openCommentUserProfile(profileButton.dataset.cmtUser);
      } else if (likeButton) {
        if (!state.user) return toast(t("loginRequired"));
        const comment = comments.find((c) => String(c.id) === String(likeButton.dataset.cmtLike));
        if (!comment) return;
        const previousLiked = !!comment.liked;
        const previousCount = Number(comment.likes_count || 0);
        comment.liked = !previousLiked;
        comment.likes_count = Math.max(0, previousCount + (comment.liked ? 1 : -1));
        renderComments();
        try {
          const result = await API.likeComment(comment.id);
          comment.liked = !!result.liked;
          comment.likes_count = Number(result.likes_count || 0);
          renderComments();
        } catch (err) {
          comment.liked = previousLiked;
          comment.likes_count = previousCount;
          renderComments();
          toast(err.message || "تعذر الإعجاب بالتعليق");
        }
      } else if (replyButton) {
        const comment = comments.find((c) => String(c.id) === String(replyButton.dataset.cmtReply));
        if (comment) beginReply(comment);
      } else if (toggleButton) {
        const id = String(toggleButton.dataset.cmtToggleReplies);
        if (expandedReplies.has(id)) expandedReplies.delete(id); else expandedReplies.add(id);
        renderComments();
      } else if (menuButton) {
        const comment = comments.find((c) => String(c.id) === String(menuButton.dataset.cmtMenu));
        if (comment) showActionMenu(comment);
      }
    });

    list.addEventListener("contextmenu", (event) => {
      const card = event.target.closest("[data-comment-card]");
      if (!card) return;
      event.preventDefault();
      const comment = comments.find((c) => String(c.id) === String(card.dataset.commentCard));
      if (comment) showActionMenu(comment);
    });
    let longPressStart = null;
    list.addEventListener("touchstart", (event) => {
      const card = event.target.closest("[data-comment-card]");
      if (!card || !event.touches || event.touches.length !== 1) return;
      longPressHandled = false;
      clearTimeout(longPressTimer);
      longPressStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      longPressTimer = setTimeout(() => {
        longPressHandled = true;
        const comment = comments.find((c) => String(c.id) === String(card.dataset.commentCard));
        if (comment) showActionMenu(comment);
      }, 560);
    }, { passive: true });
    list.addEventListener("touchmove", (event) => {
      if (!longPressStart || !event.touches || !event.touches.length) return;
      const dx = event.touches[0].clientX - longPressStart.x;
      const dy = event.touches[0].clientY - longPressStart.y;
      if (Math.hypot(dx, dy) > 10) {
        clearTimeout(longPressTimer);
        longPressStart = null;
      }
    }, { passive: true });
    ["touchend", "touchcancel"].forEach((name) => list.addEventListener(name, () => {
      clearTimeout(longPressTimer);
      longPressStart = null;
    }, { passive: true }));

    $("#cmt-replying").onclick = (event) => {
      if (event.target.closest("#cmt-cancel-reply")) clearReplyTarget();
    };
    sendButton.onclick = submitComment;
    input.onkeydown = (event) => {
      if (event.key === "Enter") { event.preventDefault(); submitComment(); }
    };
  }

  // ---- EXPLORE ----
  async function loadExplore() {
    const scroller = $("#friends-feed-scroller");
    if (!scroller) return;
    const fSearch = $("#btn-friends-search");
    if (fSearch) {
      fSearch.onclick = () => {
        const homeSearch = $("#btn-top-search");
        if (homeSearch) homeSearch.click();
      };
    }
    scroller.innerHTML = '<div class="tk-friends-empty"><div style="opacity:0.7;">جارٍ تحميل فيديوهات الأصدقاء...</div></div>';
    try {
      const data = await API.feed({ tab: "following", limit: 30 });
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) {
        scroller.innerHTML = `
          <div class="tk-friends-empty">
            <svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14c2.5 0 5 1.8 5 5"/></svg>
            <div style="font-size:15px;font-weight:700;">لا توجد فيديوهات من الأصدقاء بعد</div>
            <div style="font-size:13px;opacity:0.65;">تابع أصدقاءك من الصفحة الرئيسية لتظهر فيديوهاتهم هنا</div>
            <button id="btn-friends-go-home">استعرض فيديوهات لك</button>
          </div>`;
        const gh = $("#btn-friends-go-home");
        if (gh) gh.onclick = () => switchView("home");
        return;
      }
      scroller.innerHTML = items.map((p, i) => {
        const mUrl = p.media_url ? (p.media_url.startsWith("http") ? p.media_url : TikkAPI.apiUrl(p.media_url)) : "";
        const mediaHtml = p.source_type === "youtube_embed"
          ? `<iframe src="${buildYouTubeEmbedUrl(p.media_url, currentSubLang)}" allow="autoplay; encrypted-media" allowfullscreen></iframe>`
          : (p.media_type === "image"
              ? `<img src="${mUrl}" alt="" />`
              : `<video src="${mUrl}" playsinline loop muted preload="metadata" disablePictureInPicture poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></video>`);
        return `
          <div class="tk-friends-card" data-f-idx="${i}">
            ${mediaHtml}
            <div class="tk-fs-rail">
              <button class="tk-fs-action ${p.liked ? "active" : ""}" data-flike="${i}">
                <svg viewBox="0 0 24 24" width="29" height="29" fill="none" stroke="#fff" stroke-width="1.9"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                <span>${formatCount(p.likes_count || 0)}</span>
              </button>
              <button class="tk-fs-action ${p.bookmarked ? "saved" : ""}" data-fsave="${i}">
                <svg viewBox="0 0 24 24" width="27" height="27" fill="none" stroke="#fff" stroke-width="1.9"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                <span>حفظ</span>
              </button>
              <button class="tk-fs-action ${p.reposted ? "reposted" : ""}" data-frepost="${i}">
                <svg viewBox="0 0 24 24" width="27" height="27" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                <span>نشر</span>
              </button>
            </div>
            <div class="tk-fs-bottom">
              <div class="tk-fs-author"><bdi dir="ltr">@${p.author?.username || "friend"}</bdi></div>
              
            </div>
          </div>`;
      }).join("");

      const fObs = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          const v = en.target.querySelector("video");
          if (!v) return;
          if (en.isIntersecting) { v.play().catch(() => {}); } else { v.pause(); }
        });
      }, { root: scroller, threshold: 0.6 });
      scroller.querySelectorAll(".tk-friends-card").forEach((c) => {
        fObs.observe(c);
        c.onclick = (ev) => {
          if (ev.target.closest("button")) return;
          const v = c.querySelector("video");
          if (!v) return;
          v.muted = !v.muted;
          if (v.paused) v.play().catch(() => {});
        };
      });
      scroller.querySelectorAll("[data-flike]").forEach((btn) => {
        btn.onclick = async () => {
          const p = items[Number(btn.dataset.flike)];
          try {
            const r = await API.likePost(p.id);
            p.liked = !!r.liked; p.likes_count = r.likes_count;
            btn.classList.toggle("active", p.liked);
            btn.querySelector("span").textContent = formatCount(p.likes_count || 0);
          } catch (_) { toast("سجّل دخولك أولاً"); }
        };
      });
      scroller.querySelectorAll("[data-fsave]").forEach((btn) => {
        btn.onclick = async () => {
          const p = items[Number(btn.dataset.fsave)];
          try {
            const r = await API.bookmarkPost(p.id);
            p.bookmarked = !!r.bookmarked;
            btn.classList.toggle("saved", p.bookmarked);
            toast(p.bookmarked ? "تم الحفظ ✓" : "تم إلغاء الحفظ");
          } catch (_) { toast("سجّل دخولك أولاً"); }
        };
      });
      scroller.querySelectorAll("[data-frepost]").forEach((btn) => {
        btn.onclick = async () => {
          const p = items[Number(btn.dataset.frepost)];
          try {
            const r = await API.repostPost(p.id);
            p.reposted = !!r.reposted;
            btn.classList.toggle("reposted", p.reposted);
            toast(p.reposted ? "تمت إعادة النشر ✓" : "تم إلغاء إعادة النشر");
          } catch (_) { toast("سجّل دخولك أولاً"); }
        };
      });
    } catch (_) {
      scroller.innerHTML = '<div class="tk-friends-empty"><div>تعذّر تحميل فيديوهات الأصدقاء</div></div>';
    }
  }

  function fileToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function setupCreate() {
    if (document.querySelector(".tk-cam-stage")) return;
    const preview = $("#create-video-preview");
    $("#btn-cam-open").onclick = async () => {
      try {
        await window.TikkCamera.open(preview);
      } catch (err) {
        toast("Camera error: " + err.message);
      }
    };
    $("#btn-cam-flip").onclick = async () => {
      try {
        await window.TikkCamera.flip(preview);
      } catch (err) {
        toast("Flip error: " + err.message);
      }
    };
    $("#btn-cam-rec").onclick = () => {
      if (!state.isRecording) {
        try {
          window.TikkCamera.startRecording((blob) => {
            state.pendingMediaBlob = blob;
            state.pendingMediaType = "video";
            state.pendingMediaName = "recorded.webm";
            preview.srcObject = null;
            preview.src = URL.createObjectURL(blob);
            toast("Video ready to publish!");
          });
          state.isRecording = true;
          $("#btn-cam-rec").textContent = t("stopRec");
        } catch (err) {
          toast(err.message);
        }
      } else {
        window.TikkCamera.stopRecording();
        window.TikkCamera.stop();
        state.isRecording = false;
        $("#btn-cam-rec").textContent = t("startRec");
      }
    };
    $("#create-file").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      state.pendingMediaBlob = file;
      state.pendingMediaType = file.type.startsWith("image/") ? "image" : "video";
      state.pendingMediaName = file.name;
      preview.srcObject = null;
      preview.src = URL.createObjectURL(file);
    };
    $$("#view-create [data-filter]").forEach((chip) =>
      chip.addEventListener("click", () => {
        $$("#view-create [data-filter]").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        preview.style.filter = chip.dataset.filter;
      })
    );
    $("#btn-publish-post").onclick = async () => {
      if (!state.user) return toast(t("loginRequired"));
      if (!state.pendingMediaBlob) return toast("Record or pick media first");
      try {
        const b64 = await fileToBase64(state.pendingMediaBlob);
        const up = await API.upload(state.pendingMediaName, b64);
        const [music_title, music_license] = $("#create-music").value.split("|");
        await API.createPost({
          media_url: up.url,
          media_type: up.media_type,
          caption: $("#create-caption").value,
          hashtags: $("#create-hashtags").value,
          music_title,
          music_license,
          privacy: $("#create-privacy").value,
          category: $("#create-category").value,
          language: getLang(),
        });
        $("#create-caption").value = "";
        $("#create-hashtags").value = "";
        state.pendingMediaBlob = null;
        toast("Published!");
        switchView("home");
      } catch (err) {
        toast(err.message);
      }
    };
  }

  // ---- LIVE STREAMING ----
  async function loadLiveRooms() {
    const res = await API.liveRooms();
    const box = $("#live-rooms-container");
    if (!res.items.length) {
      box.innerHTML = `<div class="muted">لا يوجد بثوث نشطة الآن — ابدأ أول بث مباشر!</div>`;
      return;
    }
    box.innerHTML = res.items
      .map(
        (r) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line);">
          <div class="grow"><b>${r.title}</b><div class="muted"><bdi dir="ltr">@${r.host_username}</bdi> · 👁 ${r.viewer_count}</div></div>
          <button class="btn-secondary" data-join-room="${r.id}" data-room-title="${r.title}" data-host-id="${r.host_id}">دخول</button>
        </div>`
      )
      .join("");
    box.querySelectorAll("[data-join-room]").forEach((btn) =>
      btn.addEventListener("click", () => enterLiveRoom(btn.dataset.joinRoom, btn.dataset.roomTitle, btn.dataset.hostId))
    );
  }

  async function enterLiveRoom(roomId, title, hostId) {
    state.activeLiveRoom = { id: roomId, title, hostId };
    $("#active-live-panel").style.display = "flex";
    $("#live-room-title").textContent = title;
    $("#btn-end-live").style.display = state.user && state.user.id === hostId ? "inline-block" : "none";
    try {
      const j = await API.joinLive(roomId);
      $("#live-viewer-count").textContent = j.viewer_count;
    } catch (err) {
      toast(err.message);
      return;
    }
    const existing = await API.liveComments(roomId);
    const cbox = $("#live-comments-box");
    cbox.innerHTML = "";
    const appendMsg = (m) => {
      const isHost = state.user && state.user.id === hostId && m.user_id !== state.user.id;
      const div = document.createElement("div");
      div.className = "live-msg";
      div.innerHTML = `<span><b><bdi dir="ltr">@${m.username}</bdi>:</b> ${m.content}</span>${
        isHost ? `<button class="chip" data-ban-uid="${m.user_id}">${t("banBtn")}</button>` : ""
      }`;
      const banBtn = div.querySelector("[data-ban-uid]");
      if (banBtn) {
        banBtn.onclick = async () => {
          await API.banFromLive(roomId, banBtn.dataset.banUid);
          toast("User banned from stream");
        };
      }
      cbox.appendChild(div);
      cbox.scrollTop = cbox.scrollHeight;
    };
    existing.items.forEach(appendMsg);
    window.TikkLive.subscribe(roomId, {
      onComment: appendMsg,
      onViewers: (vc) => ($("#live-viewer-count").textContent = vc),
      onBanned: (uid) => {
        if (state.user && state.user.id === uid) {
          toast("You were removed from this stream");
          $("#active-live-panel").style.display = "none";
          window.TikkLive.unsubscribe();
        }
      },
      onGift: (g) => { showGiftBurst(g); appendMsg({ username: g.sender_username, user_id: "", content: `أرسل هدية ${g.icon} ${g.gift_name}` }); },
      onEnded: () => {
        toast("Live stream ended");
        $("#active-live-panel").style.display = "none";
        window.TikkLive.unsubscribe();
        window.TikkCamera.stop();
        loadLiveRooms();
      },
    });
  }

  function setupLive() {
    $("#btn-start-live").onclick = async () => {
      if (!state.user) return toast(t("loginRequired"));
      const title = $("#live-title-input").value.trim() || `Live @${state.user.username}`;
      const res = await API.createLive({ title });
      await enterLiveRoom(res.room.id, res.room.title, state.user.id);
      try {
        await window.TikkCamera.open($("#live-video-preview"));
      } catch (err) {
        toast("Live room created (camera unavailable: " + err.message + ")");
      }
      loadLiveRooms();
    };
    $("#btn-end-live").onclick = async () => {
      if (!state.activeLiveRoom) return;
      await API.endLive(state.activeLiveRoom.id);
      window.TikkCamera.stop();
      window.TikkLive.unsubscribe();
      $("#active-live-panel").style.display = "none";
      state.activeLiveRoom = null;
      loadLiveRooms();
    };
    const gBtn = $("#btn-open-gifts"); if (gBtn) gBtn.onclick = openGiftsSheet;
    $("#btn-live-comment-send").onclick = async () => {
      if (!state.user) return toast(t("loginRequired"));
      if (!state.activeLiveRoom) return;
      const txt = $("#live-comment-input").value.trim();
      if (!txt) return;
      try {
        await API.postLiveComment(state.activeLiveRoom.id, txt);
        $("#live-comment-input").value = "";
      } catch (err) {
        toast(err.message);
      }
    };
  }

  // ---- INBOX & DMs ----
  async function loadInbox(showAllNotifications = false) {
    if (!state.user) {
      $("#inbox-notifications").innerHTML = `<div class="muted">${t("loginRequired")}</div>`;
      $("#dm-threads-list").innerHTML = "";
      return;
    }
    const [ntf, thr] = await Promise.all([API.notifications(), API.threads()]);
    const notifications = Array.isArray(ntf.items) ? ntf.items : [];
    const visibleNotifications = showAllNotifications ? notifications : notifications.slice(0, 5);
    $("#inbox-notifications").innerHTML = notifications.length
      ? visibleNotifications.map((n) => `<div class="tk-inbox-notification"><div class="tk-inbox-notification-text">${n.message}</div><button type="button" class="tk-inbox-notification-delete" data-delete-notification="${n.id}" aria-label="حذف الإشعار">×</button></div>`).join("") +
        (notifications.length > 5 ? `<button type="button" id="tk-inbox-more" class="tk-inbox-more">${showAllNotifications ? "عرض أقل" : "عرض المزيد (" + (notifications.length - 5) + ")"}</button>` : "")
      : `<div class="muted">لا توجد إشعارات جديدة</div>`;
    const moreButton = $("#tk-inbox-more");
    if (moreButton) moreButton.onclick = () => loadInbox(!showAllNotifications);
    $("#inbox-notifications").querySelectorAll("[data-delete-notification]").forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try { await API.deleteNotification(button.dataset.deleteNotification); await loadInbox(showAllNotifications); }
        catch (err) { button.disabled = false; toast(err.message || "تعذر حذف الإشعار"); }
      };
    });
    $("#dm-threads-list").innerHTML = thr.items.length
      ? thr.items
          .map(
            (th) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer;" data-peer-id="${th.peer_id}" data-peer-name="@${th.username}">
              <div class="grow"><b><bdi dir="ltr">@${th.username}</bdi></b><div class="muted">${th.last_message}</div></div>
            </div>`
          )
          .join("")
      : `<div class="muted">ابحث عن مستخدم في صفحة الاستكشاف لبدء محادثة</div>`;
    $("#dm-threads-list").querySelectorAll("[data-peer-id]").forEach((row) =>
      row.addEventListener("click", () => openDmTab(row.dataset.peerId, row.dataset.peerName))
    );
  }

  async function openDmTab(peerId, peerName) {
    state.activeDmPeer = { id: peerId, name: peerName };
    $$("[data-inbox-tab]").forEach((c) => c.classList.toggle("active", c.dataset.inboxTab === "messages"));
    $("#inbox-notifications").style.display = "none";
    $("#inbox-messages").style.display = "flex";
    $("#dm-chat-panel").style.display = "block";
    $("#dm-peer-name").textContent = peerName;
    const res = await API.messages(peerId);
    $("#dm-chat-box").innerHTML = res.items
      .map((m) => `<div class="live-msg"><span><b>${m.sender_id === state.user.id ? "أنا" : peerName}:</b> ${m.content}</span></div>`)
      .join("");
  }

  // ---- PROFILE & AUTH ----
  function renderProfile() {
    const authBox = $("#profile-auth-box");
    const mainBox = $("#profile-main-box");
    if (!state.user) {
      authBox.style.display = "flex";
      mainBox.style.display = "none";
      authBox.innerHTML = `
        <b>${t("login")} / ${t("register")}</b>
        <label for="auth-email">البريد الإلكتروني</label>
        <input id="auth-email" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" />
        <label for="auth-username">اسم المستخدم (للحساب الجديد فقط)</label>
        <input id="auth-username" type="text" autocomplete="username" maxlength="24" placeholder="مثال: ali_iq (3 إلى 24 حرفاً)" />
        <label for="auth-pass">كلمة المرور</label>
        <input id="auth-pass" type="password" autocomplete="current-password" placeholder="6 أحرف على الأقل" />
        <div class="muted" style="font-size:12px;line-height:1.6;">لإنشاء حساب بالبريد: املأ الحقول الثلاثة. اسم المستخدم يقبل الحروف والأرقام والنقطة والشرطة السفلية.</div>
        <div class="grid-2">
          <button type="button" class="btn" id="btn-login">${t("login")}</button>
          <button type="button" class="btn-secondary" id="btn-register">إنشاء حساب بالبريد</button>
        </div>
        <div class="grid-2">
          <button type="button" class="btn-secondary" id="btn-oauth-google">G ${t("googleLogin")}</button>
        </div>`;
      const authErrorAr = (message) => ({
        "Invalid email address": "يرجى إدخال بريد إلكتروني صحيح.",
        "Password must be at least 6 characters": "كلمة المرور يجب أن تكون 6 أحرف على الأقل.",
        "Username must be 3-24 chars (letters, numbers, dot, underscore)": "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفاً، ويقبل الحروف والأرقام والنقطة والشرطة السفلية فقط.",
        "Email already registered": "هذا البريد مسجل مسبقاً. استخدم تسجيل الدخول.",
        "Username already taken": "اسم المستخدم محجوز. اختر اسماً آخر.",
        "Invalid credentials": "البريد أو كلمة المرور غير صحيحة.",
      }[message] || message || "حدث خطأ، حاول مرة أخرى.");
      $("#btn-login").onclick = async () => {
        const button = $("#btn-login");
        const email = $("#auth-email").value.trim();
        const password = $("#auth-pass").value;
        if (!email || !password) return toast("أدخل البريد الإلكتروني وكلمة المرور أولاً.");
        button.disabled = true;
        button.textContent = "جارٍ تسجيل الدخول...";
        try {
          const res = await API.login({ email, password });
          API.setToken(res.token);
          state.user = res.user;
          cacheCurrentUser(state.user);
          toast("تم تسجيل الدخول بنجاح");
          renderProfile();
        } catch (err) {
          toast(authErrorAr(err.message));
        } finally {
          if (button.isConnected) {
            button.disabled = false;
            button.textContent = t("login");
          }
        }
      };
      $("#btn-register").onclick = async () => {
        const button = $("#btn-register");
        const email = $("#auth-email").value.trim();
        const username = $("#auth-username").value.trim().toLowerCase();
        const password = $("#auth-pass").value;
        if (!email || !username || !password) return toast("لإنشاء حساب جديد، املأ البريد واسم المستخدم وكلمة المرور.");
        if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) return toast("صيغة البريد الإلكتروني غير صحيحة.");
        if (!/^[a-zA-Z0-9._]{3,24}$/.test(username)) return toast("اسم المستخدم يجب أن يكون 3-24 حرفاً إنجليزياً أو رقماً أو نقطة أو شرطة سفلية.");
        if (password.length < 6) return toast("كلمة المرور يجب أن تكون 6 أحرف على الأقل.");
        button.disabled = true;
        button.textContent = "جارٍ إنشاء الحساب...";
        try {
          const res = await API.register({ email, username, password, language: getLang() });
          API.setToken(res.token);
          state.user = res.user;
          cacheCurrentUser(state.user);
          toast("تم إنشاء حسابك بنجاح");
          renderProfile();
        } catch (err) {
          toast(authErrorAr(err.message));
        } finally {
          if (button.isConnected) {
            button.disabled = false;
            button.textContent = "إنشاء حساب بالبريد";
          }
        }
      };
      (async () => {
        const button = $("#btn-oauth-google");
        if (!button) return;
        const showError = (message) => {
          button.textContent = message;
          button.onclick = () => location.reload();
        };
        try {
          const cfg = await API.authConfig();
          if (!cfg.google_client_id) {
            showError("تسجيل Google غير مهيأ — إعادة المحاولة");
            return;
          }
          if (window.TikkNativeGoogle?.isNative()) {
            button.textContent = "المتابعة باستخدام Google";
            button.onclick = async () => {
              const originalText = button.textContent;
              button.disabled = true;
              button.textContent = "جارٍ فتح Google...";
              try {
                const startUrl = API.apiUrl("/api/auth/google/start?source=apk");
                if (window.TikkNativeGoogle?.openBrowserOAuth) {
                  await window.TikkNativeGoogle.openBrowserOAuth(startUrl);
                } else {
                  window.location.href = startUrl;
                }
              } catch (err) {
                toast("تعذّر فتح Google — حاول مرة ثانية");
              } finally {
                if (button.isConnected) {
                  button.disabled = false;
                  button.textContent = originalText;
                }
              }
            };
            return;
          }
          let attempts = 0;
          while (!window.google?.accounts?.id && attempts++ < 50) {
            await new Promise(resolve => setTimeout(resolve, 200));
          }
          if (!window.google?.accounts?.id) {
            showError("تعذر تحميل Google — إعادة المحاولة");
            return;
          }
          const holder = document.createElement("div");
          holder.style.display = "flex";
          holder.style.justifyContent = "center";
          button.replaceWith(holder);
          window.google.accounts.id.initialize({
            client_id: cfg.google_client_id,
            callback: window.tikkGoogleCredential,
            auto_select: false
          });
          window.google.accounts.id.renderButton(holder, {
            type: "standard", theme: "outline", size: "large",
            text: "continue_with", locale: "ar"
          });
        } catch (err) {
          showError("تعذر بدء Google — إعادة المحاولة");
        }
      })();
      return;
    }

    authBox.style.display = "none";
    mainBox.style.display = "flex";
    const u = state.user;
    const _savedAvKey = `tikk_avatar_${u.id || u.username || "me"}`;
    const _localAv = localStorage.getItem(_savedAvKey) || localStorage.getItem("tikk_avatar_data") || "";
    const _rawAv = u.avatar_url || _localAv;
    const _resolvedAv = _rawAv
      ? (_rawAv.startsWith("data:") || _rawAv.startsWith("http") ? _rawAv : (window.TikkAPI && TikkAPI.apiUrl ? TikkAPI.apiUrl(_rawAv) : _rawAv))
      : "";
    const _avInitial = (u.display_name || u.username || "T")[0].toUpperCase();
    const _avFallback = `<div class="rail-avatar" style="width:68px;height:68px;font-size:26px;border:2px solid var(--cyan);display:flex;align-items:center;justify-content:center;flex-shrink:0;">${_avInitial}</div>`;
    const avatarEl = _resolvedAv
      ? `${_avFallback}<img src="${_resolvedAv}" referrerpolicy="no-referrer" class="rail-avatar" style="position:absolute;inset:0;width:68px;height:68px;object-fit:cover;border:2px solid var(--cyan);" alt="avatar" onerror="this.remove()" />`
      : _avFallback;
    mainBox.innerHTML = `
      <div class="card tk-prof-card">
        <div class="tk-prof-header">
          <div style="display:flex;align-items:center;gap:12px;">
            <div style="position:relative;cursor:pointer;width:68px;height:68px;flex-shrink:0;" id="prof-avatar-wrap" title="تغيير الصورة الشخصية">
              ${avatarEl}
              <span style="position:absolute;bottom:-2px;right:-2px;background:#161823;color:#fff;width:20px;height:20px;border-radius:50%;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff;">+</span>
              <input type="file" id="prof-avatar-file" accept="image/*" style="display:none;" />
            </div>
            <div>
              <h3 class="tk-prof-name">${u.display_name}</h3>
              <div class="tk-prof-handle"><bdi dir="ltr">@${u.username}</bdi> · ${u.country || "IQ"}</div>
            </div>
          </div>
          <button class="tk-prof-pencil" id="btn-edit-profile-sheet" title="تعديل الملف الشخصي" aria-label="تعديل الملف الشخصي">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
        </div>

        <div class="tk-prof-stats">
          <div class="tk-prof-stat"><b>${formatCount(u.following_count || 0)}</b><span>${t("followingCount")}</span></div>
          <div class="tk-prof-stat"><b>${formatCount(u.followers_count || 0)}</b><span>${t("followers")}</span></div>
          <div class="tk-prof-stat"><b>${formatCount(u.posts_count || 0)}</b><span>${t("postsCount")}</span></div>
        </div>

        <div class="tk-prof-bio">${u.bio || "أضف سيرة ذاتية من أيقونة القلم ✏️"}</div>

        <div class="tk-prof-tabs" id="tk-prof-tabs">
          <button class="tk-prof-tab active" data-ptab="posts" title="منشوراتي" aria-label="منشوراتي">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
          </button>
          <button class="tk-prof-tab" data-ptab="private" title="الفيديوهات الخاصة" aria-label="الفيديوهات الخاصة">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
          </button>
          <button class="tk-prof-tab" data-ptab="reposts" title="إعادة النشر" aria-label="إعادة النشر">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
          </button>
          <button class="tk-prof-tab" data-ptab="saved" title="المحفوظات" aria-label="المحفوظات">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
          </button>
          <button class="tk-prof-tab" data-ptab="likes" title="الإعجابات" aria-label="الإعجابات">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          </button>
        </div>
        <div id="tk-prof-tab-content"></div>
      </div>`;

    const bindAvatarUpload = (wrapId, fileId) => {
      const wrap = $(wrapId);
      const fi = $(fileId);
      if (!wrap || !fi) return;
      wrap.onclick = () => fi.click();
      fi.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          toast("جارٍ حفظ الصورة...");
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
            reader.onload = () => {
              const img = new Image();
              img.onerror = () => reject(new Error("ملف الصورة غير صالح"));
              img.onload = () => {
                const size = 220;
                const canvas = document.createElement("canvas");
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext("2d");
                const s = Math.min(img.width, img.height);
                ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
                resolve(canvas.toDataURL("image/jpeg", 0.78));
              };
              img.src = reader.result;
            };
            reader.readAsDataURL(file);
          });
          try {
            localStorage.setItem("tikk_avatar_data", dataUrl);
            localStorage.setItem(_savedAvKey, dataUrl);
          } catch (_) {}
          state.user.avatar_url = dataUrl;
          renderProfile();
          try {
            const res = await API.updateMe({ avatar_url: dataUrl });
            if (res && res.user) state.user = res.user;
          } catch (_) {}
          toast("تم حفظ صورتك الشخصية نهائياً ✓");
        } catch (err) { toast(err.message || "حدث خطأ أثناء حفظ الصورة"); }
      };
    };
    bindAvatarUpload("#prof-avatar-wrap", "#prof-avatar-file");

    // Profile tab switcher
    const openProfilePostModal = (post) => {
      document.getElementById("tk-fs-player")?.remove();
      const mUrl = post.media_url ? (post.media_url.startsWith("http") ? post.media_url : TikkAPI.apiUrl(post.media_url)) : "";
      const isVid = post.media_type === "video";
      const isMine = state.user && (state.user.id === post.user_id || state.user.role === "owner" || state.user.role === "admin");
      const locked = post.privacy === "private";

      const overlay = document.createElement("div");
      overlay.id = "tk-fs-player";
      overlay.className = "tk-fs-player";

      const mediaHtml = isVid
        ? (mUrl.includes("youtube.com/embed")
            ? `<iframe class="tk-fs-media" src="${mUrl}" allow="autoplay; encrypted-media" allowfullscreen></iframe>`
            : `<video id="tk-fs-video" class="tk-fs-media cover-fit" src="${mUrl}" autoplay loop playsinline></video>`)
        : `<img class="tk-fs-media" src="${mUrl}" alt="" />`;

      overlay.innerHTML = `
        ${mediaHtml}
        <div class="tk-fs-top">
          <button class="tk-fs-icon-btn" id="tk-fs-close" aria-label="رجوع">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <span style="color:#fff;font-size:13px;font-weight:700;text-shadow:0 1px 4px rgba(0,0,0,0.8);">${locked ? "خاص (مقفول)" : ""}</span>
          <button class="tk-fs-icon-btn" id="tk-fs-more" aria-label="خيارات">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
          </button>
        </div>
        <div class="tk-fs-rail">
          <button class="tk-fs-action ${post.liked ? "active" : ""}" id="tk-fs-like">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="1.9"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span id="tk-fs-like-cnt">${formatCount(post.likes_count || 0)}</span>
          </button>
          <button class="tk-fs-action ${post.bookmarked ? "saved" : ""}" id="tk-fs-save">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#fff" stroke-width="1.9"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            <span>حفظ</span>
          </button>
          <button class="tk-fs-action ${post.reposted ? "reposted" : ""}" id="tk-fs-repost">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
            <span>نشر</span>
          </button>
        </div>
        <div class="tk-fs-bottom">
          <div class="tk-fs-author"><bdi dir="ltr">@${post.author?.username || "tikk"}</bdi></div>
          <div class="tk-fs-caption">${post.caption || ""}</div>
          <div class="tk-fs-meta">${formatCount(post.views_count || 0)} مشاهدة</div>
        </div>
      `;
      document.body.appendChild(overlay);

      const closeFs = () => overlay.remove();
      overlay.querySelector("#tk-fs-close").onclick = closeFs;

      const vidEl = overlay.querySelector("#tk-fs-video");
      if (vidEl) {
        vidEl.onclick = () => { if (vidEl.paused) vidEl.play(); else vidEl.pause(); };
      }

      overlay.querySelector("#tk-fs-like").onclick = async () => {
        try {
          const r = await API.likePost(post.id);
          post.liked = !!r.liked;
          post.likes_count = r.likes_count;
          overlay.querySelector("#tk-fs-like").classList.toggle("active", post.liked);
          overlay.querySelector("#tk-fs-like-cnt").textContent = formatCount(post.likes_count || 0);
        } catch (_) { toast("تعذّر تحديث الإعجاب"); }
      };

      overlay.querySelector("#tk-fs-save").onclick = async () => {
        try {
          const r = await API.bookmarkPost(post.id);
          post.bookmarked = !!r.bookmarked;
          overlay.querySelector("#tk-fs-save").classList.toggle("saved", post.bookmarked);
          toast(post.bookmarked ? "تم الحفظ في المحفوظات ✓" : "تم إلغاء الحفظ");
        } catch (_) { toast("تعذّر الحفظ"); }
      };

      overlay.querySelector("#tk-fs-repost").onclick = async () => {
        try {
          const r = await API.repostPost(post.id);
          post.reposted = !!r.reposted;
          overlay.querySelector("#tk-fs-repost").classList.toggle("reposted", post.reposted);
          toast(post.reposted ? "تمت إعادة النشر ✓" : "تم إلغاء إعادة النشر");
        } catch (_) { toast("تعذّر إعادة النشر"); }
      };

      overlay.querySelector("#tk-fs-more").onclick = () => {
        openSheet("خيارات الفيديو", `
          <div class="tk-fs-opt-list">
            ${isMine ? `<button class="tk-fs-opt-btn" id="fs-opt-lock">${locked ? "فتح الفيديو (عام للجميع)" : "قفل الفيديو (خاص لي فقط)"}</button>` : ""}
            <button class="tk-fs-opt-btn" id="fs-opt-save">${post.bookmarked ? "إزالة من المحفوظات" : "حفظ الفيديو في المحفوظات"}</button>
            <button class="tk-fs-opt-btn" id="fs-opt-copy">نسخ رابط الفيديو</button>
            ${isMine ? `<button class="tk-fs-opt-btn danger" id="fs-opt-delete">حذف الفيديو نهائياً</button>` : ""}
            <button class="tk-fs-opt-btn" id="fs-opt-cancel" style="border-bottom:none;opacity:0.7;">إلغاء</button>
          </div>
        `);
        const lockB = $("#fs-opt-lock");
        if (lockB) lockB.onclick = async () => {
          try {
            const np = locked ? "public" : "private";
            await API.setPostPrivacy(post.id, np);
            post.privacy = np;
            toast(np === "private" ? "تم قفل الفيديو (لك وحدك)" : "تم فتح الفيديو للجميع");
            closeSheet(); closeFs(); loadProfileTab(activeTab);
          } catch (_) { toast("تعذّر تغيير الخصوصية"); }
        };
        $("#fs-opt-save").onclick = async () => {
          try {
            const r = await API.bookmarkPost(post.id);
            post.bookmarked = !!r.bookmarked;
            toast(post.bookmarked ? "تم حفظ الفيديو" : "تم إلغاء الحفظ");
            closeSheet();
          } catch (_) { toast("تعذّر الحفظ"); }
        };
        $("#fs-opt-copy").onclick = async () => {
          try { await navigator.clipboard.writeText(mUrl); toast("تم نسخ الرابط"); } catch (_) { toast("تعذّر النسخ"); }
          closeSheet();
        };
        const delB = $("#fs-opt-delete");
        if (delB) delB.onclick = async () => {
          if (!confirm("متأكد تريد حذف هذا الفيديو نهائياً؟")) return;
          try {
            await API.deletePost(post.id);
            toast("تم حذف الفيديو نهائياً");
            closeSheet(); closeFs();
            loadProfileTab(activeTab);
            if (state.user) { state.user.posts_count = Math.max(0, (state.user.posts_count || 1) - 1); }
          } catch (err) { toast((err && err.message) || "تعذّر حذف الفيديو"); }
        };
        $("#fs-opt-cancel").onclick = () => closeSheet();
      };
    };

    let activeTab = "posts";
    const loadProfileTab = async (tab) => {
      activeTab = tab;
      const c = $("#tk-prof-tab-content");
      if (!c) return;
      c.innerHTML = `<div class="tk-prof-empty-box"><p>جارٍ التحميل...</p></div>`;
      let items = [];
      try {
        const res = await API.myCollection(tab);
        items = Array.isArray(res.items) ? res.items : [];
      } catch (err) {
        c.innerHTML = `<div class="tk-prof-empty-box"><p>تحديث السيرفر مطلوب لتفعيل هذه القائمة. اضغط Deploy على Render.</p></div>`;
        return;
      }

      let topBar = "";
      if (tab === "likes") {
        const likesLocked = !!state.user?.likes_private;
        topBar = `
          <div class="tk-likes-privacy-bar">
            <span>${likesLocked ? "إعجاباتك مقفولة (تظهر لك وحدك)" : "إعجاباتك ظاهرة للآخرين"}</span>
            <button class="tk-likes-lock-toggle ${likesLocked ? "is-locked" : ""}" id="btn-toggle-likes-lock">${likesLocked ? "مقفول" : "قفل الإعجابات"}</button>
          </div>`;
      }

      if (!items.length) {
        const emptyMsgs = {
          posts: { text: "شارك فيديو ممتع قمت بتسجيله مؤخراً", btn: true },
          private: { text: "فيديوهاتك المقفولة تظهر هنا لك وحدك" },
          reposts: { text: "الفيديوهات التي تعيد نشرها من الآخرين تظهر هنا" },
          saved: { text: "الفيديوهات التي تحفظها تظهر هنا" },
          likes: { text: "الفيديوهات التي أعجبتك ستظهر هنا" },
        };
        const em = emptyMsgs[tab] || emptyMsgs.posts;
        c.innerHTML = topBar + `
          <div class="tk-prof-empty-box">
            <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.45"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 15 5-5 4 4 3-3 6 6"/></svg>
            <p>${em.text}</p>
            ${em.btn ? `<button class="tk-upload-pill" id="btn-prof-upload">تحميل</button>` : ""}
          </div>`;
        const ub = $("#btn-prof-upload");
        if (ub) ub.onclick = () => switchView("create");
      } else {
        const tiles = items.map((p, i) => {
          const thumb = p.thumbnail_url || (p.media_type === "image" ? p.media_url : "");
          const tUrl = thumb ? (thumb.startsWith("http") ? thumb : TikkAPI.apiUrl(thumb)) : "";
          const mUrl = p.media_url ? (p.media_url.startsWith("http") ? p.media_url : TikkAPI.apiUrl(p.media_url)) : "";
          const isMine = state.user && state.user.id === p.user_id;
          const locked = p.privacy === "private";
          const mediaTag = tUrl
            ? `<img src="${tUrl}" loading="lazy" alt="" />`
            : `<video src="${mUrl}" muted preload="metadata" playsinline disablePictureInPicture poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></video>`;
          const lockCtrl = (isMine && (tab === "posts" || tab === "private"))
            ? `<button class="tk-prof-lock-btn ${locked ? "is-locked" : ""}" data-lock-idx="${i}" title="${locked ? "فتح الفيديو" : "قفل الفيديو"}">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="${locked ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.5-2"}"/></svg>
              </button>`
            : "";
          return `<div class="tk-prof-tile" data-tile-idx="${i}">${mediaTag}${lockCtrl}<span class="tk-prof-tile-meta">▶ ${formatCount(p.views_count || 0)}</span></div>`;
        }).join("");
        c.innerHTML = topBar + `<div class="tk-prof-grid">${tiles}</div>`;
        c.querySelectorAll(".tk-prof-tile").forEach((el) => {
          el.onclick = () => openProfilePostModal(items[Number(el.dataset.tileIdx)]);
        });
        c.querySelectorAll("[data-lock-idx]").forEach((btn) => {
          btn.onclick = async (ev) => {
            ev.stopPropagation();
            const post = items[Number(btn.dataset.lockIdx)];
            const nextPriv = post.privacy === "private" ? "public" : "private";
            try {
              await API.setPostPrivacy(post.id, nextPriv);
              toast(nextPriv === "private" ? "تم قفل الفيديو 🔒" : "تم فتح الفيديو 🔓");
              loadProfileTab(tab);
            } catch (_) {
              toast("تعذّر تحديث خصوصية الفيديو");
            }
          };
        });
      }

      const lBtn = $("#btn-toggle-likes-lock");
      if (lBtn) {
        lBtn.onclick = async () => {
          try {
            const nextVal = !state.user?.likes_private;
            const res = await API.updateMe({ likes_private: nextVal });
            if (res.user) state.user = res.user;
            toast(nextVal ? "تم قفل إعجاباتك (لك وحدك) 🔒" : "إعجاباتك أصبحت ظاهرة للآخرين");
            loadProfileTab("likes");
          } catch (_) {
            toast("تعذّر تحديث خصوصية الإعجابات");
          }
        };
      }
    };

    mainBox.querySelectorAll("[data-ptab]").forEach((tb) => {
      tb.onclick = () => {
        mainBox.querySelectorAll("[data-ptab]").forEach((x) => x.classList.remove("active"));
        tb.classList.add("active");
        loadProfileTab(tb.dataset.ptab);
      };
    });
    loadProfileTab("posts");

    // Pencil Edit Profile Sheet (holds ALL edit controls neatly!)
    $("#btn-edit-profile-sheet").onclick = () => {
      openSheet("تعديل الملف الشخصي", `
        <div class="card" style="gap:10px;background:transparent;border:none;padding:0;box-shadow:none;">
          <label class="muted" style="font-size:12px;">الاسم الظاهر (Display Name)</label>
          <input id="prof-display-name" value="${(u.display_name || "").replace(/"/g, "&quot;")}" placeholder="اكتب اسمك الجديد..." />
          <label class="muted" style="font-size:12px;">النبذة (Bio)</label>
          <textarea id="prof-bio" placeholder="اكتب نبذة عنك...">${u.bio || ""}</textarea>
          <label class="row muted"><input type="checkbox" id="prof-private" style="width:auto;" ${u.is_private ? "checked" : ""}/> ${t("privateAccount")}</label>
          <button class="btn" id="btn-save-prof">حفظ تعديلات الملف الشخصي</button>
          <button class="btn-secondary" id="btn-logout-sheet">${t("logout")}</button>
          <button class="btn-danger" id="btn-delete-acc">${t("deleteAccount")}</button>
        </div>
      `);
      $("#btn-save-prof").onclick = async () => {
        try {
          const res = await API.updateMe({
            display_name: $("#prof-display-name").value.trim() || state.user.display_name,
            bio: $("#prof-bio").value,
            is_private: $("#prof-private").checked,
          });
          if (res && res.user) state.user = res.user;
          toast("تم حفظ التعديلات ✓");
          closeSheet();
          renderProfile();
        } catch (err) { toast(err.message || "تعذّر الحفظ"); }
      };
      $("#btn-logout-sheet").onclick = () => {
        API.setToken("");
        state.user = null;
        closeSheet();
        renderProfile();
      };
      $("#btn-delete-acc").onclick = async () => {
        if (!confirm("تأكيد حذف الحساب؟")) return;
        await API.deleteMe();
        API.setToken("");
        state.user = null;
        closeSheet();
        renderProfile();
        toast("تم حذف الحساب");
      };
    };
  }

  // ---- BOOT ----
  window.tikkApplyOAuthToken = async (tok) => {
    if (!tok) return;
    try {
      API.setToken(tok);
      const res = await API.me();
      state.user = res.user;
      cacheCurrentUser(state.user);
      renderProfile();
      toast("تم تسجيل الدخول بحساب Google بنجاح!");
    } catch (e) {
      if (e && e.status === 401) {
        API.setToken("");
        localStorage.removeItem(CACHE_USER_KEY);
      }
      toast("تعذّر التحقق من جلسة Google حالياً، حاول مرة ثانية");
    }
  };

  async function boot() {
    applyI18n();
    try {
      const sp = new URLSearchParams(window.location.search);
      const oauthTok = sp.get("oauth_token");
      const oauthErr = sp.get("oauth_error");
      if (oauthTok) {
        API.setToken(oauthTok);
        sp.delete("oauth_token");
        const cleanQs = sp.toString();
        window.history.replaceState({}, "", window.location.pathname + (cleanQs ? "?" + cleanQs : "") + window.location.hash);
        setTimeout(() => toast("تم تسجيل الدخول بحساب Google بنجاح!"), 350);
      } else if (oauthErr) {
        sp.delete("oauth_error");
        sp.delete("detail");
        const cleanQs = sp.toString();
        window.history.replaceState({}, "", window.location.pathname + (cleanQs ? "?" + cleanQs : "") + window.location.hash);
        setTimeout(() => toast(oauthErr === "account_banned" ? "هذا الحساب محظور" : "تعذّر تسجيل الدخول بـ Google، حاول مرة ثانية"), 350);
      }
    } catch (_) {}
    if (API.getToken()) {
      state.user = readCachedUser();
      try {
        const res = await API.me();
        state.user = res.user;
        cacheCurrentUser(state.user);
      } catch (err) {
        // Keep the stored session on temporary network or server failures.
        if (err && err.status === 401) {
          API.setToken("");
          state.user = null;
          localStorage.removeItem(CACHE_USER_KEY);
        }
      }
    }

    $$(".nav-btn").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.nav)));
    $$("[data-feed-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        $$("[data-feed-tab]").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.feedTab = b.dataset.feedTab;
        loadFeed();
      })
    );
    $("#btn-top-live") && ($("#btn-top-live").onclick = () => switchView("live"));
    if ($("#btn-explore-search")) $("#btn-explore-search").onclick = loadExplore;
    if ($("#filter-country")) $("#filter-country").onchange = loadExplore;
    if ($("#filter-lang")) $("#filter-lang").onchange = loadExplore;
    $$("#view-explore [data-sort]").forEach((c) =>
      c.addEventListener("click", () => {
        $$("#view-explore [data-sort]").forEach((x) => x.classList.remove("active"));
        c.classList.add("active");
        state.exploreSort = c.dataset.sort;
        loadExplore();
      })
    );
    $$("#view-explore [data-cat]").forEach((c) =>
      c.addEventListener("click", () => {
        $$("#view-explore [data-cat]").forEach((x) => x.classList.remove("active"));
        c.classList.add("active");
        state.exploreCat = c.dataset.cat;
        loadExplore();
      })
    );
    $$("[data-inbox-tab]").forEach((c) =>
      c.addEventListener("click", () => {
        $$("[data-inbox-tab]").forEach((x) => x.classList.remove("active"));
        c.classList.add("active");
        const tab = c.dataset.inboxTab;
        $("#inbox-notifications").style.display = tab === "notifications" ? "flex" : "none";
        $("#inbox-messages").style.display = tab === "messages" ? "flex" : "none";
      })
    );
    $("#btn-dm-send").onclick = async () => {
      if (!state.activeDmPeer) return;
      const txt = $("#dm-input").value.trim();
      if (!txt) return;
      await API.sendMessage(state.activeDmPeer.id, txt);
      $("#dm-input").value = "";
      openDmTab(state.activeDmPeer.id, state.activeDmPeer.name);
    };
    if ($("#lang-switcher")) $("#lang-switcher").onchange = (e) => {
      setLang(e.target.value);
      applyI18n();
      renderProfile();
    };
    $("#sheet-close").onclick = closeSheet;
    $("#sheet-backdrop").onclick = (e) => {
      if (e.target === $("#sheet-backdrop")) closeSheet();
    };

    if (window.TikkSettings) {
      window.TikkSettings.mount({
        initial: state.user ? (state.user.display_name || "M")[0].toUpperCase() : "M",
        getUser: () => state.user,
        setUser: (u) => { state.user = u; },
        switchView,
        renderProfile,
        applyI18n,
        toast,
      });
      const stBtn = $("#btn-open-settings");
      if (stBtn) stBtn.onclick = () => window.TikkSettings.open(state.user ? (state.user.display_name || "M")[0].toUpperCase() : "M");
    }
    setupCreate();
    setupLive();
    await loadFeed();
    setTimeout(() => $("#splash").classList.add("hidden"), 450);
  }


  function openShareSheet(post, card) {
    const shareUrl = `${location.origin.startsWith("http") ? location.origin : "https://tikk-2-app.onrender.com"}/?post=${post.id}`;
    const v = card.querySelector("video");
    const curSpeed = v ? v.playbackRate : 1;
    const shareText = encodeURIComponent(`${post.caption || "شاهد هذا الفيديو على تكك 2"} ${shareUrl}`);
    const shareUrlEnc = encodeURIComponent(shareUrl);

    const friends = [
      { n: state.user ? (state.user.display_name || "حسابي") : "أنت", i: "ت" },
      { n: post.author?.display_name || post.author?.username || "مبدع", i: (post.author?.username || "C")[0].toUpperCase() },
      { n: "الأصدقاء", i: "👥" },
      { n: "المتابَعون", i: "★" },
      { n: "العائلة", i: "❤" },
    ];

    const backdrop = $("#sheet-backdrop");
    backdrop.classList.add("tk-share-mode");
    openSheet(
      "إرسال إلى",
      `<div>
        <div class="tk-share-row">
          ${friends.map((f) => `
            <button class="tk-circle-item" data-send-friend="${f.n}">
              <span class="tk-circle-icon avatar">${f.i}</span>
              <span>${f.n}</span>
            </button>
          `).join("")}
        </div>
        <div class="tk-share-divider"></div>
        <div class="tk-share-row">
          <button class="tk-circle-item" id="sh-repost"><span class="tk-circle-icon" style="background:${post.reposted ? "#161823" : "#ffb800"};">↻</span><span>${post.reposted ? "إلغاء النشر" : "إعادة النشر"}</span></button>
          <button class="tk-circle-item" id="sh-wa"><span class="tk-circle-icon" style="background:#25D366;">✆</span><span>WhatsApp</span></button>
          <button class="tk-circle-item" id="sh-tg"><span class="tk-circle-icon" style="background:#26A5E4;">✈</span><span>Telegram</span></button>
          <button class="tk-circle-item" id="sh-snap"><span class="tk-circle-icon" style="background:#FFFC00;color:#161823;">👻</span><span>Snapchat</span></button>
          <button class="tk-circle-item" id="sh-sms"><span class="tk-circle-icon" style="background:#34B7F1;">💬</span><span>SMS</span></button>
          <button class="tk-circle-item" id="sh-msg"><span class="tk-circle-icon" style="background:#0084FF;">⚡</span><span>Messenger</span></button>
          <button class="tk-circle-item" id="sh-copy"><span class="tk-circle-icon" style="background:#333;">🔗</span><span>نسخ الرابط</span></button>
          <button class="tk-circle-item" id="sh-native"><span class="tk-circle-icon soft">•••</span><span>المزيد</span></button>
        </div>
        <div class="tk-share-divider"></div>
        <div class="tk-share-row">
          <button class="tk-circle-item" id="sh-download"><span class="tk-circle-icon soft">⬇</span><span>تنزيل</span></button>
          <button class="tk-circle-item" id="sh-report"><span class="tk-circle-icon soft">⚠</span><span>إبلاغ</span></button>
          <button class="tk-circle-item" id="sh-notint"><span class="tk-circle-icon soft">💔</span><span>غير مهتم</span></button>
          <button class="tk-circle-item" id="sh-speed-toggle"><span class="tk-circle-icon soft">⏱</span><span>سرعة التشغيل</span></button>
          <button class="tk-circle-item" id="sh-sticker"><span class="tk-circle-icon soft">😊</span><span>إنشاء ملصق</span></button>
          <button class="tk-circle-item" id="sh-collection"><span class="tk-circle-icon soft">👥</span><span>إنشاء مجموعة</span></button>
          <button class="tk-circle-item" id="sh-sub"><span class="tk-circle-icon soft">Aa</span><span>الترجمة</span></button>
          <button class="tk-circle-item" id="sh-block"><span class="tk-circle-icon soft" style="color:#fe2c55;">⛔</span><span>حظر الحساب</span></button>
        </div>
        <div id="tk-speed-panel" class="tk-speed-row" style="display:none;">
          ${[0.5, 1, 1.25, 1.5, 2].map((sp) => `<button class="tk-speed-pill ${curSpeed === sp ? "active" : ""}" data-speed="${sp}">${sp}x</button>`).join("")}
        </div>
      </div>`
    );

    const body = $("#sheet-body");
    body.querySelectorAll("[data-send-friend]").forEach((b) => {
      b.onclick = () => { toast(`تم الإرسال إلى ${b.dataset.sendFriend} ✓`); closeSheet(); };
    });
    body.querySelector("#sh-repost").onclick = async () => {
      if (!state.user) { toast("سجّل دخولك أولاً لإعادة النشر"); closeSheet(); return; }
      try {
        const res = await API.repostPost(post.id);
        post.reposted = !!res.reposted;
        post.reposts_count = res.reposts_count;
        toast(post.reposted ? "تمت إعادة النشر في ملفك ✓" : "تم إلغاء إعادة النشر");
      } catch (err) {
        toast("تعذّر إعادة النشر الآن");
      }
      closeSheet();
    };
    body.querySelector("#sh-wa").onclick = () => { window.open(`https://wa.me/?text=${shareText}`, "_blank"); closeSheet(); };
    body.querySelector("#sh-tg").onclick = () => { window.open(`https://t.me/share/url?url=${shareUrlEnc}&text=${encodeURIComponent(post.caption || "تكك 2")}`, "_blank"); closeSheet(); };
    body.querySelector("#sh-snap").onclick = async () => {
      try { await navigator.clipboard.writeText(shareUrl); } catch (_) {}
      toast("تم نسخ الرابط — شاركه على Snapchat");
      closeSheet();
    };
    body.querySelector("#sh-sms").onclick = () => { window.open(`sms:?body=${shareText}`, "_blank"); closeSheet(); };
    body.querySelector("#sh-msg").onclick = () => {
      if (navigator.share) navigator.share({ title: "تكك 2", text: post.caption || "", url: shareUrl }).catch(() => {});
      else { try { navigator.clipboard.writeText(shareUrl); } catch (_) {} toast("تم نسخ الرابط لـ Messenger"); }
      closeSheet();
    };
    body.querySelector("#sh-copy").onclick = async () => {
      try { await navigator.clipboard.writeText(shareUrl); } catch (_) {}
      toast("تم نسخ رابط الفيديو!");
      closeSheet();
    };
    body.querySelector("#sh-native").onclick = async () => {
      if (navigator.share) {
        try { await navigator.share({ title: "تكك 2 (Tikk 2)", text: post.caption || "", url: shareUrl }); closeSheet(); return; } catch (_) {}
      }
      try { await navigator.clipboard.writeText(shareUrl); } catch (_) {}
      toast("تم نسخ الرابط للمشاركة بأي تطبيق");
      closeSheet();
    };
    body.querySelector("#sh-download").onclick = () => {
      if (!post.media_url) return toast("لا يوجد رابط تنزيل");
      const a = document.createElement("a");
      a.href = post.media_url;
      a.download = `tikk2-${post.id}.mp4`;
      a.target = "_blank";
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("جاري فتح / تنزيل الفيديو...");
      closeSheet();
    };
    body.querySelector("#sh-notint").onclick = () => {
      const list = JSON.parse(localStorage.getItem("tikk_not_interested") || "[]");
      if (!list.includes(String(post.id))) list.push(String(post.id));
      localStorage.setItem("tikk_not_interested", JSON.stringify(list));
      card.remove();
      toast("تم الإخفاء — لن نعرض لك محتوى مشابه");
      closeSheet();
    };
    body.querySelector("#sh-speed-toggle").onclick = () => {
      const p = body.querySelector("#tk-speed-panel");
      p.style.display = p.style.display === "none" ? "flex" : "none";
    };
    body.querySelectorAll("[data-speed]").forEach((b) => {
      b.onclick = () => {
        const sp = parseFloat(b.dataset.speed);
        if (v) v.playbackRate = sp;
        toast(`سرعة التشغيل: ${sp}x`);
        closeSheet();
      };
    });
    body.querySelector("#sh-collection").onclick = () => {
      const name = prompt("اكتب اسم المجموعة الجديدة:", "مفضلتي");
      if (!name) return;
      const cols = JSON.parse(localStorage.getItem("tikk_collections") || "{}");
      if (!cols[name]) cols[name] = [];
      if (!cols[name].includes(String(post.id))) cols[name].push(String(post.id));
      localStorage.setItem("tikk_collections", JSON.stringify(cols));
      toast(`تمت الإضافة إلى مجموعة "${name}"`);
      closeSheet();
    };
    body.querySelector("#sh-sticker").onclick = () => {
      if (!v || !v.videoWidth) return toast("شغّل الفيديو أولاً ثم اضغط إنشاء ملصق");
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(v.videoWidth, 512);
        canvas.height = Math.round((canvas.width / v.videoWidth) * v.videoHeight);
        canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `tikk2-sticker-${post.id}.png`;
        a.click();
        toast("تم حفظ الملصق PNG!");
        closeSheet();
      } catch (_) {
        toast("المصدر الخارجي يمنع قص الملصق — جرّب فيديو مرفوع مباشرة");
      }
    };
    body.querySelector("#sh-sub").onclick = () => {
      closeSheet();
      const sb = card.querySelector("[data-sub-id]");
      if (sb) sb.click();
    };
    const blkBtn = body.querySelector("#sh-block");
    if (blkBtn) blkBtn.onclick = async () => {
      const targetUid = post.user_id || (post.author && post.author.id);
      if (!state.user) { toast("سجّل دخولك أولاً لحظر الحساب"); closeSheet(); return; }
      if (!targetUid || targetUid === state.user.id) { toast("لا يمكن حظر هذا الحساب"); closeSheet(); return; }
      if (!confirm("تأكيد حظر هذا الحساب وإخفاء منشوراته؟")) return;
      try {
        await API.block(targetUid);
        document.querySelectorAll(`.video-card[data-author-id="${targetUid}"]`).forEach((el) => el.remove());
        card.remove();
        toast("تم حظر الحساب وإخفاء منشوراته ✓");
      } catch (e) {
        toast("تعذّر حظر الحساب حالياً");
      }
      closeSheet();
    };
    body.querySelector("#sh-report").onclick = () => {
      closeSheet();
      const repBtn = card.querySelector("[data-report-id]");
      if (repBtn) repBtn.click();
    };
  }

  // ---- Fullscreen TikTok Camera Studio Controller (v10) ----
  function initTikTokCameraStudio() {
    const stage = document.querySelector(".tk-cam-stage");
    if (!stage) return;
    const vid = $("#create-video-preview");
    const recBtn = $("#btn-cam-rec");
    const badge = $("#tk-cam-rec-badge");
    const flashOv = $("#tk-cam-flash-overlay");
    const gridOv = $("#tk-cam-grid");
    const cdEl = $("#tk-cam-countdown");
    const fileIn = $("#create-file");

    let curFilter = "none";
    let enhanceOn = false;
    let timerSec = 0;
    let speedIdx = 1;
    const speeds = [0.5, 1, 1.5, 2];
    let durMode = "15";
    let isRec = false;
    let recInterval = null;
    let autoStopTimer = null;
    let recSeconds = 0;

    function applyFilter() {
      const enh = enhanceOn ? " brightness(1.12) contrast(1.08) saturate(1.1)" : "";
      if (vid) vid.style.filter = (curFilter === "none" ? "" : curFilter) + enh || "none";
    }

    // Apply gradient backgrounds on filter dots
    stage.querySelectorAll(".tk-filter-dot").forEach((btn) => {
      const c = btn.querySelector(".tk-filter-circle");
      if (c && btn.dataset.bg) c.style.background = btn.dataset.bg;
      btn.onclick = () => {
        stage.querySelectorAll(".tk-filter-dot").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        curFilter = btn.dataset.filter || "none";
        applyFilter();
        toast(`فلتر: ${btn.innerText.trim()}`);
      };
    });

    $("#tk-cam-close")?.addEventListener("click", () => {
      window.TikkCamera.stop();
      switchView("home", false);
    });
    $("#btn-cam-flip")?.addEventListener("click", () => {
      if (vid) window.TikkCamera.flip(vid).catch(() => toast("تعذّر تبديل الكاميرا"));
    });
    $("#tk-tool-flash")?.addEventListener("click", (e) => {
      const on = flashOv.classList.toggle("on");
      e.currentTarget.classList.toggle("active", on);
      toast(on ? "تم تشغيل إضاءة الشاشة (فلاش)" : "تم إيقاف الفلاش");
    });
    $("#tk-tool-grid")?.addEventListener("click", (e) => {
      const on = gridOv.classList.toggle("on");
      e.currentTarget.classList.toggle("active", on);
    });
    $("#tk-tool-enhance")?.addEventListener("click", (e) => {
      enhanceOn = !enhanceOn;
      e.currentTarget.classList.toggle("active", enhanceOn);
      applyFilter();
      toast(enhanceOn ? "تم تفعيل التحسين والسطوع ✨" : "تم إيقاف التحسين");
    });
    $("#tk-tool-timer")?.addEventListener("click", (e) => {
      timerSec = timerSec === 0 ? 3 : timerSec === 3 ? 10 : 0;
      $("#tk-timer-lbl").textContent = timerSec ? `${timerSec} ث` : "مؤقّت";
      e.currentTarget.classList.toggle("active", timerSec > 0);
    });
    $("#tk-tool-speed")?.addEventListener("click", () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      $("#tk-speed-lbl").textContent = `${speeds[speedIdx]}x`;
      toast(`سرعة التصوير: ${speeds[speedIdx]}x`);
    });
    $("#tk-cam-sound-btn")?.addEventListener("click", () => {
      openSheet("اختيار صوت للفيديو", `
        <div class="card">
          ${[
            ["Original Audio|Original", "🎙️ صوت أصلي (ميكروفون الكاميرا)"],
            ["Cyan Drift|Tikk Licensed CC0", "🎵 Cyan Drift — إيقاع هادئ"],
            ["Kurdish Acoustic Horizon|Tikk Licensed CC0", "🎵 لحن كردي مرخّص"],
            ["Urban Night Pulse|Tikk Licensed CC0", "🎵 نبض المدينة الليلي"],
          ].map(([val, label]) => `<button class="btn-secondary" data-snd-val="${val}" data-snd-lbl="${label}">${label}</button>`).join("")}
        </div>
      `);
      $("#sheet-body").querySelectorAll("[data-snd-val]").forEach((b) => {
        b.onclick = () => {
          $("#create-music").value = b.dataset.sndVal;
          $("#tk-cam-sound-label").textContent = b.dataset.sndLbl.replace(/^[^ ]+ /, "").slice(0, 18);
          closeSheet();
        };
      });
    });

    stage.querySelectorAll(".tk-dur-btn").forEach((b) => {
      b.onclick = () => {
        stage.querySelectorAll(".tk-dur-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        durMode = b.dataset.dur;
        recBtn.classList.toggle("video-mode", durMode !== "photo" && durMode !== "text");
      };
    });

    stage.querySelectorAll(".tk-mode-tab").forEach((b) => {
      b.onclick = () => {
        if (b.dataset.mode === "live") {
          window.TikkCamera.stop();
          switchView("live");
          return;
        }
        stage.querySelectorAll(".tk-mode-tab").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
      };
    });

    $("#tk-open-gallery")?.addEventListener("click", () => fileIn?.click());
    const tkGalBtn = $("#tk-cam-gallery-btn");
    const tkGalIn = $("#tk-gallery-input");
    if (tkGalBtn && tkGalIn) {
      tkGalBtn.onclick = () => tkGalIn.click();
      tkGalIn.onchange = () => {
        const f = tkGalIn.files?.[0];
        if (!f) return;
        openPublishSheet(f, f.name, (f.type || "").startsWith("image") ? "image" : "video");
        tkGalIn.value = "";
      };
    }

    function openPublishSheet(blob, fileName, mediaType) {
      openSheet("نشر المحتوى على تكك 2", `
        <div class="card" style="gap:10px;">
          <textarea id="pub-cap" placeholder="اكتب وصفاً جميلاً للفيديو..."></textarea>
          <input id="pub-tags" placeholder="هاشتاغات (#تكك2,#العراق)" />
          <div class="grid-2">
            <select id="pub-priv">
              <option value="public">عام (للجميع)</option>
              <option value="friends">الأصدقاء فقط</option>
              <option value="private">خاص</option>
            </select>
            <select id="pub-cat">
              <option value="general">عام</option>
              <option value="creative">إبداع</option>
              <option value="travel">سفر</option>
              <option value="music">موسيقى</option>
              <option value="sports">رياضة</option>
            </select>
          </div>
          <button class="btn" id="btn-do-publish">نشر الآن 🚀</button>
        </div>
      `);
      $("#btn-do-publish").onclick = async () => {
        if (!state.user) return toast(t("loginRequired"));
        const captionVal = $("#pub-cap").value.trim() || "مقطع جديد على تكك 2";
        const tagsVal = $("#pub-tags").value.trim() || "#تكك2";
        const musicEl = $("#create-music");
        const [mt, ml] = ((musicEl && musicEl.value) || "Original Audio|Original").split("|");
        const privacyVal = $("#pub-priv").value;
        const catVal = $("#pub-cat").value;
        try {
          toast("جاري رفع الملف...");
          const dataBase64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("تعذّر قراءة الملف من الهاتف"));
            reader.readAsDataURL(blob);
          });
          const up = await API.upload(fileName || (mediaType === "image" ? "photo.jpg" : "video.mp4"), dataBase64);
          if (!up || !up.url) throw new Error("فشل رفع الملف للسيرفر");
          toast("جاري الفحص والنشر...");
          await API.createPost({
            media_url: up.url,
            media_type: mediaType,
            caption: captionVal,
            hashtags: tagsVal,
            music_title: mt,
            music_license: ml || "Original",
            privacy: privacyVal,
            category: catVal,
          });
          toast("تم النشر بنجاح! 🎉");
          closeSheet();
          window.TikkCamera?.stop?.();
          switchView("home");
          loadFeed?.(true);
        } catch (err) {
          if (err && err.payload && err.payload.code === "ACCOUNT_BANNED") {
            alert(err.message || "تم حظر حسابك فوراً لمخالفة سياسة الأمان.");
            API.setToken("");
            state.user = null;
            closeSheet();
            renderProfile();
            return;
          }
          toast((err && err.message) || "فشل النشر");
        }
      };
    }

    if (fileIn) {
      fileIn.addEventListener("change", () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        openPublishSheet(f, f.name, f.type.startsWith("image") ? "image" : "video");
      });
    }

    function fmtSec(s) {
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    }

    function stopRecNow() {
      isRec = false;
      recBtn.classList.remove("recording");
      badge.classList.remove("on");
      clearInterval(recInterval);
      clearTimeout(autoStopTimer);
      try { window.TikkCamera.stopRecording(); } catch (_) {}
    }

    function startCaptureAction() {
      if (durMode === "photo") {
        if (!vid || !vid.videoWidth) return toast("افتح الكاميرا أولاً");
        const canvas = document.createElement("canvas");
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
        const ctx = canvas.getContext("2d");
        ctx.filter = vid.style.filter || "none";
        ctx.drawImage(vid, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) openPublishSheet(blob, `tikk2-photo-${Date.now()}.png`, "image");
        }, "image/png");
        return;
      }
      if (durMode === "text") {
        openSheet("منشور نصي", `<div class="card"><p class="muted">ارفع صورة أو اختر مدة فيديو (15 ث / 60 ث) للنشر.</p></div>`);
        return;
      }
      if (isRec) {
        stopRecNow();
        return;
      }
      try {
        window.TikkCamera.startRecording((blob) => {
          openPublishSheet(blob, `tikk2-video-${Date.now()}.webm`, "video");
        });
        isRec = true;
        recSeconds = 0;
        badge.textContent = "● 00:00";
        badge.classList.add("on");
        recBtn.classList.add("recording");
        recInterval = setInterval(() => {
          recSeconds += 1;
          badge.textContent = `● ${fmtSec(recSeconds)}`;
        }, 1000);
        const maxSec = parseInt(durMode, 10) || 15;
        autoStopTimer = setTimeout(() => { if (isRec) stopRecNow(); }, maxSec * 1000);
      } catch (err) {
        toast(err.message || "يرجى السماح بصلاحية الكاميرا والمايك");
      }
    }

    recBtn?.addEventListener("click", () => {
      if (isRec) { stopRecNow(); return; }
      if (timerSec > 0) {
        let left = timerSec;
        cdEl.textContent = left;
        cdEl.classList.add("show");
        const iv = setInterval(() => {
          left -= 1;
          if (left <= 0) {
            clearInterval(iv);
            cdEl.classList.remove("show");
            startCaptureAction();
          } else {
            cdEl.textContent = left;
          }
        }, 1000);
      } else {
        startCaptureAction();
      }
    });
  }

  initTikTokCameraStudio();

  // ---- Hardware / System Back Button Handler (TikTok-style in-app back) ----
  function handlePhoneBack() {
    const fs = document.getElementById("tk-fs-player");
    const sheet = $("#sheet-backdrop");
    if (sheet && sheet.classList.contains("open")) { closeSheet(); return true; }
    const sub = $("#tikk-settings-sub");
    if (sub && sub.classList.contains("open")) {
      const back = sub.querySelector("#st-sub-back");
      if (back) back.click(); else sub.classList.remove("open");
      return true;
    }
    const act = $("#tikk-activity-center");
    if (act && act.classList.contains("open")) {
      act.classList.remove("open");
      $("#tikk-settings-main")?.classList.add("open");
      return true;
    }
    const main = $("#tikk-settings-main");
    if (main && main.classList.contains("open")) { main.classList.remove("open"); return true; }
    if (fs) {
      const back = fs.querySelector(".tk-fs-back");
      if (back) { back.click(); return true; }
    }
    const activeView = $(".view.active");
    if (activeView && activeView.id !== "view-home") { switchView("home", false); return true; }
    return false;
  }

  window.tikkHandlePhoneBack = handlePhoneBack;

  // Maintain a history guard so Android back cannot leave the WebView.
  function guardPhoneBack() {
    try { history.pushState({ tikkRoot: true }, ""); } catch (_) {}
  }
  try {
    if (!history.state || !history.state.tikkRoot) guardPhoneBack();
  } catch (_) {}
  window.addEventListener("popstate", () => {
    handlePhoneBack();
    guardPhoneBack();
  });
  if (window.Capacitor?.Plugins?.App?.addListener) {
    window.Capacitor.Plugins.App.addListener("backButton", () => {
      handlePhoneBack();
      guardPhoneBack();
    });
  }

  // ---- v10.3 Clean Topbar: Working Fullscreen & Live Video Search ----
  (function initCleanTopbar() {
    const exitBtn = document.createElement("button");
    exitBtn.className = "tk-fs-exit-fab";
    exitBtn.textContent = "✕ خروج من ملء الشاشة";
    exitBtn.onclick = async () => {
      document.body.classList.remove("tk-pure-fullscreen");
      try { if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen(); } catch (_) {}
    };
    document.body.appendChild(exitBtn);

    const fsBtn = $("#btn-top-fullscreen");
    if (fsBtn) {
      fsBtn.onclick = async () => {
        const entering = !document.body.classList.contains("tk-pure-fullscreen");
        document.body.classList.toggle("tk-pure-fullscreen", entering);
        try {
          if (entering && !document.fullscreenElement && document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
          } else if (!entering && document.fullscreenElement && document.exitFullscreen) {
            await document.exitFullscreen();
          }
        } catch (_) {}
        toast(entering ? "وضع ملء الشاشة" : "تم الخروج من ملء الشاشة");
      };
    }

    const searchBtn = $("#btn-top-search");
    if (searchBtn) {
      searchBtn.onclick = () => {
        openSheet("بحث الفيديوهات", `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;gap:8px;">
              <input id="tk-home-search-input" placeholder="ابحث عن فيديو، هاشتاغ، أو موضوع..." style="flex:1;padding:11px 14px;border-radius:999px;border:1px solid #d5d7de;font-size:14px;background:#f5f5f7;color:#161823;" />
              <button class="btn" id="tk-home-search-go" style="padding:0 18px;border-radius:999px;">بحث</button>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${["nature", "city", "cars", "travel", "music", "sports"].map((tag) => `<button class="tk-speed-pill" data-q="${tag}">#${tag}</button>`).join("")}
            </div>
            <div id="tk-home-search-results" style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;max-height:46vh;overflow-y:auto;"></div>
          </div>
        `);
        const inp = $("#tk-home-search-input");
        const box = $("#tk-home-search-results");
        const runSearch = async (q) => {
          const query = (q || "").trim();
          box.innerHTML = `<div class="muted" style="grid-column:span 2;text-align:center;padding:16px;">جارٍ البحث...</div>`;
          try {
            const res = await API.feed({ q: query, limit: 20 });
            const items = (res && res.items) || [];
            if (!items.length) {
              box.innerHTML = `<div class="muted" style="grid-column:span 2;text-align:center;padding:16px;">لا توجد نتائج لـ "${query}"</div>`;
              return;
            }
            box.innerHTML = items.map((it) => `
              <div data-jump-post="${it.id}" style="position:relative;border-radius:10px;overflow:hidden;background:#111;aspect-ratio:9/13;cursor:pointer;">
                ${it.thumbnail_url ? `<img src="${it.thumbnail_url}" style="width:100%;height:100%;object-fit:cover;" />` : it.media_type === "image" ? `<img src="${it.media_url}" style="width:100%;height:100%;object-fit:cover;" />` : `<video src="${it.media_url}" muted preload="metadata" style="width:100%;height:100%;object-fit:cover;"></video>`}
                <div style="position:absolute;inset:auto 0 0 0;padding:6px;background:linear-gradient(to top,rgba(0,0,0,0.85),transparent);color:#fff;font-size:11px;line-height:1.3;">${(it.caption || "").slice(0, 42)}</div>
              </div>
            `).join("");
            box.querySelectorAll("[data-jump-post]").forEach((el) => {
              el.onclick = () => {
                closeSheet();
                const target = document.querySelector(`.video-card[data-post-id="${el.dataset.jumpPost}"]`);
                if (target) {
                  target.scrollIntoView({ behavior: "smooth" });
                } else {
                  loadFeed({ q: query });
                }
              };
            });
          } catch (err) {
            box.innerHTML = `<div class="muted" style="grid-column:span 2;text-align:center;padding:16px;">تعذّر البحث حالياً</div>`;
          }
        };
        $("#tk-home-search-go").onclick = () => runSearch(inp.value);
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(inp.value); });
        $("#sheet-body").querySelectorAll("[data-q]").forEach((b) => {
          b.onclick = () => { inp.value = b.dataset.q; runSearch(b.dataset.q); };
        });
        setTimeout(() => inp.focus(), 120);
      };
    }
  })();

  // Always dismiss the splash even if initialization or the network fails.
  setTimeout(() => document.getElementById("splash")?.classList.add("hidden"), 2500);
  boot().catch((err) => {
    console.error("Tikk startup failed", err);
    document.getElementById("splash")?.classList.add("hidden");
    const feed = document.getElementById("feed-scroller");
    if (feed && !feed.children.length) feed.textContent = "تعذر تحميل الصفحة، يرجى إعادة المحاولة";
  });

  // v8 Selectable Black & White Theme Toggle
  const applyTheme = (th) => {
    const mode = th === "dark" ? "dark" : "light";
    document.body.dataset.theme = mode;
    localStorage.setItem("tikk_theme", mode);
    const tb = $("#btn-theme-toggle");
    if (tb) tb.textContent = mode === "dark" ? "☀️ أبيض" : "🌙 أسود";
  };
  applyTheme(localStorage.getItem("tikk_theme") || "light");
  $("#btn-theme-toggle")?.addEventListener("click", () => {
    applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
  });
})();
