// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export type DeviceKind =
  | "android"
  | "android-secondary"
  | "desktop-windows"
  | "desktop-mac";

export type ClientState =
  | "created"
  | "authenticating"
  | "ready"
  | "reconnecting"
  | "failed"
  | "closed";

export type CallState =
  | "connecting"
  | "ringing"
  | "in-call"
  | "ending"
  | "ended"
  | "failed";

export type AmeCallErrorCode =
  | "AUTH"
  | "NETWORK"
  | "CALL_REJECTED"
  | "CALL_TIMEOUT"
  | "CALL_STATE"
  | "PROTOCOL"
  | "E2EE"
  | "CODEC"
  | "INVALID_ARGUMENT"
  | "ABORTED"
  | "UNSUPPORTED"
  | "UNKNOWN";

export class AmeCallError extends Error {
  readonly code: AmeCallErrorCode;
  readonly retryable: boolean;
  readonly cause?: unknown;
  constructor(
    message: string,
    options?: {
      code?: AmeCallErrorCode;
      retryable?: boolean;
      cause?: unknown;
    },
  );
}

export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export function createMemoryStorage(): StorageAdapter;

export interface Logger {
  debug?(message: string, fields?: Record<string, unknown>): void;
  info?(message: string, fields?: Record<string, unknown>): void;
  warn?(message: string, fields?: Record<string, unknown>): void;
  error?(message: string, fields?: Record<string, unknown>): void;
}

export interface RetryOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
}

export interface StabilityOptions {
  jitterTargetMs?: number;
  jitterMinMs?: number;
  jitterMaxMs?: number;
  retry?: RetryOptions;
  preferIpv6?: boolean;
  keepaliveMs?: number;
  answerTimeoutMs?: number;
  connectTimeoutMs?: number;
  statsIntervalMs?: number;
  onStats?: (stats: CallStatsSnapshot) => void;
}

export interface PcmFrame {
  samples: Int16Array;
  sampleRate: 48000;
  channels: 1;
  timestampMs?: number;
}

export interface PcmAudioSource {
  frames(signal: AbortSignal): AsyncIterable<PcmFrame>;
  close?(): Promise<void> | void;
}

export interface PcmAudioSink {
  write(frame: PcmFrame): Promise<void> | void;
  close?(): Promise<void> | void;
}

export interface OpusPacket {
  data: Uint8Array;
  durationMs?: 20 | 40;
  sequence?: number;
  timestampMs?: number;
  lost?: boolean;
}

export interface OpusAudioSource {
  packets(signal: AbortSignal): AsyncIterable<OpusPacket>;
  close?(): Promise<void> | void;
}

export interface OpusAudioSink {
  write(packet: OpusPacket): Promise<void> | void;
  close?(): Promise<void> | void;
}

export type AudioMode = "pcm" | "opus";

export type AudioSourceInput =
  | PcmAudioSource
  | AsyncIterable<PcmFrame>
  | OpusAudioSource
  | AsyncIterable<OpusPacket>;

export type AudioSinkInput =
  | PcmAudioSink
  | ((frame: PcmFrame) => Promise<void> | void)
  | OpusAudioSink
  | ((packet: OpusPacket) => Promise<void> | void);

export interface AudioEncoder {
  encode(frame: PcmFrame): Uint8Array | null;
  close?(): void;
}

export interface AudioDecoder {
  decode(packet: Uint8Array | null): PcmFrame | null;
  close?(): void;
}

export interface AudioCodecFactory {
  createEncoder(options: {
    sampleRate: 48000;
    channels: 1;
    frameDurationMs: 20;
    bitrate?: number;
  }): AudioEncoder;
  createDecoder(options: {
    sampleRate: 48000;
    channels: 1;
  }): AudioDecoder;
}

export interface CreateClientOptions {
  device?: DeviceKind;
  version?: string;
  storage?: StorageAdapter;
  fetch?: typeof fetch;
  codec?: AudioCodecFactory;
  stability?: StabilityOptions;
  logger?: Logger;
}

export interface LoginResult {
  mid: string;
  displayName?: string;
  device: DeviceKind;
}

export interface QrLoginOptions {
  onQr(url: string): Promise<void> | void;
  onPin?(pin: string): Promise<void> | void;
  signal?: AbortSignal;
  /** Persist the QR login X25519 private key via the configured storage adapter. Defaults to false. */
  persistQrPrivateKey?: boolean;
}

export interface PasswordLoginOptions {
  email: string;
  password: string;
  pincode?: string;
  onPin?(pin: string): Promise<void> | void;
  signal?: AbortSignal;
}

export interface TokenLoginOptions {
  signal?: AbortSignal;
}

export interface Profile {
  mid: string;
  displayName: string;
  statusMessage?: string;
  pictureUrl?: string;
}

export interface Friend {
  mid: string;
  displayName: string;
  statusMessage?: string;
  pictureUrl?: string;
  favorite?: boolean;
}

export interface ChatSummary {
  mid: string;
  kind: "direct" | "group" | "room" | "unknown";
  title?: string;
  memberMids?: string[];
  lastMessageAt?: number;
  unreadCount?: number;
}

export interface TextMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  sentAt: number;
}

export interface SentText {
  id: string;
  to: string;
  sentAt: number;
}

export interface IncomingCall {
  id: string;
  from: string;
  kind: "audio";
  receivedAt: number;
}

export interface CallCancel {
  id: string;
  from: string;
  reason?: string;
}

export interface DisconnectInfo {
  reason: string;
  willReconnect: boolean;
  attempt?: number;
}

export interface CallParticipant {
  mid: string;
  displayName?: string;
  speaking: boolean;
}

export interface CallStatsSnapshot {
  state: CallState;
  startedAt: number;
  connectedAt?: number;
  durationMs: number;
  packetsSent: number;
  packetsReceived: number;
  packetsLost: number;
  lossRate: number;
  jitterMs: number;
  roundTripMs?: number;
  jitterBufferMs: number;
  audioLevelIn: number;
  audioLevelOut: number;
}

export interface CallEndInfo {
  reason: string;
  by: "local" | "remote" | "error";
  error?: AmeCallError;
}

export interface CallOptions {
  audioSource: AudioSourceInput;
  audioSink: AudioSinkInput;
  audioMode?: AudioMode;
  codec?: AudioCodecFactory;
  bitrate?: number;
  emitLostPackets?: boolean;
  stability?: StabilityOptions;
  signal?: AbortSignal;
}

export interface CallSessionEvents {
  state: (state: CallState) => void;
  stats: (stats: CallStatsSnapshot) => void;
  ended: (info: CallEndInfo) => void;
  error: (error: AmeCallError) => void;
  participants: (participants: CallParticipant[]) => void;
}

export interface CallSession {
  readonly id: string;
  readonly peerMid: string;
  readonly kind: "direct" | "group";
  readonly state: CallState;
  readonly muted: boolean;
  readonly ready: Promise<void>;
  readonly ended: Promise<CallEndInfo>;
  on<K extends keyof CallSessionEvents>(
    event: K,
    handler: CallSessionEvents[K],
  ): this;
  once<K extends keyof CallSessionEvents>(
    event: K,
    handler: CallSessionEvents[K],
  ): this;
  off<K extends keyof CallSessionEvents>(
    event: K,
    handler: CallSessionEvents[K],
  ): this;
  setMuted(muted: boolean): void;
  hangup(reason?: string): Promise<void>;
  stats(): CallStatsSnapshot;
}

export interface ClientEvents {
  ready: (result: LoginResult) => void;
  message: (message: TextMessage) => void;
  "call:incoming": (event: IncomingCall) => void;
  "call:cancel": (event: CallCancel) => void;
  disconnect: (info: DisconnectInfo) => void;
  reconnect: (info: { attempt: number }) => void;
  error: (error: AmeCallError) => void;
}

export interface AmeCallClient {
  readonly state: ClientState;
  readonly mid: string | null;

  on<K extends keyof ClientEvents>(event: K, handler: ClientEvents[K]): this;
  once<K extends keyof ClientEvents>(
    event: K,
    handler: ClientEvents[K],
  ): this;
  off<K extends keyof ClientEvents>(event: K, handler: ClientEvents[K]): this;

  loginWithQR(options: QrLoginOptions): Promise<LoginResult>;
  loginWithPassword(options: PasswordLoginOptions): Promise<LoginResult>;
  loginWithAuthToken(
    token?: string,
    options?: TokenLoginOptions,
  ): Promise<LoginResult>;
  restoreSession(): Promise<boolean>;
  logout(options?: { clearStorage?: boolean }): Promise<void>;
  close(): Promise<void>;

  getProfile(): Promise<Profile>;
  getFriends(options?: { refresh?: boolean }): Promise<Friend[]>;
  getChats(options?: { refresh?: boolean }): Promise<ChatSummary[]>;
  sendText(
    to: string,
    text: string,
    options?: { signal?: AbortSignal },
  ): Promise<SentText>;

  call(to: string, options: CallOptions): CallSession;
  answerCall(event: IncomingCall, options: CallOptions): CallSession;
  rejectCall(event: IncomingCall): Promise<{ notified: boolean }>;
  joinGroupCall(chatMid: string, options: CallOptions): CallSession;
}

export function createClient(options?: CreateClientOptions): AmeCallClient;

export interface JitterBufferOptions {
  frameMs?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  maxPackets?: number;
  now?: () => number;
}

export interface JitterPullResult<T> {
  packet: T | null;
  seq: number | null;
  missing: number;
  gap: number;
  waiting: boolean;
}

export class JitterBuffer<T = Uint8Array> {
  constructor(options?: JitterBufferOptions);
  readonly targetDelayMs: number;
  readonly jitterMs: number;
  readonly buffered: number;
  readonly started: boolean;
  push(
    sequence: number,
    packet: T,
    arrivalMs?: number,
  ): { accepted: boolean; reason: "ok" | "duplicate" | "late" | "resync" };
  pull(atMs?: number): JitterPullResult<T>;
  stats(): Record<string, number | boolean>;
  reset(): void;
}

export interface PacerTick {
  index: number;
  scheduledAt: number;
  actualAt: number;
  latenessMs: number;
  skipped: number;
}

export class Pacer {
  constructor(options: {
    onTick: (tick: PacerTick) => void;
    intervalMs?: number;
    latePolicy?: "skip" | "catchup";
    maxCatchup?: number;
    now?: () => number;
    onError?: (error: unknown) => void;
  });
  readonly running: boolean;
  start(): boolean;
  stop(): boolean;
  stats(): Record<string, number>;
  resetStats(): void;
}

export class PacketLossConcealer {
  constructor(options?: {
    sampleRate?: number;
    frameSamples?: number;
    decay?: number;
    maxFadeFrames?: number;
    crossfadeSamples?: number;
    minPitchHz?: number;
    maxPitchHz?: number;
  });
  readonly missingRun: number;
  process(frame: Int16Array | null): Int16Array;
  stats(): Record<string, number>;
  reset(): void;
}

export class CallStats {
  constructor(options?: { now?: () => number; frameMs?: number });
  readonly expectedPackets: number;
  readonly lostPackets: number;
  readonly lossRate: number;
  readonly jitterMs: number;
  recordSent(bytes: number, atMs?: number): void;
  recordReceived(
    sequence: number,
    bytes: number,
    atMs?: number,
    senderMs?: number,
  ): void;
  recordRtt(rttMs: number): void;
  recordAudioLevel(frame: Int16Array): void;
  snapshot(atMs?: number): Record<string, unknown>;
  reset(): void;
}

export function encodeQr(
  text: string,
  options?: { errorCorrectionLevel?: "L" | "M" },
): {
  version: number;
  size: number;
  modules: Uint8Array;
};

export class CeltDecoder {
  constructor(options?: { channels?: 1 | 2 });
  decode(packet: Uint8Array | null): Float32Array;
  reset(): void;
}

export class CeltEncoder {
  constructor(options?: {
    channels?: 1;
    bitrate?: number;
    frameDurationMs?: 10 | 20;
    bandwidth?: "narrowband" | "wideband" | "superwideband" | "fullband";
  });
  encode(pcm: Float32Array | Int16Array): Uint8Array;
  setBitrate(bitrate: number): void;
  reset(): void;
}

export function createCeltCodec(options?: {
  bitrate?: number;
  bandwidth?: "narrowband" | "wideband" | "superwideband" | "fullband";
}): AudioCodecFactory;

export function parseOpusPacket(packet: Uint8Array): Record<string, unknown>;
export function describeConfig(config: number): Record<string, unknown>;
