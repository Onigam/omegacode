/**
 * Takes WebRTC's entry points off the page.
 *
 * This is the weakest of the three things that keep WebRTC from reaching the network, and
 * it is here for the ordinary case only: code in the app's page that tries to open a peer
 * connection finds nothing to call. A script determined to get the constructor back can —
 * a new `<iframe>` has its own, untouched globals. What actually stops the traffic is
 * outside the page: the WebRTC IP handling policy (main/security.ts) and the proxy switches
 * (main/privacy-switches.ts).
 */
export const WEBRTC_GLOBALS = ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"];

/**
 * Deletes the named globals. Electron sends this function to the page's world as source
 * text, so it must not refer to anything outside its own body.
 */
export function removeGlobals(names: string[]): void {
  for (const name of names) {
    Reflect.deleteProperty(globalThis, name);
  }
}
