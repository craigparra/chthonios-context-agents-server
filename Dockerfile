# Chthonios Context Agents Server. Configuration and secrets are supplied at run time (docs/container.md).
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
# The toolkit, packed from a local build until a version with the corpus tools is published.
COPY vendor ./vendor
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY LICENSE VERSION ./
COPY src ./src
USER node
ENV NODE_ENV=production AGENT_HOST=0.0.0.0 CHTHONIOS_AGENT_PROFILES=/config/profiles.json CHTHONIOS_MCP_CONFIG=/config/kit-mcp.json
EXPOSE 19101
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:19101/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/live/server.ts", "/config/assignment.json"]
