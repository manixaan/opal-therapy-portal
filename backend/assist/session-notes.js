'use strict';

/**
 * Is this message someone's session notes, wanting to become a case note?
 *
 * Notes are often pasted or dictated with no request at all. The practice wants
 * those back in its own structure (Identify · Session details · Plan) every
 * time. Online the model makes the choice and this adds a nudge; offline the
 * model is too small to choose, so this decides (offline-assist/lib/service.js).
 *
 * Cautious on purpose: a question, or a request for something else (an email, a
 * summary, a rewording), is never taken over. Word patterns only: nothing is
 * stored, logged or sent. Pure.
 */

const KIND = '(?:case|session|progress|clinical|visit|soap)[- ]?notes?';
const ASKS_FOR_NOTE = new RegExp(`\\b(?:write|draft|turn|make|rewrite|format|reformat|tidy|convert|create|do|put|structure|clean|type)\\b[^.\\n?]{0,60}\\b${KIND}\\b|^\\s*${KIND}\\b\\s*(?:for|please|:|-|–|\\n)`, 'i');
const NOTE_INTO_OTHER = new RegExp(`\\b${KIND}\\b[^.\\n]{0,40}\\b(?:into|to|as|for)\\b[^.\\n]{0,20}\\b(?:emails?|letters?|reports?|summary|goals?|paragraph|message|text)\\b|\\b(?:emails?|letters?|report|summary|template|example)\\b[^.\\n]{0,40}\\b${KIND}\\b`, 'i');
const OTHER_REQUEST = /^(?:hi|hey|hello|please|ok(?:ay)?|so)?[\s,]*(?:write|draft|reply|respond|rephrase|reword|rewrite|shorten|summari[sz]e|expand|proofread|tidy|fix|translate|explain|compare|give me|create|suggest|turn|make|help|what|why|how|should|which|who|can|could|would|i(?:'d| would) like (?:you|a|an)|i need (?:you|a|an))\b/i;
const REQUEST_ABOUT_IT = /\b(?:rephrase|reword|rewrite|summari[sz]e|shorten|proofread|translate|explain|turn|make|write|draft)\b[^.\n]{0,40}\b(?:this|these|it|that|above|below|email|letter)\b/i;

const SETTING = /\b(?:sessions?|visits?|clinic|telehealth|phone (?:review|call)|saw|seen|met with|present|attended|arrived|review for|measured (?:up|at))\b/i;
const SIGNS = [
  /\b(?:mum|mom|dad|mother|father|parents?|carers?|aide|teacher|support worker|participant|client|pt|son|daughter|husband|wife|partner|staff member|nan|grand\w+)\b|\[(?:CLIENT|CONTACT)_\d+\]/i,
  /\b(?:practi[sc]ed|tried|trialled|worked on|completed|managed|got|did|didn'?t|used|measured|looked at|showed|demonstrated|played|walked|transferred|sat|started|finished|stopped|had|went)\b/i,
  /\b(?:prompts?|prompting|hands[- ]on|assist(?:ance)?|independent(?:ly)?|on (?:his|her|their) own|needed|needs help|required|supervision|refused|declined|said no|observed|noticed|coughed|fell|slipped|tolerated|regulated|engaged)\b/i,
  /\b(?:said|says|reported|reports|told|stated|mentioned|reckons)\b/i,
  /\b\d+(?:\.\d+)?\s?(?:mm|cm|m|kg|metres?|mins?|minutes?|seconds?|times)\b/i,
  /\b(?:plan|next (?:session|visit|time|week)|follow[- ]?up|i'?ll|to do|(?:will|need to|going to) \w+)\b/i,
];

function looksLikeSessionNotes(input) {
  const text = String(input || '').trim();
  const words = (text.match(/\S+/g) || []).length;
  if (words < 20) return false; // a request with nothing to write from
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  const ends = [sentences[0], sentences[sentences.length - 1]];
  if (ends.some((s) => ASKS_FOR_NOTE.test(s) && !NOTE_INTO_OTHER.test(s) && !/^\s*(?:how|what|why|should|when)\b/i.test(s))) return true;
  if (ends.some((s) => /\?\s*$/.test(s)) || OTHER_REQUEST.test(ends[0]) || REQUEST_ABOUT_IT.test(ends[0]) || REQUEST_ABOUT_IT.test(ends[1])) return false;
  if (/^\s*(?:dear|hi|hello)\s+\S+\s*,?\s*(?:\n|$)/i.test(sentences[0]) || /\b(?:kind|warm) regards\b/i.test(text)) return false; // an email
  return words >= 25 && SETTING.test(text) && SIGNS.filter((r) => r.test(text)).length >= 3;
}

module.exports = { looksLikeSessionNotes };
