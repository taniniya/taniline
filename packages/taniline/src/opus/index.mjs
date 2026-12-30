// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export {
  parseOpusPacket,
  describeConfig,
  opusMode,
  opusBandwidth,
  opusFrameDurationUs,
} from "./packet.mjs";
export { CeltDecoder, UnsupportedOpusModeError } from "./celt-decoder.mjs";
export { CeltEncoder } from "./celt-encoder.mjs";
export { createCeltCodec } from "./codec-factory.mjs";
