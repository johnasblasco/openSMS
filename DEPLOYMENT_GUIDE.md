# TextBlast Backend Deployment Guide 🚀

## Production URL
**Base URL:** `https://textblast-api.c8nnect.com`

---

## 📋 Pre-Deployment Checklist

### 1. **Environment Variables**

Create a `.env` file in production with these values:

```bash
# Server Configuration
PORT=5000
NODE_ENV=production
API_BASE_URL=https://textblast-api.c8nnect.com

# Database (Neon PostgreSQL)
DATABASE_URL=postgresql://username:password@host:5432/textblast_prod?sslmode=require

# JWT Configuration
JWT_SECRET=<GENERATE_STRONG_SECRET_KEY>
JWT_EXPIRES_IN=7d

# CORS Configuration
# Add your frontend domains (comma-separated)
CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph,https://www.textblast.ph

# Logging
LOG_LEVEL=info

# Rate Limiting (Optional)
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=100
```

#### 🔐 Generate JWT Secret:
```bash
# Generate a secure random string
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

---

### 2. **Database Setup**

The production database should be set up on Neon (or your PostgreSQL provider).

#### Run Migrations:
```bash
# Install dependencies
npm install

# Generate migrations (if needed)
npm run db:generate

# Push schema to database
npm run db:push

# Or run migrations manually
node migrate.mjs
```

#### Required Tables:
- ✅ users
- ✅ workspaces
- ✅ subscriptions
- ✅ campaigns
- ✅ contacts
- ✅ messages
- ✅ devices
- ✅ conversations
- ✅ leads
- ✅ **Gateway API Tables:**
  - jobs
  - simLimits
  - statusEvents
  - inboundMessages
  - deviceTokens
  - pairingCodes
  - idempotencyKeys

---

### 3. **Docker Deployment**

#### Pull from GitHub Container Registry:
```bash
# Pull the latest image
docker pull ghcr.io/c8nnect-dev/textblast-backend:latest

# Run the container
docker run -d \
  --name textblast-backend \
  -p 5000:5000 \
  --env-file .env \
  --restart unless-stopped \
  ghcr.io/c8nnect-dev/textblast-backend:latest
```

#### Using Docker Compose:
```yaml
version: '3.8'

services:
  backend:
    image: ghcr.io/c8nnect-dev/textblast-backend:latest
    container_name: textblast-backend
    ports:
      - "5000:5000"
    env_file:
      - .env
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:5000/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s
```

Start:
```bash
docker-compose up -d
```

---

### 4. **Nginx Reverse Proxy Configuration**

Configure Nginx to proxy requests to the backend:

```nginx
server {
    listen 80;
    server_name textblast-api.c8nnect.com;

    # Redirect HTTP to HTTPS
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name textblast-api.c8nnect.com;

    # SSL Certificates (Let's Encrypt)
    ssl_certificate /etc/letsencrypt/live/textblast-api.c8nnect.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/textblast-api.c8nnect.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    # Security Headers
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header Referrer-Policy "no-referrer-when-downgrade" always;

    # Increase client body size for file uploads
    client_max_body_size 10M;

    # Proxy to backend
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
}
```

Reload Nginx:
```bash
sudo nginx -t
sudo systemctl reload nginx
```

---

### 5. **SSL Certificate (Let's Encrypt)**

Install Certbot and obtain SSL certificate:

```bash
# Install Certbot
sudo apt update
sudo apt install certbot python3-certbot-nginx

# Obtain certificate
sudo certbot --nginx -d textblast-api.c8nnect.com

# Auto-renewal (should be automatic)
sudo certbot renew --dry-run
```

---

### 6. **Firewall Configuration**

```bash
# Allow HTTP, HTTPS, SSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 22/tcp

# Enable firewall
sudo ufw enable
```

---

## 🧪 Testing the Deployment

### 1. **Health Check**
```bash
curl https://textblast-api.c8nnect.com/health
```

Expected response:
```json
{
  "status": "ok",
  "timestamp": "2024-01-20T12:00:00.000Z"
}
```

### 2. **Test Gateway API**

#### Device Pairing:
```bash
curl -X POST https://textblast-api.c8nnect.com/api/v1/devices/exchange \
  -H "Content-Type: application/json" \
  -d '{
    "pairingCode": "ABC123",
    "deviceId": "test-device-001",
    "deviceName": "Test Phone",
    "phoneNumber": "+639171234567"
  }'
```

#### Check Device (with JWT token):
```bash
curl -X GET https://textblast-api.c8nnect.com/api/v1/devices/me \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

### 3. **Test Admin Endpoints**

#### Login:
```bash
curl -X POST https://textblast-api.c8nnect.com/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "admin@textblast.ph",
    "password": "admin123"
  }'
```

---

## 📊 Monitoring & Logs

### View Docker Logs:
```bash
# Real-time logs
docker logs -f textblast-backend

# Last 100 lines
docker logs --tail 100 textblast-backend

# Logs with timestamps
docker logs -t textblast-backend
```

### Container Health:
```bash
# Check container status
docker ps

# Check resource usage
docker stats textblast-backend

# Inspect container
docker inspect textblast-backend
```

---

## 🔄 Updates & Deployments

### Deploy New Version:
```bash
# Pull latest image
docker pull ghcr.io/c8nnect-dev/textblast-backend:latest

# Stop and remove old container
docker stop textblast-backend
docker rm textblast-backend

# Start new container
docker run -d \
  --name textblast-backend \
  -p 5000:5000 \
  --env-file .env \
  --restart unless-stopped \
  ghcr.io/c8nnect-dev/textblast-backend:latest
```

### Zero-Downtime Deployment (Blue-Green):
```bash
# Start new container on different port
docker run -d \
  --name textblast-backend-new \
  -p 5001:5000 \
  --env-file .env \
  ghcr.io/c8nnect-dev/textblast-backend:latest

# Test new container
curl http://localhost:5001/health

# Update Nginx to point to new container
# Edit /etc/nginx/sites-available/textblast-api
# Change proxy_pass to http://localhost:5001

# Reload Nginx
sudo nginx -t && sudo systemctl reload nginx

# Stop old container
docker stop textblast-backend
docker rm textblast-backend

# Rename new container
docker rename textblast-backend-new textblast-backend
```

---

## 🔐 Security Checklist

- ✅ Strong JWT secret (64+ random characters)
- ✅ SSL/TLS enabled (HTTPS)
- ✅ CORS properly configured
- ✅ Database connection uses SSL
- ✅ Environment variables secured (not in git)
- ✅ Firewall enabled
- ✅ Rate limiting configured
- ✅ Security headers in Nginx
- ✅ Regular backups enabled
- ✅ Log monitoring enabled

---

## 🗄️ Database Backup

### Automated Backup Script:
```bash
#!/bin/bash
# backup-db.sh

BACKUP_DIR="/var/backups/textblast"
DATE=$(date +%Y%m%d_%H%M%S)
DATABASE_URL="<YOUR_DATABASE_URL>"

mkdir -p $BACKUP_DIR

# Export database
pg_dump $DATABASE_URL > "$BACKUP_DIR/textblast_$DATE.sql"

# Compress
gzip "$BACKUP_DIR/textblast_$DATE.sql"

# Delete backups older than 30 days
find $BACKUP_DIR -name "*.sql.gz" -mtime +30 -delete

echo "Backup completed: textblast_$DATE.sql.gz"
```

Add to crontab:
```bash
# Daily backup at 2 AM
0 2 * * * /path/to/backup-db.sh
```

---

## 📞 Support & Troubleshooting

### Common Issues:

#### 1. **Container won't start**
```bash
# Check logs
docker logs textblast-backend

# Common causes:
# - Missing environment variables
# - Database connection failed
# - Port already in use
```

#### 2. **Database connection errors**
```bash
# Test database connection
docker exec textblast-backend node -e "
const { db } = require('./dist/db/index.js');
db.select().from('users').limit(1).then(() => console.log('✅ DB Connected'));
"
```

#### 3. **502 Bad Gateway**
```bash
# Check if container is running
docker ps

# Check Nginx logs
sudo tail -f /var/log/nginx/error.log

# Test backend directly
curl http://localhost:5000/health
```

---

## 📝 Environment-Specific URLs

| Environment | URL |
|-------------|-----|
| **Production** | https://textblast-api.c8nnect.com |
| Development | http://localhost:5000 |
| Staging (if needed) | https://staging-api.textblast.ph |

---

## ✅ Post-Deployment Verification

- [ ] Health endpoint responds
- [ ] Database migrations completed
- [ ] SSL certificate valid
- [ ] All Gateway API endpoints working
- [ ] Admin authentication working
- [ ] Device pairing working
- [ ] CORS configured correctly
- [ ] Logs are accessible
- [ ] Monitoring alerts configured
- [ ] Backup system running

---

## 🎉 Deployment Complete!

Your TextBlast backend is now live at:
**https://textblast-api.c8nnect.com**

For any issues, check:
1. Docker logs: `docker logs textblast-backend`
2. Nginx logs: `/var/log/nginx/error.log`
3. Database connectivity
4. Environment variables

**Need help?** Contact your DevOps team or check the troubleshooting section above.
