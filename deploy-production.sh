#!/bin/bash
# TextBlast Backend Production Deployment Script
# Run this on your production server

set -e  # Exit on any error

echo "🚀 TextBlast Backend Deployment"
echo "================================"

# Configuration
IMAGE_NAME="ghcr.io/c8nnect-dev/textblast-backend:latest"
CONTAINER_NAME="textblast-backend"
PORT=5000

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Check if .env file exists
if [ ! -f .env ]; then
    echo -e "${RED}❌ Error: .env file not found${NC}"
    echo ""
    echo "Please create .env file with the following variables:"
    echo ""
    cat << 'EOF'
PORT=5000
NODE_ENV=production
API_BASE_URL=https://textblast-api.c8nnect.com
DATABASE_URL=postgresql://user:password@host:5432/textblast_prod?sslmode=require
JWT_SECRET=<YOUR_64_CHAR_SECRET>
CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph
LOG_LEVEL=info
EOF
    echo ""
    echo "Generate JWT_SECRET with:"
    echo "  node -e \"console.log(require('crypto').randomBytes(64).toString('hex'))\""
    exit 1
fi

echo -e "${YELLOW}📦 Pulling latest Docker image...${NC}"
docker pull $IMAGE_NAME

echo -e "${YELLOW}🛑 Stopping existing container (if any)...${NC}"
docker stop $CONTAINER_NAME 2>/dev/null || true
docker rm $CONTAINER_NAME 2>/dev/null || true

echo -e "${YELLOW}🚀 Starting new container...${NC}"
docker run -d \
  --name $CONTAINER_NAME \
  -p $PORT:5000 \
  --env-file .env \
  --restart unless-stopped \
  $IMAGE_NAME

# Wait for container to start
echo -e "${YELLOW}⏳ Waiting for container to start...${NC}"
sleep 5

# Check if container is running
if docker ps | grep -q $CONTAINER_NAME; then
    echo -e "${GREEN}✅ Container started successfully!${NC}"
    
    # Test health endpoint
    echo -e "${YELLOW}🔍 Testing health endpoint...${NC}"
    sleep 3
    if curl -f http://localhost:$PORT/health &>/dev/null; then
        echo -e "${GREEN}✅ Health check passed!${NC}"
    else
        echo -e "${RED}❌ Health check failed${NC}"
        echo "Container logs:"
        docker logs $CONTAINER_NAME
        exit 1
    fi
else
    echo -e "${RED}❌ Container failed to start${NC}"
    docker logs $CONTAINER_NAME
    exit 1
fi

echo ""
echo -e "${GREEN}✅ Deployment complete!${NC}"
echo ""
echo "Container: $CONTAINER_NAME"
echo "Port: $PORT"
echo "Image: $IMAGE_NAME"
echo ""
echo "Useful commands:"
echo "  View logs:     docker logs -f $CONTAINER_NAME"
echo "  Stop:          docker stop $CONTAINER_NAME"
echo "  Restart:       docker restart $CONTAINER_NAME"
echo "  Shell access:  docker exec -it $CONTAINER_NAME sh"
echo ""
