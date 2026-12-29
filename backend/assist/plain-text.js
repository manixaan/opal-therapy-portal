'use strict';

/**
 * PLAIN TEXT — no formatting notation in any assistant reply.
 *
 * The chat surfaces show text as typed; a model that answers in Markdown
 * leaves "**Scheduling**" and "## Summary" on the screen, and the same marks
 * would be pasted into Word, Outlook and case notes. The prompts ask for plain
 * text, but a request is not a guarantee, so every reply also passes through
 * here. Pure: no I/O.
 *
 * Kept: the words, line breaks, numbered lists ("1."), and de-identification
 * tokens ("[CLIENT_1]"). Changed: list dashes become "• ". Removed: bold and
 * italic marks, heading hashes, backticks and code fences, block-quote marks,
 * horizontal rules, and Markdown links (the text stays, with its address).
 */

function toPlainText(input) {
  let t = String(input || '');
  t = t.replace(/^[ \t]*```[a-zA-Z0-9_-]*[ \t]*$/gm, '');          // code fences
  t = t.replace(/`([^`\n]*)`/g, '$1').replace(/`/g, '');             // inline code
  t = t.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');                    // headings
  t = t.replace(/^[ \t]{0,3}>[ \t]?/gm, '');                         // block quotes
  t = t.replace(/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/gm, '');            // horizontal rules
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)'); // links
  t = t.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2');             // bold
  t = t.replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=[\s).,;:!?]|$)/gm, '$1$2'); // italic *x*
  t = t.replace(/(^|[\s(])_(?=\S)([^_\n]*?\S)_(?=[\s).,;:!?]|$)/gm, '$1$2');   // italic _x_
  t = t.replace(/\*\*|__/g, '');                                     // any unpaired leftovers
  t = t.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ');                   // list dashes
  return t.replace(/\n{3,}/g, '\n\n');
}

/**
 * The web page lays formatting out (frontend/current/assist-format.js), so its
 * chat answers keep the marks that file knows — headings, bold, italic, lists,
 * tables — and lose only what it does not: code marks, quote marks and links.
 */
function toRichText(input) {
  let t = String(input || '');
  t = t.replace(/^[ \t]*```[a-zA-Z0-9_-]*[ \t]*$/gm, '');
  t = t.replace(/`([^`\n]*)`/g, '$1').replace(/`/g, '');
  t = t.replace(/^[ \t]{0,3}>[ \t]?/gm, '');
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)');
  t = t.replace(/(^|[\s(])__(?=\S)([^\n]*?\S)__(?=[\s).,;:!?]|$)/gm, '$1**$2**');
  t = t.replace(/(^|[\s(])_(?=\S)([^_\n]*?\S)_(?=[\s).,;:!?]|$)/gm, '$1*$2*');
  return t.replace(/\n{3,}/g, '\n\n');
}

/**
 * Streaming: marks can be split across chunks ("*" + "*Scheduling**"), so text
 * is released a line at a time, or word by word once the unfinished line holds
 * nothing that could still turn out to be a mark. `flush()` releases the rest.
 */
function plainTextStream(onText, clean = toPlainText) {
  let held = '';
  let midLine = false; // the text already released ended part-way through a line
  const release = (chunk) => {
    // Fence marker lines vanish; what is between them stays.
    const kept = chunk.split('\n').filter((line, i) => !(/^[ \t]*```/.test(line) && !(midLine && i === 0))).join('\n');
    // Part-way through a line, the start of this chunk is NOT a line start: a guard letter keeps "- " from becoming a bullet.
    const out = midLine ? clean(`x${kept}`).slice(1) : clean(kept);
    if (out) onText(out);
    midLine = !chunk.endsWith('\n');
  };
  return {
    push(chunk) {
      held += String(chunk || '');
      const cut = held.lastIndexOf('\n');
      if (cut !== -1) { release(held.slice(0, cut + 1)); held = held.slice(cut + 1); }
      // The unfinished line can go too, once nothing in it could still turn out to be a mark:
      // no asterisk, underscore or backtick anywhere, and not a line that may yet begin "- ", "# " or "> ".
      if (held && !/[*_`]/.test(held) && (midLine || !/^[ \t]{0,3}(?:[-+#>][ \t#]*)?$/.test(held)) && (midLine || !/^[ \t]{0,3}[-+#>]/.test(held))) {
        const space = held.lastIndexOf(' ');
        if (space > 0) { release(held.slice(0, space + 1)); held = held.slice(space + 1); }
      }
    },
    flush() { if (held) { release(held); held = ''; } },
  };
}

const PLAIN_TEXT_INSTRUCTION = 'FORMAT\nWrite plain text only. No Markdown and no formatting marks of any kind: no asterisks for bold or italics, '
  + 'no # headings, no backticks, no tables. For a list, start each line with "• " or "1." and nothing else. Use blank lines between paragraphs.';

const RICH_TEXT_INSTRUCTION = 'FORMAT\nThe page lays out a small set of marks. Use them where they make the answer easier to read, and nowhere else:\n'
  + '- "## " for a heading and "### " for a smaller one, only in an answer long enough to have sections.\n'
  + '- "**bold**" for a label or the few words that matter most, "*italic*" rarely. Never bold whole sentences.\n'
  + '- "- " for dot points and "1. " for steps in order. Indent a point under another with two spaces, three levels at most.\n'
  + '- A table for things compared across the same headings, or a schedule: a "| Heading | Heading |" row, a "|---|---|" row, then one row each. Short cells, eight columns at most. Never a table for one or two facts.\n'
  + 'A short answer is plain sentences with no marks at all. No code marks, links, quote marks or HTML.';

module.exports = { toRichText, RICH_TEXT_INSTRUCTION, toPlainText, plainTextStream, PLAIN_TEXT_INSTRUCTION };
