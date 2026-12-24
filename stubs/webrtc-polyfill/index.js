// Stands in for the real webrtc-polyfill, which needs compiled code.
// Undertow only talks to peers over TCP, so WebRTC is switched off.
export const RTCPeerConnection = undefined
export const RTCSessionDescription = undefined
export const RTCIceCandidate = undefined
export default {}
