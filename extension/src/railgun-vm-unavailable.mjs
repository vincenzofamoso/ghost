// The extension never evaluates downloaded JavaScript or Node VM programs.
// Node's VM dependency is optional in the SDK's browser crypto dependency tree.
const unavailable = () => {
  throw Error("Node VM execution is unavailable in GHOST");
};
export const runInNewContext = unavailable;
export const runInContext = unavailable;
export const runInThisContext = unavailable;
export const createContext = unavailable;
export default {
  runInNewContext,
  runInContext,
  runInThisContext,
  createContext,
};
