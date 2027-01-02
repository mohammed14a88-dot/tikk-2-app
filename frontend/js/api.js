window.TikkAPI = (() => {
  const LIVE_ORIGIN = "https://tikk-2-app.onrender.com";
  const isCapacitorApp =
    window.location.protocol === "capacitor:" ||
    (window.location.hostname === "localhost" && !window.location.port);
  const API_BASE = isCapacitorApp ? LIVE_ORIGIN : "";
  const apiUrl = (p) => (p.startsWith("http") ? p : `${API_BASE}${p}`);

  const getToken = () => localStorage.getItem("tikk_token") || "";
  const setToken = (tok) => (tok ? localStorage.setItem("tikk_token", tok) : localStorage.removeItem("tikk_token"));

  async function request(path, options = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    const tok = getToken();
    if (tok) headers["Authorization"] = `Bearer ${tok}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let res;
    const method = String(options.method || "GET").toUpperCase();
    const maxAttempts = method === "GET" ? 3 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        res = await fetch(apiUrl(path), Object.assign({}, options, { headers, signal: controller.signal }));
      } catch (err) {
        if (attempt + 1 >= maxAttempts) throw err;
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        continue;
      } finally {
        clearTimeout(timer);
      }
      if (![502, 503, 504].includes(res.status) || attempt + 1 >= maxAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
    let data = {};
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok) {
      const err = new Error(data.error || data.message || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  return {
    API_BASE,
    apiUrl,
    getToken,
    setToken,
    health: () => request("/api/health"),
    authConfig: () => request("/api/config/auth"),
    me: () => request("/api/auth/me"),
    register: (body) => request("/api/auth/register", { method: "POST", body: JSON.stringify(body) }),
    login: (body) => request("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),
    oauth: (provider, credential = "") => request(`/api/auth/${provider}`, { method: "POST", body: JSON.stringify(credential ? { credential } : {}) }),
    updateMe: (body) => request("/api/auth/me", { method: "PATCH", body: JSON.stringify(body) }),
    deleteMe: () => request("/api/auth/me", { method: "DELETE" }),
    feed: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/feed${qs ? "?" + qs : ""}`);
    },
    upload: (filename, data_base64) =>
      request("/api/upload", { method: "POST", body: JSON.stringify({ filename, data_base64 }) }),
    createPost: (body) => request("/api/posts", { method: "POST", body: JSON.stringify(body) }),
    viewPost: (id) => request(`/api/posts/${id}/view`, { method: "POST", body: "{}" }),
    likePost: (id) => request(`/api/posts/${id}/like`, { method: "POST", body: "{}" }),
    bookmarkPost: (id) => request(`/api/posts/${id}/bookmark`, { method: "POST", body: "{}" }),
    repostPost: (id) => request(`/api/posts/${id}/repost`, { method: "POST", body: "{}" }),
    deletePost: (id) => request(`/api/posts/${id}`, { method: "DELETE" }),
    setPostPrivacy: (id, privacy) => request(`/api/posts/${id}/privacy`, { method: "PATCH", body: JSON.stringify({ privacy }) }),
    myCollection: (tab) => request(`/api/me/collection?tab=${encodeURIComponent(tab || "posts")}`),
    getComments: (id) => request(`/api/posts/${id}/comments`),
    addComment: (id, content, parentId = "", replyToCommentId = "") => request(`/api/posts/${id}/comments`, { method: "POST", body: JSON.stringify({ content, parent_id: parentId, reply_to_comment_id: replyToCommentId }) }),
    likeComment: (id) => request(`/api/comments/${id}/like`, { method: "POST", body: "{}" }),
    deleteComment: (id) => request(`/api/comments/${id}`, { method: "DELETE" }),
    saveComment: (id) => request(`/api/comments/${id}/save`, { method: "POST", body: "{}" }),
    repostComment: (id) => request(`/api/comments/${id}/repost`, { method: "POST", body: "{}" }),
    getUser: (username) => request(`/api/users/${encodeURIComponent(username)}`),
    searchUsers: (q) => request(`/api/search/users?q=${encodeURIComponent(q || "")}`),
    follow: (uid) => request(`/api/users/${uid}/follow`, { method: "POST", body: "{}" }),
    block: (uid) => request(`/api/users/${uid}/block`, { method: "POST", body: "{}" }),
    myBlocks: () => request("/api/me/blocks"),
    registerDeviceToken: (token, platform = "android") => request("/api/me/device-token", { method: "POST", body: JSON.stringify({ token, platform }) }),
    supportTickets: () => request("/api/support/tickets/me"),
    createSupportTicket: (body) => request("/api/support/tickets", { method: "POST", body: JSON.stringify(body) }),
    report: (body) => request("/api/reports", { method: "POST", body: JSON.stringify(body) }),
    reportCategories: () => request("/api/report-categories"),
    submitAppeal: (body) => request("/api/appeals", { method: "POST", body: JSON.stringify(body) }),
    myAppeals: () => request("/api/appeals/me"),
    notifications: () => request("/api/notifications"),
    markNotificationsRead: () => request("/api/notifications/read", { method: "POST", body: "{}" }),
    deleteNotification: (id) => request(`/api/notifications/${id}`, { method: "DELETE" }),
    threads: () => request("/api/messages/threads"),
    messages: (peerId) => request(`/api/messages/${peerId}`),
    sendMessage: (recipient_id, content) =>
      request("/api/messages", { method: "POST", body: JSON.stringify({ recipient_id, content }) }),
    liveRooms: () => request("/api/live/rooms"),
    createLive: (body) => request("/api/live/rooms", { method: "POST", body: JSON.stringify(body) }),
    joinLive: (id) => request(`/api/live/rooms/${id}/join`, { method: "POST", body: "{}" }),
    liveComments: (id) => request(`/api/live/rooms/${id}/comments`),
    postLiveComment: (id, content) =>
      request(`/api/live/rooms/${id}/comments`, { method: "POST", body: JSON.stringify({ content }) }),
    banFromLive: (id, user_id) =>
      request(`/api/live/rooms/${id}/ban`, { method: "POST", body: JSON.stringify({ user_id }) }),
    endLive: (id) => request(`/api/live/rooms/${id}/end`, { method: "POST", body: "{}" }),
    gifts: () => request("/api/gifts"),
    wallet: () => request("/api/wallet"),
    sendGift: (roomId, gift_id) => request(`/api/live/rooms/${roomId}/gift`, { method: "POST", body: JSON.stringify({ gift_id }) }),
    ads: () => request("/api/ads"),
    clickAd: (id) => request(`/api/ads/${id}/click`, { method: "POST", body: "{}" }),
    creators: () => request("/api/creators"),
  };
})();
