
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("Nature Stories GPT Connector")


@mcp.tool()
def connector_status() -> str:
    """Check whether the Nature Stories connector is running."""
    return (
        "Nature Stories GPT Connector is running. "
        "YouTube API integration is the next step."
    )


if __name__ == "__main__":
    mcp.run(transport="stdio")
