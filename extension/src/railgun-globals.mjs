import { Buffer } from "buffer";
import process from "process";
// Explicit browser globals for the SDK's CommonJS dependencies, including
// lazily loaded worker chunks. This does not permit JavaScript eval or remote scripts.
globalThis.global ??= globalThis;
globalThis.Buffer ??= Buffer;
globalThis.process ??= process;
globalThis.setImmediate ??= (callback, ...args) =>
  setTimeout(callback, 0, ...args);
globalThis.clearImmediate ??= clearTimeout;
