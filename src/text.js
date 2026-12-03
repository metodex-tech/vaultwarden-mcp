/**
 * Decode a small text file written by any Windows shell or editor: Windows PowerShell 5.1
 * `>` / `Out-File` write UTF-16LE with a BOM, `Set-Content -Encoding utf8` and some editors
 * add a UTF-8 BOM. All of them must yield the same text.
 */
export function decodeText(buffer) {
  let text;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = buffer.subarray(2).toString("utf16le");
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    text = Buffer.from(buffer.subarray(2)).swap16().toString("utf16le");
  } else if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    text = buffer.subarray(3).toString("utf8");
  } else if (buffer.length >= 2 && buffer.length % 2 === 0 && buffer[0] !== 0 && buffer[1] === 0) {
    text = buffer.toString("utf16le");
  } else {
    text = buffer.toString("utf8");
  }
  return text.replace(/^\uFEFF/, "");
}
