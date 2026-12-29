import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";

const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";

function createServer(env = {}) {
  const server = new McpServer({
    name: "Nature Stories GPT Connector",
    version: "1.1.0"
  });

  server.registerTool(
    "connector_status",
    { description: "Check connector health and configured integrations.", inputSchema: {} },
    async () => ({
      content: [{
        type: "text",
        text: JSON.stringify({
          service: "Nature Stories GPT Connector",
          status: "online",
          version: "1.1.0",
          youtubeDataApiConfigured: Boolean(env.YOUTUBE_API_KEY),
          youtubeAnalyticsOAuthConfigured: Boolean(env.YOUTUBE_ACCESS_TOKEN),
          note: "Public YouTube Data API tools require YOUTUBE_API_KEY. Private channel analytics and publishing require a valid OAuth access token with the appropriate YouTube scopes."
        }, null, 2)
      }]
    })
  );

  server.registerTool(
    "youtube_channel_overview",
    {
      description: "Get public YouTube channel details and subscriber/view/video totals. Supply a channel ID or handle such as @NatureStories.",
      inputSchema: {
        type: "object",
        properties: {
          channel: { type: "string", description: "YouTube channel ID or handle, e.g. @NatureStories" }
        },
        required: ["channel"]
      }
    },
    async ({ channel }) => {
      if (!env.YOUTUBE_API_KEY) {
        return { isError: true, content: [{ type: "text", text: "YouTube Data API is not configured. Add YOUTUBE_API_KEY as a Cloudflare Worker secret, then retry." }] };
      }
      const params = new URLSearchParams({ part: "snippet,statistics,contentDetails", key: env.YOUTUBE_API_KEY });
      if (channel.startsWith("@")) params.set("forHandle", channel.slice(1));
      else params.set("id", channel);
      const response = await fetch(`${YOUTUBE_API}/channels?${params}`);
      const data = await response.json();
      if (!response.ok) return { isError: true, content: [{ type: "text", text: JSON.stringify(data.error ?? data) }] };
      const item = data.items?.[0];
      if (!item) return { content: [{ type: "text", text: "Channel not found. Check the channel ID or handle." }] };
      return { content: [{ type: "text", text: JSON.stringify({
        channelId: item.id,
        title: item.snippet?.title,
        description: item.snippet?.description,
        customUrl: item.snippet?.customUrl,
        publishedAt: item.snippet?.publishedAt,
        country: item.snippet?.country,
        subscribers: item.statistics?.hiddenSubscriberCount ? "hidden" : Number(item.statistics?.subscriberCount ?? 0),
        totalViews: Number(item.statistics?.viewCount ?? 0),
        videoCount: Number(item.statistics?.videoCount ?? 0),
        uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads
      }, null, 2) }] };
    }
  );

  server.registerTool(
    "youtube_recent_videos",
    {
      description: "List recent public videos from a YouTube channel, including title, publication date, video ID, URL and public view/like/comment counts.",
      inputSchema: {
        type: "object",
        properties: {
          channel: { type: "string", description: "YouTube channel ID or handle, e.g. @NatureStories" },
          limit: { type: "integer", minimum: 1, maximum: 25, default: 10 }
        },
        required: ["channel"]
      }
    },
    async ({ channel, limit = 10 }) => {
      if (!env.YOUTUBE_API_KEY) {
        return { isError: true, content: [{ type: "text", text: "YouTube Data API is not configured. Add YOUTUBE_API_KEY as a Cloudflare Worker secret, then retry." }] };
      }
      const channelParams = new URLSearchParams({ part: "id", key: env.YOUTUBE_API_KEY });
      if (channel.startsWith("@")) channelParams.set("forHandle", channel.slice(1));
      else channelParams.set("id", channel);
      const channelResponse = await fetch(`${YOUTUBE_API}/channels?${channelParams}`);
      const channelData = await channelResponse.json();
      if (!channelResponse.ok) return { isError: true, content: [{ type: "text", text: JSON.stringify(channelData.error ?? channelData) }] };
      const channelId = channelData.items?.[0]?.id;
      if (!channelId) return { content: [{ type: "text", text: "Channel not found. Check the channel ID or handle." }] };
      const searchParams = new URLSearchParams({ part: "snippet", channelId, maxResults: String(Math.min(Math.max(limit, 1), 25)), order: "date", type: "video", key: env.YOUTUBE_API_KEY });
      const searchResponse = await fetch(`${YOUTUBE_API}/search?${searchParams}`);
      const searchData = await searchResponse.json();
      if (!searchResponse.ok) return { isError: true, content: [{ type: "text", text: JSON.stringify(searchData.error ?? searchData) }] };
      const ids = (searchData.items ?? []).map(v => v.id?.videoId).filter(Boolean);
      if (!ids.length) return { content: [{ type: "text", text: "No public videos found for this channel." }] };
      const statsParams = new URLSearchParams({ part: "snippet,statistics,contentDetails", id: ids.join(","), key: env.YOUTUBE_API_KEY });
      const statsResponse = await fetch(`${YOUTUBE_API}/videos?${statsParams}`);
      const statsData = await statsResponse.json();
      if (!statsResponse.ok) return { isError: true, content: [{ type: "text", text: JSON.stringify(statsData.error ?? statsData) }] };
      const videos = (statsData.items ?? []).map(v => ({
        videoId: v.id,
        title: v.snippet?.title,
        description: v.snippet?.description,
        publishedAt: v.snippet?.publishedAt,
        url: `https://www.youtube.com/watch?v=${v.id}`,
        duration: v.contentDetails?.duration,
        views: Number(v.statistics?.viewCount ?? 0),
        likes: Number(v.statistics?.likeCount ?? 0),
        comments: Number(v.statistics?.commentCount ?? 0)
      }));
      return { content: [{ type: "text", text: JSON.stringify(videos, null, 2) }] };
    }
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/") {
      return new Response("Nature Stories GPT Connector is running.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }
    return handler(request, env, ctx);
  }
};
