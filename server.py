
import os
from mcp.server.fastmcp import FastMCP

mcp = FastMCP(
    "Nature Stories GPT Connector",
    stateless_http=True,
    json_response=True,
    streamable_http_path="/mcp"
)


@mcp.tool()
def connector_status() -> str:
    """Check the Nature Stories connector status."""
    return "Nature Stories GPT Connector is online and ready."


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 10000))
    mcp.settings.host = "0.0.0.0"
    mcp.settings.port = port
    mcp.run(transport="streamable-http")
