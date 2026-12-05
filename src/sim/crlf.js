// A board's console sends each newline as CR LF, so a terminal starts the next
// line at the left; the web port's print sends a bare LF. Add the CR where it
// is missing (remembering the last byte across chunks, so a CR LF split over
// two chunks is left alone). Run on what the terminal shows, after the
// embedded data pipe's records are taken out: they are binary, and a CR
// added inside one would break it.
export function crlf() {
  let lastByte = 0
  return function cooked(bytes) {
    let lone = 0
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 10 && (i ? bytes[i - 1] : lastByte) !== 13) lone++
    }
    if (!bytes.length) return bytes
    const prev = lastByte
    lastByte = bytes[bytes.length - 1]
    if (!lone) return bytes
    const out = new Uint8Array(bytes.length + lone)
    let o = 0
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 10 && (i ? bytes[i - 1] : prev) !== 13) out[o++] = 13
      out[o++] = bytes[i]
    }
    return out
  }
}
