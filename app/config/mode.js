// Global authentication MODE state.
// Switch via .env (MODE=vulnerable|secure) or via /admin toggle button.
const state = {
  MODE: (process.env.MODE || "vulnerable").toLowerCase() === "secure" ? "secure" : "vulnerable",
};

function getMode() {
  return state.MODE;
}

function setMode(mode) {
  state.MODE = mode === "secure" ? "secure" : "vulnerable";
  console.log(`[MODE] switched to ${state.MODE}`);
  return state.MODE;
}

module.exports = { getMode, setMode };
