// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { AmeCallError, invalidArgument } from "./errors.mjs";

function assertEvent(event) {
  if (typeof event !== "string" || event.length === 0) {
    throw invalidArgument("eventは空でない文字列が必要です");
  }
}

function assertHandler(handler) {
  if (typeof handler !== "function") {
    throw invalidArgument("handlerは関数が必要です");
  }
}

export class Emitter {
  #handlers = new Map();
  #onHandlerError;

  constructor(onHandlerError) {
    if (onHandlerError !== undefined && typeof onHandlerError !== "function") {
      throw invalidArgument("onHandlerErrorは関数が必要です");
    }
    this.#onHandlerError = onHandlerError;
  }

  on(event, handler) {
    assertEvent(event);
    assertHandler(handler);
    let list = this.#handlers.get(event);
    if (!list) {
      list = [];
      this.#handlers.set(event, list);
    }
    list.push(handler);
    return this;
  }

  once(event, handler) {
    assertEvent(event);
    assertHandler(handler);
    const wrapper = (payload) => {
      this.off(event, wrapper);
      handler(payload);
    };
    wrapper.original = handler;
    return this.on(event, wrapper);
  }

  off(event, handler) {
    assertEvent(event);
    assertHandler(handler);
    const list = this.#handlers.get(event);
    if (!list) return this;
    const index = list.findIndex((entry) => entry === handler || entry.original === handler);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) this.#handlers.delete(event);
    return this;
  }

  emit(event, payload) {
    assertEvent(event);
    const list = this.#handlers.get(event);
    if (!list || list.length === 0) return false;
    for (const handler of [...list]) {
      try {
        const result = handler(payload);
        if (
          result !== null
          && (typeof result === "object" || typeof result === "function")
          && typeof result.then === "function"
        ) {
          Promise.resolve(result).catch((error) => this.#report(error, event));
        }
      } catch (error) {
        this.#report(error, event);
      }
    }
    return true;
  }

  listenerCount(event) {
    if (typeof event !== "string") return 0;
    return this.#handlers.get(event)?.length ?? 0;
  }

  removeAllListeners(event) {
    if (event === undefined) {
      this.#handlers.clear();
      return this;
    }
    assertEvent(event);
    this.#handlers.delete(event);
    return this;
  }

  #report(error, event) {
    try {
      if (event === "error") return;
      if (this.#onHandlerError) {
        try {
          this.#onHandlerError(error, event);
        } catch {}
        return;
      }
      if (this.listenerCount("error") > 0) {
        let message;
        try {
          message = error?.message ?? String(error);
        } catch {
          message = "イベントハンドラでエラーが発生しました";
        }
        const wrapped = error instanceof AmeCallError
          ? error
          : new AmeCallError(String(message), { code: "UNKNOWN", cause: error });
        this.emit("error", wrapped);
      }
    } catch {}
  }
}
