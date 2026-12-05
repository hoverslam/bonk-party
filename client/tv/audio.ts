// Browsers only allow sound after the user has interacted with the page (9.3).
// The OK press on the start screen calls unlockAudio(); sound playback itself
// comes with the audio milestone.

let context: AudioContext | null = null;

export function unlockAudio(): AudioContext | null {
  try {
    context ??= new AudioContext();
    void context.resume();
  } catch {
    context = null;
  }
  return context;
}

export function audioContext(): AudioContext | null {
  return context;
}
