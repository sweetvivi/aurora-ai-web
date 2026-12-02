/** Enter submits; Shift+Enter and IME candidate confirmation remain text input. */
export function isSendShortcut(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode'>): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229
}
