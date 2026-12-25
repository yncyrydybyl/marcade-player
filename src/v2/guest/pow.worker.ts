import { solvePowSync } from "./pow";

self.onmessage = (e: MessageEvent<{ nonce: string; bits: number; start: number; step: number }>) => {
  const { nonce, bits, start, step } = e.data;
  (self as unknown as Worker).postMessage({ solution: solvePowSync(nonce, bits, start, step) });
};
