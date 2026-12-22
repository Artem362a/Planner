// The browser reads "/\host" and "/<tab>/host" as "//host", so checking the raw
// string is not enough: resolve it the same way and compare origins.
export function safeReturnPath(value) {
  try {
    const url = new URL(value || "/", window.location.origin);
    const path = url.pathname + url.search + url.hash;
    if (url.origin === window.location.origin && !path.startsWith("//")) {
      return path;
    }
  } catch {
    // malformed URL
  }
  return "/";
}
