// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export function createMemoryStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async set(key, value) {
      map.set(key, String(value));
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

export const StorageKeys = Object.freeze({
  session: "taniline:session",
  qrCert: "taniline:qrCert",
  deviceId: "taniline:deviceId",
  sync: "taniline:sync",
  sqrPrivateKey: "taniline:e2eeKeys:sqrPrivateKey",
  e2eeLoginPrivateKey: "taniline:e2eeKeys:loginPrivateKey",
  e2eeKeyChain: "taniline:e2eeKeys:keyChain",
  certForEmail: (email) => `taniline:cert:${email}`,
});
