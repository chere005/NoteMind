'use strict';
// Tricky standalone Markdown files for Markdown mode (docs/NM-FORMAT-v2.md §8.1): every one must round-trip byte for byte.
const corpus={
 'front matter, CRLF and BOM':'\ufeff---\r\ntitle: "A: b"\r\ntags: [x, y]\r\npinned: true\r\ncollapsed: ["H#0"]\r\n# comment\r\nnotemind-id: abc\r\n---\r\n\r\n# Title  \r\n\r\nText with trailing spaces   \r\nsecond line\r\n',
 'no trailing newline':'# Only a heading',
 'empty file':'',
 'blank lines only':'\n\n\n',
 'tables':'| a | b |\n|:--|--:|\n| 1 | 2 |\n| `x\\|y` | <br> |\n\nafter\n',
 'footnotes':'Text[^1] and again[^note] and missing[^zz].\n\n[^1]: First\n    continued here.\n\n[^note]: Second\n\nEnd\n',
 'alerts':'> [!NOTE]\n> Useful\n\n> [!WARNING]\n> Careful\n> * item\n\n> plain quote\n',
 'html':'<div class="x">\n**not bold**\n</div>\n\nInline <b>bold</b> and <u>under</u> and<br>break\n\n<!-- comment -->\n',
 'old NoteMind attributes':'![Pic](img/a.png){width=320}\n\n![Drawing](a.svg){.drawing ink=0d3f docked=false ink-only=true}\n\n[Report.pdf](assets/r.pdf){title="Report" ink=abc}\n\n[Note](notemind:1234)\n\nUse \\{literal} braces {width=3}\n',
 'old NoteMind inline syntax':'==marked== text ^[inline note] here\n\n\\newpage\n\n- [ ] open\n- [x] done\n',
 'timeline and other fences':'```timeline\nwidth: 400\n2024 | Start\n```\n\n~~~python\nprint("hi")\n~~~\n\n````md\n```\nnested\n```\n````\n',
 'nested lists':'* a\n    * b\n        1. c\n        2. d\n* e\n\n  para in item\n\n+ other marker\n\n1) paren\n2) list\n',
 'indented code and rules':'    code\n    more\n\n---\n\n***\n\n___\n',
 'link reference definitions':'[a][1] and [b]\n\n[1]: http://example.com "Title"\n[b]: <http://x.y>\n\nText\n',
 'setext and mixed headings':'Heading\n=======\n\nSub\n---\n\n#   Spaced   #\n\n###### six\n',
 'autolinks and strikethrough':'Visit https://example.com or <https://a.b> and ~~gone~~ text\n',
 'mixed line endings':'one\r\ntwo\nthree\r\n\r\nfour\n',
 'unicode and tabs':'café 中文 😀\n\n\tcode with tab\n\n-\titem with tab\n',
 'trailing blank lines':'text\n\n\n\n',
 'leading blank lines':'\n\n# Late title\n',
 'images and links':'![alt](pics/a%20b.png "title") [rel](other.md#sec) [abs](https://x.y/z)\n',
 'double front matter lookalike':'---\nnot: closed\n\n# Heading\n',
 'dots closer':'---\ntitle: x\n...\n\nBody\n'
};
module.exports={corpus};
