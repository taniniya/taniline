// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export class RingBuffer {
  #items;
  #head = 0;
  #size = 0;
  #overwrite;

  constructor(capacity, opts = {}) {
    if (opts === null) opts = {};
    if (typeof opts !== "object") throw new TypeError("opts must be an object");
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 4294967295) {
      throw new RangeError("capacity must be an integer in [1, 4294967295]");
    }
    this.capacity = capacity;
    this.#overwrite = opts.overwrite !== false;
    this.#items = new Array(capacity);
  }

  get size() {
    return this.#size;
  }

  get full() {
    return this.#size === this.capacity;
  }

  push(item) {
    if (this.#size === this.capacity) {
      if (!this.#overwrite) return false;
      this.#items[this.#head] = item;
      this.#head = (this.#head + 1) % this.capacity;
      return true;
    }
    this.#items[(this.#head + this.#size) % this.capacity] = item;
    this.#size++;
    return true;
  }

  shift() {
    if (this.#size === 0) return undefined;
    const item = this.#items[this.#head];
    this.#items[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.capacity;
    this.#size--;
    return item;
  }

  peek(index = 0) {
    if (!Number.isInteger(index) || index < 0 || index >= this.#size) return undefined;
    return this.#items[(this.#head + index) % this.capacity];
  }

  last() {
    return this.peek(this.#size - 1);
  }

  toArray() {
    const out = new Array(this.#size);
    for (let i = 0; i < this.#size; i++) out[i] = this.peek(i);
    return out;
  }

  clear() {
    this.#items.fill(undefined);
    this.#head = 0;
    this.#size = 0;
  }
}
