// Evidence IDs remain in structured data for validation, never in chat prose.
export function zokiDisplayText(text, sources = []) {
  let result = String(text || '').replace(/[（([]\s*(?:מקור(?:ות)?|sources?)\s*:[^\])）]*[\])）]/giu, '');
  for (const source of sources) {
    const id = typeof source === 'string' ? source : source.id;
    if (typeof id === 'string' && id.includes('/')) result = result.split(id).join('');
  }
  return result
    .replace(/\busers\/[\w-]+/gu, '')
    .replace(/[（([]\s*[.\s]*[\])）]/gu, '')
    .replace(/(?:מקור(?:ות)?|sources?)\s*:\s*(?=[.,;!?]|$)/gimu, '')
    .replace(/[ \t]+([.,;!?])/gu, '$1')
    .replace(/([.,;!?])\s*\./gu, '$1')
    .replace(/[ \t]{2,}/gu, ' ')
    .trim();
}

export function zokiInline(text) {
  const parts = [];
  const pattern = /\*\*(.+?)\*\*/gu;
  let cursor = 0;
  for (const match of String(text || '').matchAll(pattern)) {
    if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index) });
    parts.push({ strong: match[1] });
    cursor = match.index + match[0].length;
  }
  if (cursor < String(text || '').length) parts.push({ text: String(text).slice(cursor) });
  return parts.filter(part => part.strong || part.text);
}

export function zokiBlocks(text, sources) {
  const clean = zokiDisplayText(text, sources);
  if (!clean) return [];
  // A list often follows its opening line with no blank line between them, so each run of lines is its own block.
  return clean.split(/\n{2,}/u).flatMap(block => {
    const blocks = [];
    for (const line of block.split('\n').map(item => item.trim()).filter(Boolean)) {
      const item = line.match(/^[-*•]\s+(.*)$/u);
      const last = blocks.at(-1);
      if (item) {
        if (last?.type === 'list') last.items.push(item[1]); else blocks.push({ type: 'list', items: [item[1]] });
      } else if (last?.type === 'p') last.text += `\n${line}`;
      else blocks.push({ type: 'p', text: line });
    }
    return blocks;
  });
}
