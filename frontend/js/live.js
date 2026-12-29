// Real SSE live room subscription & moderation helper
window.TikkLive = (() => {
  let evtSource = null;

  function subscribe(roomId, handlers = {}) {
    unsubscribe();
    evtSource = new EventSource(window.TikkAPI.apiUrl(`/api/live/rooms/${roomId}/stream`));
    evtSource.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "comment" && handlers.onComment) handlers.onComment(msg.data);
        if (msg.type === "viewer_count" && handlers.onViewers) handlers.onViewers(msg.data.viewer_count);
        if (msg.type === "user_banned" && handlers.onBanned) handlers.onBanned(msg.data.user_id);
        if (msg.type === "gift" && handlers.onGift) handlers.onGift(msg.data);
        if (msg.type === "ended" && handlers.onEnded) handlers.onEnded();
      } catch (_) {}
    };
    return evtSource;
  }

  function unsubscribe() {
    if (evtSource) {
      evtSource.close();
      evtSource = null;
    }
  }

  return { subscribe, unsubscribe };
})();
