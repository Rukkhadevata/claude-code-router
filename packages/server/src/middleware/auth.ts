import { FastifyRequest, FastifyReply } from "fastify";

/**
 * Check if an origin matches a pattern (supporting wildcards like chrome-extension://*)
 */
const isOriginAllowed = (origin: string, pattern: string): boolean => {
  // Exact match
  if (origin === pattern) {
    return true;
  }

  // Wildcard pattern: chrome-extension://*
  if (pattern === "chrome-extension://*") {
    return origin.startsWith("chrome-extension://");
  }

  // Pattern ending with /* (e.g., http://localhost:* or http://*.example.com)
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1);
    return origin.startsWith(prefix);
  }

  return false;
};

/**
 * Get the effective port from config or environment variable
 */
const getEffectivePort = (config: any): number => {
  // Check environment variable first
  if (process.env.SERVICE_PORT) {
    return parseInt(process.env.SERVICE_PORT);
  }
  // Fall back to config value
  return config.PORT || 3456;
};

/**
 * Get allowed origins from config or environment variable
 */
const getAllowedOrigins = (config: any): string[] => {
  // Check config.corsOrigins first
  const corsOrigins = config.CORS_ORIGINS || config.corsOrigins || [];
  if (Array.isArray(corsOrigins) && corsOrigins.length > 0) {
    return corsOrigins;
  }

  // Check environment variable (comma-separated)
  const envOrigins = process.env.ANTHROPIC_CORS_ORIGINS || process.env.CORS_ORIGINS;
  if (envOrigins) {
    return envOrigins.split(",").map(o => o.trim()).filter(o => o);
  }

  // Default: allow localhost
  const port = getEffectivePort(config);
  return [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ];
};

export const apiKeyAuth =
  (config: any) =>
  async (req: FastifyRequest, reply: FastifyReply, done: () => void) => {
    // Public endpoints that don't require authentication
    const publicPaths = ["/", "/health"];
    if (publicPaths.includes(req.url) || req.url.startsWith("/ui")) {
      return done();
    }

    // Check if Providers is empty or not configured
    const providers = config.Providers || config.providers || [];
    if (!providers || providers.length === 0) {
      // No providers configured, skip authentication
      // But still enforce CORS if configured
      const allowedOrigins = getAllowedOrigins(config);
      const origin = req.headers.origin;

      if (origin) {
        const isAllowed = allowedOrigins.some(pattern => isOriginAllowed(origin, pattern));
        if (!isAllowed) {
          reply.status(403).send("CORS not allowed for this origin");
          return;
        }

        // Set appropriate CORS header
        if (allowedOrigins.includes(origin)) {
          reply.header('Access-Control-Allow-Origin', origin);
        } else {
          // For wildcard patterns, we can't set Access-Control-Allow-Origin to a wildcard
          // The browser will still allow the request if the origin matches
          reply.header('Access-Control-Allow-Origin', origin);
        }
      }

      return done();
    }

    const apiKey = config.APIKEY;
    if (!apiKey) {
      // If no API key is set, enable CORS based on allowed origins
      const allowedOrigins = getAllowedOrigins(config);
      const origin = req.headers.origin;

      if (origin) {
        const isAllowed = allowedOrigins.some(pattern => isOriginAllowed(origin, pattern));
        if (!isAllowed) {
          reply.status(403).send("CORS not allowed for this origin");
          return;
        }

        reply.header('Access-Control-Allow-Origin', origin);
      } else {
        // No origin header, set default allowed origins
        allowedOrigins.forEach(o => {
          if (o.startsWith("http://127.0.0.1") || o.startsWith("http://localhost")) {
            reply.header('Access-Control-Allow-Origin', o);
          }
        });
      }
      return done();
    }

    const authHeaderValue =
      req.headers.authorization || req.headers["x-api-key"];
    const authKey: string = Array.isArray(authHeaderValue)
      ? authHeaderValue[0]
      : authHeaderValue || "";
    if (!authKey) {
      reply.status(401).send("APIKEY is missing");
      return;
    }
    let token = "";
    if (authKey.startsWith("Bearer")) {
      token = authKey.split(" ")[1];
    } else {
      token = authKey;
    }

    if (token !== apiKey) {
      reply.status(401).send("Invalid API key");
      return;
    }

    done();
  };
