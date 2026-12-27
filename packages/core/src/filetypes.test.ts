import { describe, expect, it } from 'vitest';
import { cleanFilename, detectFileType } from './filetypes.ts';

const bytes = (...b: number[]) => new Uint8Array(b);
const ascii = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));

describe('detectFileType', () => {
  it('detects binary types by signature, not name', () => {
    expect(detectFileType(ascii('%PDF-1.7 ...'), 'whatever.txt')?.ext).toBe('pdf');
    expect(detectFileType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'x.jpg')?.ext).toBe('png');
    expect(detectFileType(bytes(0xff, 0xd8, 0xff, 0xe0), 'photo')?.ext).toBe('jpg');
  });

  it('tells Word from PowerPoint inside the ZIP', () => {
    expect(
      detectFileType(ascii('PK\x03\x04....[Content_Types].xml....word/document.xml'), 'a.pptx')?.ext,
    ).toBe('docx');
    expect(detectFileType(ascii('PK\x03\x04....ppt/slides/slide1.xml'), 'a')?.ext).toBe('pptx');
    expect(detectFileType(ascii('PK\x03\x04....random.zip.content'), 'archive.zip')).toBeNull();
  });

  it('rejects a binary file renamed to .pdf or .txt', () => {
    expect(detectFileType(bytes(0x4d, 0x5a, 0x90, 0x00), 'invoice.pdf')).toBeNull();
    expect(detectFileType(bytes(0x4d, 0x5a, 0x90, 0x00), 'notes.txt')).toBeNull();
  });

  it('accepts text types by extension', () => {
    expect(detectFileType(ascii('# Title'), 'README.md')?.ext).toBe('md');
    expect(detectFileType(ascii('<h1>x</h1>'), 'page.HTML')?.ext).toBe('html');
    expect(detectFileType(ascii('hello'), 'a.txt')?.mimeType).toBe('text/plain');
    expect(detectFileType(ascii('hello'), 'script.js')).toBeNull();
  });
});

describe('cleanFilename', () => {
  it('removes paths and control characters', () => {
    expect(cleanFilename('../../etc/passwd')).toBe('passwd');
    expect(cleanFilename('C:\\Users\\me\\Report.pdf')).toBe('Report.pdf');
    expect(cleanFilename('a\u0000b\nc.pdf')).toBe('abc.pdf');
    expect(cleanFilename('')).toBe('document');
  });
});
