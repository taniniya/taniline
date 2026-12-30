// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { CallSession, AmeCallError } from "./session.mjs";

export { CallSession, AmeCallError } from "./session.mjs";
export { PlanetTransport, encodePlanetFrame, decodePlanetFrame, shuffleChunkHeader, unshuffleChunkHeader, encodeFixedHeader, decodeFixedHeader } from "./planet.mjs";
export {
  PROTOCOL_CONSTANTS,
  PAYLOAD_SCHEMAS,
  MEDIA_KEY_MODES,
  generateEphemeralKeypair,
  ecdhSecret,
  planetStage1,
  planetStage2,
  deriveTransportKeys,
  createOfferMaterial,
  encodeOffer,
  decodeOffer,
  deriveMediaKeys,
  encodeCassiniMessage,
  decodeCassiniMessage,
  packetizeEas2,
  depacketizeEas2,
  parseCommParam,
  mpkeyFromRoute,
} from "./cassini.mjs";

function assertOptions(opts, name) {
  if (!opts || typeof opts !== "object" || Array.isArray(opts)) {
    throw new AmeCallError(`${name} options must be an object`, {
      code: "INVALID_ARGUMENT",
    });
  }
  return opts;
}

export function startCall(opts) {
  assertOptions(opts, "startCall");
  const session = new CallSession({ ...opts, kind: "direct" });
  session.startOutgoing(opts.acquireRoute).catch(() => {});
  return session;
}

export function answerCall(opts) {
  assertOptions(opts, "answerCall");
  const session = new CallSession({
    ...opts,
    kind: "direct",
    peerMid: opts.incoming?.callerMid,
  });
  session.startAnswer(opts.incoming).catch(() => {});
  return session;
}

export async function rejectCall() {
  return { notified: false };
}

export function joinGroupCall(opts) {
  assertOptions(opts, "joinGroupCall");
  const session = new CallSession({
    ...opts,
    kind: "group",
    peerMid: opts.chatMid,
  });
  session.startGroup(opts.acquireGroupRoute).catch(() => {});
  return session;
}

export { AmeCallError as CallError };
