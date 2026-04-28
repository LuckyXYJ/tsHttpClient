export function createVoiceSessionId(): string {
  return `voice-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
