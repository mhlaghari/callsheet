(function () {
  'use strict';

  function esc(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const WEB_RE = /^https?:\/\/[^\s\x00-\x1f\x7f]+$/i;
  // A Markdown file, perhaps with a heading or a line number behind it.
  const DOC_RE = /^((?:[A-Za-z]:(?=[\\/]))?[^\x00-\x1f\x7f:#?]+\.md)(?:[:#].*)?$/i;
  // The same two inside a sentence that is already escaped.
  const FIND_RE = /(https?:\/\/(?:(?!&(?:quot|lt|gt|#39);)[^\s<>*`])+)|(?<![\w@~.\\/-])((?:[A-Za-z]:(?=[\\/]))?[\w@~.\\/-]{0,300}[\w-]\.md)\b/gi;

  const webLink = (url, html) => '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + html + '</a>';
  const docLink = (file, html) => '<a href="#" class="doc-link" data-action="open-doc" data-id="' + esc(file) + '" title="Open in Docs">' + html + '</a>';

  const bold = (html) => html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  function formatPlain(text) {
    return bold(esc(text).replace(FIND_RE, (found, url, file) => {
      if (file) return '<a href="#" class="doc-link" data-action="open-doc" data-id="' + file + '" title="Open in Docs">' + file + '</a>';
      // A sentence can end right after an address, or have it in brackets.
      const end = /(?:[.,;:!?\]]|\)(?=[^(]*$))+$/.exec(url);
      const clean = end && !(end[0].includes(')') && url.includes('(')) ? url.slice(0, end.index) : url;
      return '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + url.slice(clean.length);
    }));
  }

  // Where a link or a piece of code points, when it can be opened.
  function linkTo(target, html) {
    if (WEB_RE.test(target)) return webLink(target, html);
    const doc = DOC_RE.exec(target);
    if (!doc) return html;
    let file = doc[1];
    try { file = decodeURIComponent(file); } catch { /* a plain % in the name */ }
    return docLink(file, html);
  }

  function renderTextWithLinks(text) {
    const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = linkRe.exec(text)) !== null) {
      if (m.index > last) out += formatPlain(text.slice(last, m.index));
      out += linkTo(m[2].trim(), bold(esc(m[1])));
      last = linkRe.lastIndex;
    }
    if (last < text.length) out += formatPlain(text.slice(last));
    return out;
  }

  function renderInline(text) {
    const codeRe = /`([^`]+)`/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = codeRe.exec(text)) !== null) {
      if (m.index > last) out += renderTextWithLinks(text.slice(last, m.index));
      out += /\s/.test(m[1]) ? '<code>' + esc(m[1]) + '</code>' : linkTo(m[1], '<code>' + esc(m[1]) + '</code>');
      last = codeRe.lastIndex;
    }
    if (last < text.length) out += renderTextWithLinks(text.slice(last));
    return out;
  }

  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map((c) => c.trim());
  }

  function isTableSep(line) {
    if (!line || !line.includes('|') || !line.includes('-')) return false;
    return /^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(line);
  }

  function isBlockStart(lines, i) {
    const line = lines[i];
    if (/^\s*```/.test(line)) return true;
    if (/^(#{1,4})\s+/.test(line)) return true;
    if (/^>\s?/.test(line)) return true;
    if (/^\s*([-*]|\d+[.)])\s+/.test(line)) return true;
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) return true;
    return false;
  }

  function renderMarkdown(md) {
    if (md == null || md === '') return '';
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }

      if (/^\s*```/.test(line)) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { codeLines.push(lines[i]); i += 1; }
        if (i < lines.length) i += 1;
        out.push('<div class="code"><button type="button" class="copy" data-action="copy-code">Copy</button><pre><code>' + esc(codeLines.join('\n')) + '</code></pre></div>');
        continue;
      }

      const hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
      if (hMatch) {
        const lvl = hMatch[1].length;
        out.push('<h' + lvl + '>' + renderInline(hMatch[2].trim()) + '</h' + lvl + '>');
        i += 1;
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        const thead = '<thead><tr>' + headers.map((h) => '<th>' + renderInline(h) + '</th>').join('') + '</tr></thead>';
        const tbody = '<tbody>' + rows.map((r) => (
          '<tr>' + headers.map((_, idx) => '<td>' + renderInline(r[idx] || '') + '</td>').join('') + '</tr>'
        )).join('') + '</tbody>';
        out.push('<table>' + thead + tbody + '</table>');
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i += 1;
        }
        out.push('<blockquote>' + renderInline(quoteLines.join(' ')) + '</blockquote>');
        continue;
      }

      const ordered = /^\s*(\d+)[.)]\s+/.exec(line);
      if (ordered || /^\s*[-*]\s+/.test(line)) {
        const marker = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/;
        const items = [];
        while (i < lines.length && marker.test(lines[i])) {
          let raw = lines[i].replace(marker, '');
          // An indented line that starts no block of its own continues the item.
          while (/^\s+\S/.test(lines[i + 1] || '') && !isBlockStart(lines, i + 1)) raw += ' ' + lines[++i].trim();
          const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(raw);
          if (taskMatch) {
            const checked = taskMatch[1].toLowerCase() === 'x' ? ' checked' : '';
            items.push('<li><input type="checkbox"' + checked + ' disabled> ' + renderInline(taskMatch[2]) + '</li>');
          } else {
            items.push('<li>' + renderInline(raw) + '</li>');
          }
          i += 1;
        }
        out.push(ordered ? '<ol start="' + ordered[1] + '">' + items.join('') + '</ol>' : '<ul>' + items.join('') + '</ul>');
        continue;
      }

      const pLines = [];
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
        pLines.push(lines[i].trim());
        i += 1;
      }
      out.push('<p>' + renderInline(pLines.join(' ')) + '</p>');
    }

    return out.join('\n');
  }

  const api = { esc, renderMarkdown };
  if (typeof module === 'object') module.exports = api; else window.CSMarkdown = api;
})();
