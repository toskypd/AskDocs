'use client';

import { formatAnswer, type Inline } from '@docchat/sdk/format';
import { Fragment } from 'react';

/** Renders model output as text nodes only: bold, lists, line breaks and https links. Never raw HTML. */
export function AnswerText({ text }: { text: string }) {
  return (
    <div className="space-y-2 leading-relaxed">
      {formatAnswer(text).map((block, i) =>
        block.type === 'p' ? (
          <p key={i}>{renderInline(block.content)}</p>
        ) : block.type === 'ul' ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>{renderInline(item)}</li>
            ))}
          </ul>
        ) : (
          <ol key={i} className="list-decimal space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>{renderInline(item)}</li>
            ))}
          </ol>
        ),
      )}
    </div>
  );
}

function renderInline(tokens: Inline[]) {
  return tokens.map((t, i) => {
    switch (t.type) {
      case 'text':
        return <Fragment key={i}>{t.text}</Fragment>;
      case 'bold':
        return <strong key={i}>{t.text}</strong>;
      case 'br':
        return <br key={i} />;
      case 'cite':
        return (
          <sup
            key={i}
            className="mx-0.5 rounded bg-indigo-50 px-1 text-[0.7rem] font-semibold text-indigo-700"
          >
            {t.number}
          </sup>
        );
      case 'link':
        return (
          <a
            key={i}
            href={t.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-indigo-700 underline"
          >
            {t.text}
          </a>
        );
      default:
        return null;
    }
  });
}
