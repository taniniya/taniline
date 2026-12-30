// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
const SILK_DURATIONS_US = [10000, 20000, 40000, 60000];
const HYBRID_DURATIONS_US = [10000, 20000];
const CELT_DURATIONS_US = [2500, 5000, 10000, 20000];

export function opusMode(config) {
  if (!Number.isInteger(config) || config < 0 || config > 31) {
    throw new RangeError(`invalid Opus config: ${config}`);
  }
  if (config < 12) return "silk";
  if (config < 16) return "hybrid";
  return "celt";
}

export function opusBandwidth(config) {
  opusMode(config);
  if (config < 4) return "NB";
  if (config < 8) return "MB";
  if (config < 12) return "WB";
  if (config < 14) return "SWB";
  if (config < 16) return "FB";
  if (config < 20) return "NB";
  if (config < 24) return "WB";
  if (config < 28) return "SWB";
  return "FB";
}

export function opusFrameDurationUs(config) {
  const mode = opusMode(config);
  if (mode === "silk") return SILK_DURATIONS_US[config & 3];
  if (mode === "hybrid") return HYBRID_DURATIONS_US[config & 1];
  return CELT_DURATIONS_US[config & 3];
}

export function describeConfig(config) {
  const frameDurationUs = opusFrameDurationUs(config);
  return {
    config,
    mode: opusMode(config),
    bandwidth: opusBandwidth(config),
    frameDurationUs,
    frameSamples: (frameDurationUs * 48) / 1000,
    celtLm: config >= 16 ? config & 3 : -1,
    celtEndBand:
      config < 16 ? 0 : config < 20 ? 13 : config < 24 ? 17 : config < 28 ? 19 : 21,
  };
}

function parseError(message) {
  const err = new Error(`invalid Opus packet: ${message}`);
  err.name = "OpusPacketError";
  err.code = "OPUS_PACKET_INVALID";
  return err;
}

function readFrameLength(data, pos, end) {
  if (pos >= end) throw parseError("truncated frame length");
  let length = data[pos];
  pos += 1;
  if (length >= 252) {
    if (pos >= end) throw parseError("truncated frame length");
    length += 4 * data[pos];
    pos += 1;
  }
  return [length, pos];
}

export function parseOpusPacket(packet) {
  if (!(packet instanceof Uint8Array)) {
    throw new TypeError("packet must be a Uint8Array");
  }
  if (packet.length < 1) throw parseError("empty packet");
  const toc = packet[0];
  const config = toc >> 3;
  const channels = toc & 4 ? 2 : 1;
  const code = toc & 3;
  const info = describeConfig(config);
  let pos = 1;
  let frameSizes;
  let paddingLength = 0;

  if (code === 0) {
    frameSizes = [packet.length - 1];
  } else if (code === 1) {
    if ((packet.length - 1) % 2 !== 0) throw parseError("odd code-1 payload");
    const size = (packet.length - 1) / 2;
    frameSizes = [size, size];
  } else if (code === 2) {
    const [first, next] = readFrameLength(packet, pos, packet.length);
    pos = next;
    if (pos + first > packet.length) throw parseError("first frame overruns packet");
    frameSizes = [first, packet.length - pos - first];
  } else {
    if (packet.length < 2) throw parseError("missing frame count byte");
    const countByte = packet[1];
    const count = countByte & 63;
    const vbr = (countByte & 128) !== 0;
    const hasPadding = (countByte & 64) !== 0;
    if (count === 0) throw parseError("frame count is zero");
    pos = 2;
    if (hasPadding) {
      for (;;) {
        if (pos >= packet.length) throw parseError("truncated padding length");
        const p = packet[pos];
        pos += 1;
        paddingLength += p;
        if (p < 255) break;
        paddingLength -= 1;
      }
    }
    if (pos + paddingLength > packet.length) throw parseError("padding overruns packet");
    const payloadEnd = packet.length - paddingLength;
    frameSizes = new Array(count);
    if (vbr) {
      let used = 0;
      for (let i = 0; i < count - 1; i++) {
        const [size, next] = readFrameLength(packet, pos, payloadEnd);
        pos = next;
        frameSizes[i] = size;
        used += size;
      }
      if (pos + used > payloadEnd) throw parseError("frames overrun packet");
      frameSizes[count - 1] = payloadEnd - pos - used;
    } else {
      const available = payloadEnd - pos;
      if (available % count !== 0) throw parseError("CBR frames do not divide payload");
      frameSizes.fill(available / count);
    }
  }

  if (info.frameDurationUs * frameSizes.length > 120000) {
    throw parseError("packet longer than 120 ms");
  }
  for (const size of frameSizes) {
    if (size > 1275) throw parseError("frame larger than 1275 bytes");
  }

  const frames = [];
  let offset = pos;
  for (const size of frameSizes) {
    frames.push(packet.subarray(offset, offset + size));
    offset += size;
  }

  return {
    ...info,
    toc,
    code,
    channels,
    stereo: channels === 2,
    frameCount: frameSizes.length,
    frameSizes,
    headerLength: pos,
    paddingLength,
    totalSamples: info.frameSamples * frameSizes.length,
    frames,
  };
}
