// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
// Security: never commit or log credentials, QR URLs, PINs, tokens, or session data. Use a test account and protected storage.
import { createClient, createMemoryStorage } from "taniline";

const client = createClient({
  device: "android-secondary",
  storage: createMemoryStorage(),
});

let busy = false;
let shuttingDown = false;

function errorText(error) {
  const code = typeof error?.code === "string" ? `${error.code} ` : "";
  const message = typeof error?.message === "string" ? error.message : String(error);
  return `${code}${message}`;
}

function createEchoAudio() {
  const queue = [];
  const waiters = [];

  const sink = {
    write(packet) {
      if (!packet || packet.lost || !packet.data || packet.data.length === 0) return;
      const durationMs = Number.isFinite(packet.durationMs) ? packet.durationMs : 20;
      queue.push({ data: packet.data, durationMs });
      while (queue.length > 10) queue.shift();
      const wake = waiters.shift();
      if (wake) wake();
    },
  };

  const source = {
    async *packets(signal) {
      while (!signal.aborted) {
        if (queue.length === 0) {
          await new Promise((resolve) => {
            const wake = () => {
              const index = waiters.indexOf(wake);
              if (index >= 0) waiters.splice(index, 1);
              signal.removeEventListener("abort", wake);
              resolve();
            };
            waiters.push(wake);
            signal.addEventListener("abort", wake, { once: true });
          });
          continue;
        }
        yield queue.shift();
      }
    },
  };

  return { source, sink };
}

client.on("call:incoming", async (event) => {
  if (busy) {
    try {
      const result = await client.rejectCall(event);
      console.log(`通話中のため着信を閉じました notified=${result.notified}`);
    } catch (error) {
      console.error(errorText(error));
    }
    return;
  }

  busy = true;
  try {
    const { source, sink } = createEchoAudio();
    const session = client.answerCall(event, {
      audioMode: "opus",
      audioSource: source,
      audioSink: sink,
    });

    session.on("state", (state) => console.log(`state: ${state}`));
    session.on("stats", (stats) => {
      const loss = Number(stats?.lossRate ?? 0) * 100;
      const jitter = Number(stats?.jitterMs ?? 0);
      const buffer = Number(stats?.jitterBufferMs ?? 0);
      console.log(`loss=${loss.toFixed(1)}% jitter=${jitter.toFixed(1)}ms buffer=${buffer}ms`);
    });
    session.on("error", (error) => console.error(errorText(error)));

    await session.ready;
    console.log("エコー通話を開始しました");
    const ended = await session.ended;
    console.log(`通話終了: ${ended.by} ${ended.reason}`);
  } catch (error) {
    console.error("応答に失敗しました", errorText(error));
  } finally {
    busy = false;
  }
});

client.on("call:cancel", (event) => {
  console.log(`着信取消: from=${event.from} reason=${event.reason ?? "-"}`);
});
client.on("disconnect", (info) => {
  console.log(
    `切断: ${info.reason} reconnect=${info.willReconnect} attempt=${info.attempt ?? "-"}`,
  );
  if (!info.willReconnect) void shutdown(1);
});
client.on("error", (error) => console.error(errorText(error)));

async function shutdown(exitCode) {
  if (shuttingDown) {
    process.exit(exitCode);
  }
  shuttingDown = true;
  try {
    await client.close();
  } catch {}
  process.exit(exitCode);
}

process.on("SIGINT", () => {
  void shutdown(130);
});
process.on("SIGTERM", () => {
  void shutdown(143);
});

try {
  if (process.env.AMECALL_TOKEN) {
    await client.loginWithAuthToken(process.env.AMECALL_TOKEN);
  } else {
    await client.loginWithQR({
      onQr(url) {
        console.log(`QRログイン用URL: ${url}`);
      },
      onPin(pin) {
        console.log(`PIN: ${pin}`);
      },
    });
  }
  console.log("着信待ちです。Ctrl+Cで終了します。");
} catch (error) {
  console.error(errorText(error));
  await shutdown(1);
}
