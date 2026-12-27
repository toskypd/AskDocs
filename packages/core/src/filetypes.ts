export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** How much of the start of a file the type check reads. */
export const SNIFF_BYTES = 64 * 1024;

export interface FileType {
  ext: 'pdf' | 'docx' | 'pptx' | 'html' | 'md' | 'txt' | 'png' | 'jpg';
  mimeType: string;
  /** Plain-text types are identified by extension and must also be valid UTF-8. */
  text: boolean;
}

const TYPES: Record<FileType['ext'], Omit<FileType, 'ext'>> = {
  pdf: { mimeType: 'application/pdf', text: false },
  docx: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: false },
  pptx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    text: false,
  },
  png: { mimeType: 'image/png', text: false },
  jpg: { mimeType: 'image/jpeg', text: false },
  html: { mimeType: 'text/html', text: true },
  md: { mimeType: 'text/markdown', text: true },
  txt: { mimeType: 'text/plain', text: true },
};

const type = (ext: FileType['ext']): FileType => ({ ext, ...TYPES[ext] });

function startsWith(head: Uint8Array, bytes: number[]): boolean {
  return bytes.every((b, i) => head[i] === b);
}

function contains(head: Uint8Array, ascii: string): boolean {
  return Buffer.from(head.buffer, head.byteOffset, head.byteLength).includes(ascii, 0, 'latin1');
}

function extensionOf(filename: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(filename);
  return m ? (m[1] as string).toLowerCase() : '';
}

/**
 * Decides the real type from the file's first bytes, not its name. Binary formats must match their
 * signature; text formats (no signature) are accepted by extension and checked for UTF-8 separately.
 */
export function detectFileType(head: Uint8Array, filename: string): FileType | null {
  const ext = extensionOf(filename);
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return type('pdf'); // %PDF-
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return type('png');
  if (startsWith(head, [0xff, 0xd8, 0xff])) return type('jpg');
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) {
    // Office files are ZIP archives; the entry names say which kind.
    if (contains(head, 'word/') || (ext === 'docx' && !contains(head, 'ppt/'))) return type('docx');
    if (contains(head, 'ppt/') || ext === 'pptx') return type('pptx');
    return null;
  }
  if (head.includes(0)) return null; // NUL bytes: binary, whatever the name says.
  if (ext === 'txt') return type('txt');
  if (ext === 'md' || ext === 'markdown') return type('md');
  if (ext === 'html' || ext === 'htm') return type('html');
  return null;
}

/** File name safe to store and show: no path, no control characters, limited length. */
export function cleanFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = [...base]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f; // drop control characters
    })
    .join('')
    .trim()
    .slice(0, 200);
  return cleaned || 'document';
}
