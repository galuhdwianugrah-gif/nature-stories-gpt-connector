# Nature Stories GPT Connector

A Cloudflare Worker MCP server for the Nature Stories YouTube channel.

## MCP endpoint

After deployment, connect an MCP client to:

`https://<your-worker-domain>/mcp`

## Tools currently included

- `connector_status` — checks the connector and whether the YouTube API key is configured.
- `youtube_channel_overview` — retrieves public channel metadata and aggregate statistics.
- `youtube_recent_videos` — lists recent public videos and their public statistics.

## Configure YouTube Data API

1. Create or select a Google Cloud project.
2. Enable **YouTube Data API v3**.
3. Create an API key.
4. In Cloudflare Dashboard, open **Workers & Pages → nature-stories-gpt-connector → Settings → Variables and Secrets**.
5. Add `YOUTUBE_API_KEY` as an encrypted secret. Do not commit API keys to GitHub.
6. Deploy the Worker again if your Git integration does not deploy automatically.

The public channel tools use the YouTube Data API. Private YouTube Analytics, reading/managing comments, and uploading or publishing videos are not implemented yet. Those require Google OAuth consent and the relevant scopes; an API key alone cannot authorize private channel actions.

## Development

```bash
npm install
npm run dev
npm run deploy
```

The Worker uses the Cloudflare Agents MCP SDK and Node.js compatibility. The MCP handler serves Streamable HTTP at `/mcp`.
