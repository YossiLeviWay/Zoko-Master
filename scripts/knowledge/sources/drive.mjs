// The directorate's shared Drive folder for principals: every readable document, folder by folder.
// The folder is public; files are read the way any visitor's browser would, with no account.
import { unzipSync, strFromU8 } from 'fflate';
import { decode, passagesFor } from '../lib.mjs';

export const name = 'drive';
const ROOT = '1-qrq5zqAzQIHNioklhwxuSasFpuNVc17';
// Last year's material would be quoted as if it were this year's rule.
const SKIP_FOLDERS = [/חומרים קודמים/u, /^תשפ"ו/u];
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_FILES = 1500;

function entries(html) {
  return [...html.matchAll(/<div class="flip-entry" id="entry-([^"]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/gu)]
    .map(match => ({ id: match[1], href: decode(match[2]), title: decode(match[3]).trim() }));
}

async function walk(get, folderId, path, out, failed, depth = 0) {
  if (depth > 6 || out.length >= MAX_FILES) return;
  let rows;
  try { rows = entries(await get(`https://drive.google.com/embeddedfolderview?id=${folderId}#list`)); } catch (error) { failed.push({ url: `folder ${path.join('/')}`, reason: String(error.message).slice(0, 80) }); return; }
  for (const row of rows) {
    if (row.href.includes('/drive/folders/')) {
      if (SKIP_FOLDERS.some(rule => rule.test(row.title))) continue;
      await walk(get, row.id, [...path, row.title], out, failed, depth + 1);
    } else out.push({ ...row, path });
  }
}

const xmlText = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gu'))].map(match => decode(match[1].replace(/<[^>]+>/gu, '')));

function officeText(bytes) {
  const files = unzipSync(bytes, { filter: file => /^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/sharedStrings\.xml)$/u.test(file.name) });
  const names = Object.keys(files).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!names.length) return '';
  return names.map(file => {
    const xml = strFromU8(files[file]);
    if (file.startsWith('word/')) return xml.split(/<\/w:p>/u).map(par => xmlText(par, 'w:t').join('')).filter(Boolean).join('\n');
    if (file.startsWith('ppt/')) return xml.split(/<\/a:p>/u).map(par => xmlText(par, 'a:t').join('')).filter(Boolean).join('\n');
    return xmlText(xml, 't').join('\n');
  }).join('\n');
}

async function pdfText(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= Math.min(pdf.numPages, 300); number += 1) {
    const content = await (await pdf.getPage(number)).getTextContent();
    let line = '';
    const lines = [];
    for (const item of content.items) { line += item.str; if (item.hasEOL) { lines.push(line); line = ''; } }
    if (line) lines.push(line);
    pages.push(lines.map(text => text.trim()).filter(Boolean).join('\n'));
  }
  await pdf.destroy();
  return pages.join('\n');
}

async function readFile(get, file) {
  const doc = file.href.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([^/]+)/u);
  if (doc) {
    const url = doc[1] === 'document' ? `https://docs.google.com/document/d/${doc[2]}/export?format=txt`
      : doc[1] === 'spreadsheets' ? `https://docs.google.com/spreadsheets/d/${doc[2]}/export?format=csv`
        : `https://docs.google.com/presentation/d/${doc[2]}/export/txt`;
    return { text: await get(url), kind: doc[1] };
  }
  const bytes = await get(`https://drive.usercontent.google.com/download?id=${file.id}&export=download&confirm=t`, { binary: true });
  if (bytes.length > MAX_BYTES) return { text: '', kind: 'גדול מדי' };
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { text: await pdfText(bytes), kind: 'pdf' };
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { text: officeText(new Uint8Array(bytes)), kind: 'office' };
  return { text: '', kind: 'סוג לא נתמך (תמונה, וידאו או קובץ ישן)' };
}

// Text extracted from documents arrives as loose lines: paragraphs are rebuilt and grouped into passage-sized parts.
function parts(text) {
  const lines = text.replace(/\r/gu, '').split('\n').map(line => line.replace(/[ \t\u00a0]+/gu, ' ').trim()).filter(line => line.length > 1);
  const out = [];
  let current = '';
  for (const line of lines) {
    if (current.length + line.length > 1100) { out.push(current); current = ''; }
    current += (current ? '\n' : '') + line;
  }
  if (current) out.push(current);
  return out.filter(item => item.length >= 40).map(item => ({ section: '', text: item }));
}

export async function collect({ get, log }) {
  const files = [];
  const failed = [];
  await walk(get, ROOT, [], files, failed);
  const passages = [];
  const kinds = {};
  for (const file of files) {
    try {
      const { text, kind } = await readFile(get, file);
      kinds[kind] = (kinds[kind] || 0) + 1;
      // A scanned document has pages but almost no letters.
      const readable = (text.match(/[֐-׿A-Za-z]/gu) || []).length;
      if (readable < 80) { failed.push({ url: file.title, folder: file.path.join(' / '), reason: text ? 'סרוק או כמעט ריק' : kind }); continue; }
      const url = file.href.startsWith('http') ? file.href.split('?')[0] : `https://drive.google.com/file/d/${file.id}/view`;
      passages.push(...passagesFor({ source: name, key: file.id, url, title: file.title.replace(/\.(pdf|docx?|pptx?|xlsx?)$/iu, ''), ref: file.path.join(' / '), parts: parts(text) }));
    } catch (error) {
      failed.push({ url: file.title, folder: file.path.join(' / '), reason: String(error.message || error).slice(0, 100) });
    }
  }
  log(`${name}: ${files.length} קבצים (${Object.entries(kinds).map(([kind, count]) => `${kind} ${count}`).join(', ')}), ${passages.length} קטעים, ${failed.length} לא נקראו`);
  return { documents: files.length, passages, failed };
}
