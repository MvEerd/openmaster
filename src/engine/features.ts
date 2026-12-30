/** Opt-in modern features. Legacy mode remains the default for parity testing. */
export const modernFeatures = (() => {
  try {
    const query = new URLSearchParams(location.search);
    if (query.get('modern') === '1' || query.get('modern') === 'true') return true;
    return localStorage.getItem('openmaster.modern') === '1';
  } catch {
    return false;
  }
})();
