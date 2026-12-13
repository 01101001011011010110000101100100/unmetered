/**
 * The chime is synthesized with Web Audio in an offscreen document (service
 * workers cannot play audio). No audio file is bundled or downloaded.
 */
const OFFSCREEN_PATH = "/offscreen.html";

async function ensureOffscreen() {
  const url = browser.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await browser.runtime.getContexts({
    contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (contexts.length) return;
  await browser.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [browser.offscreen.Reason.AUDIO_PLAYBACK],
    justification: "Plays the focus timer chime when a phase ends.",
  });
}

export async function playChime(): Promise<void> {
  await ensureOffscreen();
  await browser.runtime.sendMessage({ target: "offscreen", type: "chime" });
}
