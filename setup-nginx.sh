#!/bin/bash
# Nginx Configuration Setup for TextBlast Backend
# Run this on your production server (requires sudo)

set -e

DOMAIN="textblast-api.c8nnect.com"
BACKEND_PORT=5000

echo "🌐 Setting up Nginx for $DOMAIN"
echo "================================"

# Check if running as root
if [ "$EUID" -ne 0 ]; then 
    echo "Please run as root (sudo ./setup-nginx.sh)"
    exit 1
fi

# Install Nginx if not already installed
if ! command -v nginx &> /dev/null; then
    echo "📦 Installing Nginx..."
    apt update
    apt install -y nginx
fi

# Install Certbot if not already installed
if ! command -v certbot &> /dev/null; then
    echo "📦 Installing Certbot..."
    apt install -y certbot python3-certbot-nginx
fi

# Create Nginx configuration
echo "📝 Creating Nginx configuration..."
cat > /etc/nginx/sites-available/textblast-backend << 'EOF'
# TextBlast Backend API
server {
    listen 80;
    server_name textblast-api.c8nnect.com;

    # Redirect HTTP to HTTPS (will be enabled after SSL setup)
    # return 301 https://$server_name$request_uri;

    # Temporary HTTP configuration for SSL setup
    location / {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        
        # Timeouts
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }

    # Health check endpoint
    location /health {
        proxy_pass http://localhost:5000/health;
        access_log off;
    }

    # Increase client body size for file uploads
    client_max_body_size 10M;
}

# HTTPS configuration (will be added by Certbot)
EOF

# Enable the site
echo "🔗 Enabling Nginx site..."
ln -sf /etc/nginx/sites-available/textblast-backend /etc/nginx/sites-enabled/

# Remove default site if it exists
rm -f /etc/nginx/sites-enabled/default

# Test Nginx configuration
echo "🧪 Testing Nginx configuration..."
nginx -t

# Reload Nginx
echo "🔄 Reloading Nginx..."
systemctl reload nginx

echo ""
echo "✅ Nginx configured successfully!"
echo ""
echo "Next steps:"
echo ""
echo "1. Make sure your Docker container is running:"
echo "   docker ps | grep textblast-backend"
echo ""
echo "2. Test HTTP access:"
echo "   curl http://$DOMAIN/health"
echo ""
echo "3. Setup SSL certificate with Certbot:"
echo "   sudo certbot --nginx -d $DOMAIN"
echo ""
echo "4. After SSL setup, test HTTPS:"
echo "   curl https://$DOMAIN/health"
echo ""
echo "Certbot will:"
echo "  - Obtain SSL certificate from Let's Encrypt"
echo "  - Automatically configure HTTPS in Nginx"
echo "  - Set up automatic renewal"
echo ""
