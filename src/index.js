import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2/reports";
const REDIRECT_PATH = "/oauth/callback";
const TOKEN_KEY = "google:youtube:tokens";
const STATE_PREFIX = "oauth:state:";

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function callbackUri(request) {
  return new URL(REDIRECT_PATH, request.url).toString();
}

async function refreshGoogleToken(bindings, tokens) {
  if (!tokens?.refresh_token) throw new Error("Google OAuth is not connected. Visit /oauth/start first.");
  if (tokens.expiry_date && tokens.expiry_date > Date.now() + 60_000 && tokens.access_token) return tokens;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: bindings.GOOGLE_CLIENT_ID,
      client_secret: bindings.GOOGLE_CLIENT_SECRET,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token"
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Google token refresh failed.");
  const updated = {
    ...tokens,
    access_token: data.access_token,
    expiry_date: Date.now() + Number(data.expires_in || 3600) * 1000,
    scope: data.scope || tokens.scope
  };
  await bindings.OAUTH_KV.put(TOKEN_KEY, JSON.stringify(updated));
  return updated;
}

async function getGoogleAccessToken(bindings) {
  const stored = await bindings.OAUTH_KV.get(TOKEN_KEY);
  if (!stored) throw new Error("Google OAuth is not connected. Visit /oauth/start first.");
  const tokens = await refreshGoogleToken(bindings, JSON.parse(stored));
  return tokens.access_token;
}

function createServer() {
  const server = new McpServer({
    name: "Nature Stories GPT Connector",
    version: "1.2.0"
  });

  server.registerTool(
    "connector_status",
    { description: "Check connector health and configured integrations.", inputSchema: {} },
    async () => {
      const connected = Boolean(await env.OAUTH_KV.get(TOKEN_KEY));
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            service: "Nature Stories GPT Connector",
            status: "online",
            version: "1.2.0",
            youtubeDataApiConfigured: Boolean(env.YOUTUBE_API_KEY),
            googleOAuthConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.OAUTH_KV),
            googleOAuthConnected: connected,
            note: "Connect the Google account by visiting /oauth/start. Private YouTube Analytics requires the yt-analytics.readonly OAuth scope."
          }, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "youtube_channel_overview",
    {
      description: "Get public YouTube channel details and subscriber/view/video totals. Supply a channel ID or handle such as @NatureStories.",
      inputSchema: z.object({ channel: z.string().min(1).describe("YouTube channel ID or handle, e.g. @NatureStories") })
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
      inputSchema: z.object({ channel: z.string().min(1).describe("YouTube channel ID or handle, e.g. @NatureStories"), limit: z.number().int().min(1).max(25).default(10) })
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

  server.registerTool(
    "youtube_analytics_report",
    {
      description: "Read private YouTube Analytics for the connected channel over a date range. Requires Google OAuth with yt-analytics.readonly scope.",
      inputSchema: z.object({
        startDate: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
        endDate: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
        metrics: z.string().default("views,estimatedMinutesWatched,averageViewDuration,subscribersGained")
      })
    },
    async ({ startDate, endDate, metrics }) => {
      try {
        const accessToken = await getGoogleAccessToken(env);
        const params = new URLSearchParams({
          ids: "channel==MINE",
          startDate,
          endDate,
          metrics,
          dimensions: "day",
          sort: "day"
        });
        const response = await fetch(`${YOUTUBE_ANALYTICS_API}?${params}`, {
          headers: { authorization: `Bearer ${accessToken}` }
        });
        const data = await response.json();
        if (!response.ok) return { isError: true, content: [{ type: "text", text: JSON.stringify(data.error ?? data) }] };
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error.message }] };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  async fetch(request, bindings, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("Nature Stories GPT Connector is running.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }

    if (url.pathname === "/oauth/start") {
      if (!bindings.GOOGLE_CLIENT_ID || !bindings.GOOGLE_CLIENT_SECRET || !bindings.OAUTH_KV) {
        return json({ error: "Missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or OAUTH_KV binding." }, 500);
      }
      const state = crypto.randomUUID();
      await bindings.OAUTH_KV.put(`${STATE_PREFIX}${state}`, "pending", { expirationTtl: 600 });
      const params = new URLSearchParams({
        client_id: bindings.GOOGLE_CLIENT_ID,
        redirect_uri: callbackUri(request),
        response_type: "code",
        scope: "https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/yt-analytics.readonly",
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        state
      });
      return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302);
    }

    if (url.pathname === REDIRECT_PATH) {
      const error = url.searchParams.get("error");
      if (error) return json({ error, description: url.searchParams.get("error_description") }, 400);
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state) return json({ error: "Missing OAuth code or state." }, 400);
      const stateKey = `${STATE_PREFIX}${state}`;
      const validState = await bindings.OAUTH_KV.get(stateKey);
      if (!validState) return json({ error: "OAuth state is invalid or expired. Start again at /oauth/start." }, 400);
      await bindings.OAUTH_KV.delete(stateKey);

      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: bindings.GOOGLE_CLIENT_ID,
          client_secret: bindings.GOOGLE_CLIENT_SECRET,
          redirect_uri: callbackUri(request),
          grant_type: "authorization_code"
        })
      });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok) return json({ error: "Google token exchange failed.", details: tokenData.error_description || tokenData.error }, 400);

      const previous = await bindings.OAUTH_KV.get(TOKEN_KEY, "json");
      const storedTokens = {
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token || previous?.refresh_token,
        expiry_date: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
        scope: tokenData.scope,
        token_type: tokenData.token_type
      };
      await bindings.OAUTH_KV.put(TOKEN_KEY, JSON.stringify(storedTokens));
      return new Response("Google authorization successful. You may close this page and return to Nature Stories GPT Connector.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
      });
    }

    if (url.pathname === "/oauth/status") {
      const tokens = await bindings.OAUTH_KV.get(TOKEN_KEY, "json");
      return json({
        configured: Boolean(bindings.GOOGLE_CLIENT_ID && bindings.GOOGLE_CLIENT_SECRET && bindings.OAUTH_KV),
        connected: Boolean(tokens?.refresh_token || tokens?.access_token),
        scopes: tokens?.scope || null
      });
    }

    return handler(request, bindings, ctx);
  }
};
