// Gom tiếng từ micro (đã ở 8000 Hz) thành khung 20 ms, PCM 16 bit.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Int16Array(160); this.n = 0; }
  process([input]) {
    const c = input[0]; if (c) for (const v of c) { this.b[this.n++] = Math.max(-1, Math.min(1, v)) * 32767; if (this.n === 160) { this.port.postMessage(this.b.slice().buffer); this.n = 0; } }
    return true;
  }
}
registerProcessor('mic', Mic);
