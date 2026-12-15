// JSON.parse silently overwrites duplicate members. Count name delimiters
// outside strings and compare with the number of surviving object fields.
export function parseUnique(raw: string): unknown {
  try {
    let fields = 0;
    const value = JSON.parse(raw, (_key, item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) fields += Object.keys(item).length;
      return item;
    });
    for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) if (token === ':') fields--;
    if (fields === 0) return value;
  } catch { /* Never include private input in diagnostics. */ }
  throw Error('Invalid JSON');
}
