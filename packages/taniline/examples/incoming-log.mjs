// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
// Security: never commit or log credentials, QR URLs, PINs, tokens, or session data. Use a test account and protected storage.
import { createClient, createMemoryStorage } from "taniline";

const client = createClient({
  device: "android-secondary",
  storage: createMemoryStorage(),
});

let shuttingDown = false;

function errorText(error) {
  const code = typeof error?.code === "string" ? `${error.code} ` : "";
  const message = typeof error?.message === "string" ? error.message : String(error);
  return `${code}${message}`;
}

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

client.on("call:incoming", (event) => {
  const receivedAt = Number.isFinite(event.receivedAt)
    ? new Date(event.receivedAt).toISOString()
    : null;
  console.log(
    JSON.stringify({
      type: "call:incoming",
      id: event.id,
      from: event.from,
      kind: event.kind,
      receivedAt,
    }),
  );
});

client.on("call:cancel", (event) => {
  console.log(
    JSON.stringify({
      type: "call:cancel",
      id: event.id,
      from: event.from,
      reason: event.reason ?? null,
    }),
  );
});

client.on("disconnect", (info) => {
  console.log(
    `切断: ${info.reason} reconnect=${info.willReconnect} attempt=${info.attempt ?? "-"}`,
  );
  if (!info.willReconnect) void shutdown(1);
});
client.on("reconnect", ({ attempt }) => {
  console.log(`再接続しました attempt=${attempt}`);
});
client.on("error", (error) => console.error(errorText(error)));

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

  const profile = await client.getProfile();
  console.log(`${profile.displayName} としてログインしました。着信を記録します。`);
  console.log("着信待ちです。Ctrl+Cで終了します。");
} catch (error) {
  console.error(errorText(error));
  await shutdown(1);
}
