import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { createChatMarkdownComponents } from "@/components/shared/chat-markdown-components";

const markdownComponents = createChatMarkdownComponents({
  paragraph: {
    fontSize: "16px",
    lineHeight: "24px",
    color: "inherit",
  },
  h1: {
    fontSize: "xl",
    lineHeight: "1.4",
    color: "inherit",
  },
  h2: {
    fontSize: "lg",
    lineHeight: "1.4",
    color: "inherit",
  },
  h3: {
    fontSize: "md",
    lineHeight: "1.4",
    color: "inherit",
  },
  list: {
    lineHeight: "24px",
    color: "inherit",
  },
  inlineColor: "inherit",
  code: {
    bg: "blackAlpha.100",
    fontSize: "sm",
    color: "inherit",
  },
  pre: {
    bg: "blackAlpha.100",
    borderRadius: "md",
    fontSize: "sm",
  },
  table: {
    fontSize: "sm",
    headBg: "blackAlpha.100",
    color: "inherit",
  },
  borderColor: "border.overlay",
});

export default function ChatMessageMarkdown({
  text,
  isUser,
}: {
  text: string;
  isUser: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={isUser ? undefined : markdownComponents}
    >
      {text}
    </ReactMarkdown>
  );
}
