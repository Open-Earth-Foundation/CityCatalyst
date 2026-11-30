import { expect, it } from "@jest/globals";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { ChatMessageList } from "@/components/ChatBot/ChatMessageList";

it("renders the greeting immediately and preserves Markdown in conversation messages", async () => {
  const greeting = "Welcome to Clima.";
  const firstOpen = renderToStaticMarkup(
    <ChakraProvider value={defaultSystem}>
      <ChatMessageList
        greeting={greeting}
        messages={[{ role: "assistant", text: greeting }]}
      />
    </ChakraProvider>,
  );
  expect(firstOpen).toMatch(/<p[^>]*>Welcome to Clima\.<\/p>/);

  const stream = await renderToReadableStream(
    <ChakraProvider value={defaultSystem}>
      <ChatMessageList
        greeting={greeting}
        messages={[
          { role: "assistant", text: greeting },
          { role: "user", text: "**transport**" },
          { role: "assistant", text: "~~obsolete~~" },
        ]}
      />
    </ChakraProvider>,
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(html).toContain(greeting);
  expect(html).toMatch(/<strong[^>]*>transport<\/strong>/);
  expect(html).toContain("<del>obsolete</del>");
});
