import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

export function MarkdownAnswer({
  content,
  placeholder = '暂无回答内容。'
}: {
  content: string;
  placeholder?: string;
}) {
  if (!content.trim()) {
    return <p className="conversation-answer-empty">{placeholder}</p>;
  }
  return (
    <div className="conversation-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} skipHtml>
        {content}
      </ReactMarkdown>
    </div>
  );
}
