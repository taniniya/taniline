// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export * from "./bytes.mjs";
export {
  WireType,
  encodeVarint,
  decodeVarint,
  encodeMessage as encodeProtobufMessage,
  decodeMessage as decodeProtobufMessage,
} from "./protobuf.mjs";
export {
  CompactType,
  MessageType,
  zigzagEncode,
  zigzagDecode,
  encodeStruct,
  decodeStruct,
  encodeMessage as encodeThriftMessage,
  decodeMessage as decodeThriftMessage,
} from "./thrift-compact.mjs";
