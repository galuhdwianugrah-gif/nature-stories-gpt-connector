
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";

function createServer() {
  const server = new McpServer({
    name: "Nature Stories GPT Connector",
    version: "1.0.0"
  });

  server.registerTool(
    "connector_status",
    {
      description: "Check the Nature Stories connector status.",
      inputSchema: {}
    },
    async () => ({
      content: [
        {
          type: "text",
          text: "Nature Stories GPT Connector is online and ready."
        }
      ]
    })
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response(
        "Nature Stories GPT Connector is running.",
        { status: 200 }
      );
    }

    return handler(request, env, ctx);
  }
};
