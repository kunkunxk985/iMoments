function vibrateLight() {
  try {
    if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
      wx.vibrateShort({
        type: 'light',
        fail() {},
      });
    }
  } catch {
    // Silent fallback when device or simulator does not support haptics
  }
}

module.exports = {
  vibrateLight,
};
