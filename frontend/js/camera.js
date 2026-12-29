// Real MediaDevices camera & MediaRecorder helper (front/back flip + audio)
window.TikkCamera = (() => {
  let stream = null;
  let recorder = null;
  let chunks = [];
  let facingMode = "user";

  async function open(videoEl, mode = facingMode) {
    stop();
    facingMode = mode;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera API not supported in this browser");
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode, width: { ideal: 720 }, height: { ideal: 1280 } },
      audio: true,
    });
    videoEl.srcObject = stream;
    videoEl.muted = true;
    await videoEl.play();
    return stream;
  }

  async function flip(videoEl) {
    return open(videoEl, facingMode === "user" ? "environment" : "user");
  }

  function startRecording(onDataReady) {
    if (!stream) throw new Error("Open camera first");
    chunks = [];
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";
    recorder = new MediaRecorder(stream, { mimeType: mime });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: "video/webm" });
      onDataReady(blob);
    };
    recorder.start();
  }

  function stopRecording() {
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  }

  function stop() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  return { open, flip, startRecording, stopRecording, stop };
})();
