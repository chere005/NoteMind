// The template and streamed DOCX writer must use the same paper and image bounds.
function wordLayout(pageSize) {
  const size = pageSize === 'A4' ? {width:11906,height:16838} : {width:12240,height:15840};
  const margin = {top:1080,right:1080,bottom:1080,left:1080};
  const textWidth = size.width - margin.left - margin.right;
  // Word page dimensions are twips. Inline pictures use 96 dpi. Leave one inch
  // for a heading, paragraph spacing and the baseline of the line holding the picture.
  const maxHeight = (size.height - margin.top - margin.bottom) / 15 - 96;
  function fitImage(image, preferred, limit = 560) {
    const w = image.width || 500, h = image.height || 300;
    const width = Math.min(preferred || w, limit, maxHeight * w / h);
    return {width, height:width * h / w};
  }
  return {page:{size,margin}, textWidth, fitImage};
}
// Left edge of an item's later paragraphs: under the item's text, plus any quote opened inside the item.
const listIndent = (listQuote, depth, quote) => (listQuote ? listQuote * 480 : 720 * Math.min(9, depth)) + (quote - listQuote) * 480;
module.exports = {wordLayout, listIndent};
