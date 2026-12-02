/**
 * Generate a UUID v4 that also works outside secure browser contexts.
 *
 * `crypto.randomUUID()` is only exposed on HTTPS and localhost. The canvas is
 * deployed over a LAN HTTP address, where `crypto.getRandomValues()` is still
 * available and is sufficient for client-side node and asset identifiers.
 */
export function createUuid(): string {
  const webCrypto = typeof globalThis === 'undefined' ? undefined : globalThis.crypto

  if (webCrypto && typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID()
  }

  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    webCrypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80

    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }

  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 14)}`
}
