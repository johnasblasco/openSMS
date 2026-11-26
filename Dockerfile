# Build stage
# Compile TypeScript on BuildKit's native platform. The output is JavaScript,
# so it is architecture independent; this avoids running npm/tsc under QEMU
# when the final image also targets arm64.
FROM --platform=$BUILDPLATFORM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install ALL dependencies (including dev dependencies for building)
RUN npm ci && npm cache clean --force

# Copy source code
COPY . .

# Build TypeScript
RUN npm run build

# Production stage
FROM node:20-alpine AS production

WORKDIR /app

# Install dumb-init for proper signal handling
RUN apk add --no-cache dumb-init

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Copy package files
COPY package*.json ./

# Install production dependencies only
RUN npm ci --only=production && npm cache clean --force

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# Copy necessary config files
COPY docs/connect*.html ./docs/
COPY drizzle.config.ts ./
COPY --chown=nodejs:nodejs migrate.mjs ./
COPY --chown=nodejs:nodejs scripts ./scripts
COPY --chown=nodejs:nodejs drizzle ./drizzle

# Set ownership
RUN chown -R nodejs:nodejs /app

# Switch to non-root user
USER nodejs

# Expose port
EXPOSE 5000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:5000/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]

# This image is deployed behind Coolify's private-network proxy. Override with
# an empty value for direct Docker access (as docker-compose.yml does).
ENV DEFAULT_COOLIFY_PROXY_HOST=coolify-proxy

# Migrate before opening the HTTP listener; a failure leaves the old rollout healthy.
CMD ["node", "scripts/start.mjs"]
