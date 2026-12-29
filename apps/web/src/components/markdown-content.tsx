'use client';

import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './code-block';

export function MarkdownContent({
  content,
  projectId,
}: {
  content: string;
  projectId?: string | null;
}) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
          code: ({
            className,
            children,
          }: {
            className?: string;
            children?: React.ReactNode;
          }) => {
            const text = String(children ?? '').replace(/\n$/, '');
            const match = /language-([\w-]+)/.exec(className ?? '');
            const isBlock = Boolean(match) || text.includes('\n');
            if (!isBlock) return <code>{children}</code>;
            return (
              <CodeBlock
                code={text}
                language={match?.[1] ?? 'text'}
                projectId={projectId}
              />
            );
          },
          a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
