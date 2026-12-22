/** What the app and its models work with, in samples per second. */
const RATE = 24_000;
/** The app keeps at most 20 seconds, after removing silence at the start. */
const MAX_SECONDS = 60;
const MAX_BYTES = 200_000_000;

/**
 * The start of a sound file as 16 bit samples in one channel. The browser part
 * of the window reads the file, which keeps damaged ones away from the app.
 */
export async function readSound(file: File) {
  if (file.size > MAX_BYTES)
    throw "This file is too large. Cut out a short sample first.";
  let sound: AudioBuffer;
  try {
    // Also converts to the rate of the context.
    const context = new OfflineAudioContext(1, 1, RATE);
    sound = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw "This file could not be read. Try an MP3, WAV, M4A, OGG or FLAC file.";
  }
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) =>
    sound.getChannelData(i),
  );
  return mix(channels, MAX_SECONDS * RATE);
}

/** The average of all channels. */
export function mix(channels: Float32Array[], longest: number) {
  const length = Math.min(longest, channels[0]?.length ?? 0);
  const mixed = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const sum = channels.reduce((sum, c) => sum + (c[i] ?? 0), 0);
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    mixed[i] = Math.round(sample * 32767);
  }
  return mixed;
}
