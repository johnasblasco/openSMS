# Production Deployment - Step-by-Step Guide 🚀

## Prerequisites Checklist

Before you begin, ensure you have:

- [ ] Production server with Ubuntu/Debian Linux
- [ ] SSH access to the server (root or sudo privileges)
- [ ] Docker installed on the server
- [ ] Domain DNS configured: `textblast-api.c8nnect.com` → Server IP
- [ ] Neon PostgreSQL database created
- [ ] Database connection string ready

---

## Step 1: Verify GitHub Actions Build ✅

Check if the Docker image is ready:

1. Go to: https://github.com/c8nnect-dev/Textblast-Backend/actions
2. Check the latest "Build and Push Docker Image to GHCR" workflow
3. Ensure it shows ✅ Success (green checkmark)

**If it's still failing, wait for the latest commit to finish building.**

---

## Step 2: Prepare Production Server 🖥️

### SSH into your server:
```bash
ssh user@your-server-ip
# or
ssh user@textblast-api.c8nnect.com
```

### Install Docker (if not installed):
```bash
# Update packages
sudo apt update

# Install Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh

# Add your user to docker group (optional, avoids sudo)
sudo usermod -aG docker $USER

# Verify Docker is running
docker --version
docker ps
```

### Create deployment directory:
```bash
mkdir -p ~/textblast-backend
cd ~/textblast-backend
```

---

## Step 3: Create Environment File 📝

### Generate JWT Secret:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Copy the output (64 character string).

### Create .env file:
```bash
cat > .env << 'EOF'
PORT=5000
NODE_ENV=production
API_BASE_URL=https://textblast-api.c8nnect.com

# Replace with your actual Neon database URL
DATABASE_URL=postgresql://username:password@ep-xxx-xxx.region.aws.neon.tech:5432/textblast_prod?sslmode=require

# Replace with the JWT secret you generated above
JWT_SECRET=YOUR_64_CHARACTER_SECRET_HERE

# Add your frontend domains
CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph

LOG_LEVEL=info
EOF
```

### Edit the .env file with actual values:
```bash
nano .env
# or
vim .env
```

**Replace:**
- `DATABASE_URL` with your Neon connection string
- `JWT_SECRET` with the generated secret
- `CORS_ORIGIN` with your actual frontend domains

---

## Step 4: Download Deployment Scripts 📥

### Option A: Clone the repository:
```bash
git clone https://github.com/c8nnect-dev/Textblast-Backend.git temp
cp temp/deploy-production.sh .
cp temp/setup-nginx.sh .
rm -rf temp
chmod +x deploy-production.sh setup-nginx.sh
```

### Option B: Create scripts manually:
```bash
# Upload the scripts from your local machine
scp deploy-production.sh user@server:~/textblast-backend/
scp setup-nginx.sh user@server:~/textblast-backend/
```

---

## Step 5: Deploy the Backend 🚀

Run the deployment script:
```bash
./deploy-production.sh
```

**Expected output:**
```
🚀 TextBlast Backend Deployment
================================
📦 Pulling latest Docker image...
🛑 Stopping existing container (if any)...
🚀 Starting new container...
⏳ Waiting for container to start...
✅ Container started successfully!
🔍 Testing health endpoint...
✅ Health check passed!

✅ Deployment complete!
```

### Verify the container is running:
```bash
docker ps

# Should show:
# CONTAINER ID   IMAGE                                        STATUS
# abc123...      ghcr.io/c8nnect-dev/textblast-backend:latest Up 10 seconds
```

### Test the API locally:
```bash
curl http://localhost:5000/health

# Expected response:
# {"status":"ok","timestamp":"2024-01-20T..."}
```

---

## Step 6: Setup Nginx Reverse Proxy 🌐

Run the Nginx setup script:
```bash
sudo ./setup-nginx.sh
```

This will:
- Install Nginx (if not installed)
- Create Nginx configuration for your domain
- Enable the site
- Reload Nginx

### Test HTTP access:
```bash
curl http://textblast-api.c8nnect.com/health
```

---

## Step 7: Setup SSL Certificate 🔒

Use Certbot to get a free SSL certificate from Let's Encrypt:

```bash
sudo certbot --nginx -d textblast-api.c8nnect.com
```

**Follow the prompts:**
1. Enter your email address
2. Agree to Terms of Service
3. Choose whether to redirect HTTP to HTTPS (recommended: Yes)

**Certbot will automatically:**
- Obtain SSL certificate
- Configure HTTPS in Nginx
- Set up automatic renewal (certificates renew every 90 days)

### Verify SSL is working:
```bash
curl https://textblast-api.c8nnect.com/health
```

---

## Step 8: Run Database Migration 📊

### Option A: Run migration from Docker container:
```bash
docker exec textblast-backend npm run db:push
```

### Option B: Manual migration:
```bash
# Enter the container
docker exec -it textblast-backend sh

# Run migration
npm run db:push

# Exit container
exit
```

---

## Step 9: Final Testing 🧪

### Test all endpoints:

#### 1. Health Check:
```bash
curl https://textblast-api.c8nnect.com/health
```

#### 2. API Version:
```bash
curl https://textblast-api.c8nnect.com/api/v1/devices/me
# Should return 401 (unauthorized) - this is correct
```

#### 3. Device Exchange (Gateway API):
```bash
curl -X POST https://textblast-api.c8nnect.com/api/v1/devices/exchange \
  -H "Content-Type: application/json" \
  -d '{
    "pairingCode": "TEST123",
    "deviceId": "test-device-001",
    "deviceName": "Test Phone",
    "phoneNumber": "+639171234567"
  }'
# Should return error if pairing code doesn't exist
```

---

## Step 10: Setup Monitoring & Logs 📊

### View real-time logs:
```bash
docker logs -f textblast-backend
```

### View last 100 lines:
```bash
docker logs --tail 100 textblast-backend
```

### Check container resource usage:
```bash
docker stats textblast-backend
```

### Setup log rotation (optional):
```bash
sudo nano /etc/docker/daemon.json
```

Add:
```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
```

Restart Docker:
```bash
sudo systemctl restart docker
```

---

## Step 11: Configure Firewall 🛡️

```bash
# Allow HTTP, HTTPS, SSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 22/tcp

# Enable firewall
sudo ufw enable

# Check status
sudo ufw status
```

---

## Deployment Complete! ✅

Your TextBlast backend is now live at:
**https://textblast-api.c8nnect.com**

---

## Useful Commands

### Container Management:
```bash
# View logs
docker logs -f textblast-backend

# Stop container
docker stop textblast-backend

# Start container
docker start textblast-backend

# Restart container
docker restart textblast-backend

# Remove container
docker stop textblast-backend && docker rm textblast-backend

# Shell access
docker exec -it textblast-backend sh
```

### Nginx Management:
```bash
# Test config
sudo nginx -t

# Reload config
sudo systemctl reload nginx

# Restart Nginx
sudo systemctl restart nginx

# View error logs
sudo tail -f /var/log/nginx/error.log

# View access logs
sudo tail -f /var/log/nginx/access.log
```

### SSL Certificate:
```bash
# Test renewal
sudo certbot renew --dry-run

# Force renewal
sudo certbot renew --force-renewal

# List certificates
sudo certbot certificates
```

---

## Updating to New Versions

When you push new code and GitHub Actions builds a new image:

```bash
cd ~/textblast-backend
./deploy-production.sh
```

The script will:
1. Pull the latest image
2. Stop the old container
3. Start a new container
4. Verify health check

**Zero-downtime deployment:** See DEPLOYMENT_GUIDE.md for blue-green deployment strategy.

---

## Troubleshooting

### Container won't start:
```bash
docker logs textblast-backend
```

### Database connection issues:
```bash
# Test database connection
docker exec textblast-backend node -e "
const { db } = require('./dist/db/index.js');
console.log('Testing DB...');
"
```

### 502 Bad Gateway:
```bash
# Check if container is running
docker ps | grep textblast

# Check Nginx logs
sudo tail -f /var/log/nginx/error.log

# Test backend directly
curl http://localhost:5000/health
```

### SSL issues:
```bash
# Check certificate
sudo certbot certificates

# Renew manually
sudo certbot renew --force-renewal

# Check Nginx HTTPS config
sudo nano /etc/nginx/sites-available/textblast-backend
```

---

## Backup Strategy

### Database Backup:
```bash
# Create backup script
cat > ~/backup-db.sh << 'EOF'
#!/bin/bash
BACKUP_DIR="/var/backups/textblast"
DATE=$(date +%Y%m%d_%H%M%S)
mkdir -p $BACKUP_DIR
pg_dump $DATABASE_URL > "$BACKUP_DIR/textblast_$DATE.sql"
gzip "$BACKUP_DIR/textblast_$DATE.sql"
find $BACKUP_DIR -name "*.sql.gz" -mtime +30 -delete
echo "Backup completed: textblast_$DATE.sql.gz"
EOF

chmod +x ~/backup-db.sh

# Test backup
./backup-db.sh

# Add to crontab (daily at 2 AM)
crontab -e
# Add line:
0 2 * * * /home/user/backup-db.sh
```

---

## Need Help?

- View logs: `docker logs -f textblast-backend`
- Check status: `docker ps`
- API documentation: See GATEWAY_API_DOCUMENTATION.md
- Contact DevOps team

**Your backend is production-ready!** 🎉
