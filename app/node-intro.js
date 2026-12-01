"use strict";

// The canvas and PNG export should quote the same sentence from the note.
const atlasNodeIntro = (() => {
  const statusLine = /^(?:已核对|已完成(?:观察)?|待执行|待办|进行中|已验证|未开始)(?:\s*[·｜|]\s*.*)?$/u;
  const maxNoteChars = 160;

  function fromNote(body) {
    if (typeof body !== "string") return "";
    let first = "";
    for (const [raw] of body.matchAll(/[^\r\n]+/gu)) {
      const line = raw.trim();
      if (!line) continue;
      if (!first) first = line;
      if (!statusLine.test(line)) { first = line; break; }
    }
    if (!first) return "";
    const prose = first.replace(/^(?:任务|简介|摘要)\s*[:：]\s*(?=\S)/u, "").replace(/\s+/gu, " ");
    const end = /[。！？!?][”’」』"]*|[.](?:[”’"])?(?=\s|$)/u.exec(prose);
    const sentence = end ? prose.slice(0, end.index + end[0].length) : prose;
    if (sentence.length <= maxNoteChars) return sentence;
    const chars = Array.from(sentence.slice(0, (maxNoteChars + 1) * 2));
    return chars.length <= maxNoteChars ? sentence : chars.slice(0, maxNoteChars - 1).join("") + "…";
  }

  function text(node) {
    const written = typeof node.intro === "string" ? node.intro.trim().replace(/\s+/gu, " ") : "";
    return written || fromNote(node.body);
  }
  return Object.freeze({fromNote, text});
})();

if (typeof window !== "undefined") window.atlasNodeIntro = atlasNodeIntro;
if (typeof module !== "undefined" && module.exports) module.exports = atlasNodeIntro;
