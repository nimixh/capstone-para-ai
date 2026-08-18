import type { SessionBridgeMessage } from '../../shared/sessionProtocol'

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void }
  }
}

export function postSessionMessage(message: SessionBridgeMessage) {
  const serialized = JSON.stringify(message)
  window.ReactNativeWebView?.postMessage(serialized)
  window.dispatchEvent(new CustomEvent('capstone-session-message', { detail: message }))
}
