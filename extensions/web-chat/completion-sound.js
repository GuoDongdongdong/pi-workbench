export function createCompletionSound() {
  const openedAt = Date.now();
  const heard = new Set();
  const storageKey = "pi.web-chat.played-completions";
  let audio;

  // Browsers require a user gesture before a page can play a sound.
  function unlock(event) {
    if (!event.isTrusted || audio?.state === "running") return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      audio ??= new Audio();
      void audio.resume().catch(() => {});
    } catch { /* Audio is optional in browsers without Web Audio support. */ }
  }
  window.addEventListener("click", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });

  function chime() {
    const start = audio.currentTime;
    for (const [index, frequency] of [660, 880].entries()) {
      const time = start + index * .105;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = "sine";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(.001, time);
      gain.gain.exponentialRampToValueAtTime(.13, time + .018);
      gain.gain.exponentialRampToValueAtTime(.001, time + .26);
      tone.connect(gain);
      gain.connect(audio.destination);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); };
      tone.start(time);
      tone.stop(time + .27);
    }
  }

  return ({ completionId, completedAt }) => {
    if (!completionId || !completedAt || completedAt < openedAt || audio?.state !== "running" || heard.has(completionId)) return;
    heard.add(completionId);
    const playOnce = () => {
      if (audio.state !== "running") return;
      try {
        const played = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
        if (played.includes(completionId)) return;
        localStorage.setItem(storageKey, JSON.stringify([...played.slice(-63), completionId]));
      } catch { /* The tab-local set still prevents replay if storage is unavailable. */ }
      chime();
    };
    if (navigator.locks) void navigator.locks.request(storageKey, playOnce).catch(() => {});
    else playOnce();
  };
}
