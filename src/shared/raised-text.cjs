'use strict';
// Markdown has no raised or lowered text. Digits and signs have characters of their own; without them 10 to the 5th reads 105.
const FORMS={true:['0123456789+-=()n','⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ'],false:['0123456789+-=()','₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎']};
// `text` in raised (`up`) or lowered characters, or null when one of its characters has none.
function characters(text,up){
 const [plain,own]=FORMS[!!up],list=Array.from(String(text).trim().replace(/\u2212/g,'-'));
 return list.length&&list.every(c=>plain.includes(c))?list.map(c=>own[plain.indexOf(c)]).join(''):null;
}
// How raised or lowered text stands on the line: in characters of its own, else as ^(…) or _(…) when it holds a digit. The rest reads
// the same on the line, such as the ending of 1st, and stays as it is.
const raised=(text,up)=>characters(text,up)??(/\d/.test(text)?(up?'^(':'_(')+String(text).trim()+')':String(text));
module.exports={characters,raised};
