import { formatAnswer, type Inline } from '@askdocs/sdk/format';

/** Builds DOM for an answer from text nodes only. Model output is never parsed as HTML. */
export function renderAnswer(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const block of formatAnswer(text)) {
    if (block.type === 'p') {
      const p = document.createElement('p');
      appendInline(p, block.content);
      frag.append(p);
    } else {
      const list = document.createElement(block.type);
      for (const item of block.items) {
        const li = document.createElement('li');
        appendInline(li, item);
        list.append(li);
      }
      frag.append(list);
    }
  }
  return frag;
}

function appendInline(parent: HTMLElement, tokens: Inline[]) {
  tokens.forEach((t, i) => {
    if (t.type === 'text') parent.append(document.createTextNode(t.text));
    else if (t.type === 'br') parent.append(document.createElement('br'));
    else if (t.type === 'bold') {
      const b = document.createElement('strong');
      b.textContent = t.text;
      parent.append(b);
    } else if (t.type === 'cite') {
      const s = document.createElement('span');
      s.className = 'cite';
      // A run of citations reads "¹,²", not "¹²".
      s.textContent = tokens[i - 1]?.type === 'cite' ? `,${t.number}` : String(t.number);
      parent.append(s);
    } else if (t.type === 'link' && t.href.startsWith('https:')) {
      const a = document.createElement('a');
      a.href = t.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      a.textContent = t.text;
      parent.append(a);
    }
  });
}
