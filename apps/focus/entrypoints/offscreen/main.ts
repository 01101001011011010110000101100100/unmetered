// Offscreen document: plays a soft two-note chime with Web Audio. Chrome
// closes audio offscreen documents after 30 seconds of silence.
function chime() {
  const ctx = new AudioContext();
  const notes = [
    { freq: 659.25, at: 0 },
    { freq: 987.77, at: 0.18 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = note.freq;
    const start = ctx.currentTime + note.at;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 1);
  }
  setTimeout(() => void ctx.close(), 1_500);
}

browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== browser.runtime.id) return;
  const m = message as { target?: unknown; type?: unknown } | null;
  if (m?.target === "offscreen" && m.type === "chime") {
    chime();
    return Promise.resolve(true);
  }
});
