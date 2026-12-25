/** Checks quotes the same way as quoted() in services/ai-engine/ask.py. Change both together. */
const MIN_QUOTE = 15; // characters; shorter quotes match almost anything

const normalize = (text: string) =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/•/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
const strip = (text: string) => text.replace(/^[ .,;:"']+|[ .,;:"']+$/g, '');

/** True if the quote is in the text word for word. Pieces joined by "..." must all be there, in order. */
export function quoted(quote: string, text: string): boolean {
  const page = normalize(text);
  let end = 0;
  for (const part of strip(normalize(quote)).split(/\.{3,}|…/)) {
    const piece = strip(part);
    const start = page.indexOf(piece, end);
    if (piece.length < MIN_QUOTE || start < 0) return false;
    end = start + piece.length;
  }
  return true;
}
