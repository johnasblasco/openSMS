# Coolify Auto-Deployment Setup 🚀

Complete guide for deploying TextBlast Backend to Coolify with automatic GitHub integration.

---

## 📋 Prerequisites

- ✅ Coolify instance running
- ✅ Coolify API token: `2|aK46UpVfY3SrFtPfHIdlmQLfPR8sni7VQW6twoXKabf9ed1f`
- ✅ GitHub repository: `c8nnect-dev/Textblast-Backend`
- ✅ Domain configured: `textblast-api.c8nnect.com`

---

## 🎯 Step 1: Configure Coolify Project

### 1.1 Create New Resource in Coolify

1. Log in to your Coolify dashboard
2. Go to **Projects** → **New Resource**
3. Select **Public Repository**
4. Enter repository URL: `https://github.com/c8nnect-dev/Textblast-Backend`
5. Select branch: `main`
6. Choose build pack: **Dockerfile** (auto-detected)

### 1.2 Configure Build Settings

**Build Settings:**
- Build command: `(auto-detected from Dockerfile)`
- Dockerfile location: `./Dockerfile`
- Build context: `.`
- Port: `5000`

**Deployment Settings:**
- Deployment type: **Rolling** (zero-downtime)
- Health check: `/health`
- Health check timeout: `30s`

### 1.3 Set Environment Variables

Add these in Coolify → Resource → Environment:

```env
# Server Configuration
PORT=5000
NODE_ENV=production
API_BASE_URL=https://textblast-api.c8nnect.com

# Database (from your Neon dashboard)
DATABASE_URL=postgresql://username:password@ep-xxx.region.aws.neon.tech:5432/textblast_prod?sslmode=require

# JWT Secret (generate with: node -e "console.log(require('crypto').randomBytes(64).toString('hex'))")
JWT_SECRET=<YOUR_64_CHAR_SECRET>

# CORS (your frontend domains)
CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph

# Logging
LOG_LEVEL=info
```

### 1.4 Configure Domain

1. In Coolify → Resource → Domains
2. Add domain: `textblast-api.c8nnect.com`
3. Enable **SSL/TLS** (Let's Encrypt)
4. Enable **Force HTTPS**

---

## 🔗 Step 2: Get Coolify Webhook URL

### 2.1 Enable Webhook in Coolify

1. Go to your resource in Coolify
2. Navigate to **Webhooks** tab
3. Click **Generate Webhook URL**
4. Copy the webhook URL (should look like):
   ```
   https://your-coolify-instance.com/api/v1/deploy/webhooks/<resource-uuid>
   ```

---

## 🔐 Step 3: Add GitHub Secrets

### 3.1 Add Secrets to GitHub Repository

1. Go to: https://github.com/c8nnect-dev/Textblast-Backend/settings/secrets/actions
2. Click **New repository secret**

**Add these secrets:**

#### Secret 1: `COOLIFY_TOKEN`
- Name: `COOLIFY_TOKEN`
- Value: `2|aK46UpVfY3SrFtPfHIdlmQLfPR8sni7VQW6twoXKabf9ed1f`

#### Secret 2: `COOLIFY_WEBHOOK_URL`
- Name: `COOLIFY_WEBHOOK_URL`
- Value: `https://your-coolify-instance.com/api/v1/deploy/webhooks/<resource-uuid>`
  (Get this from Coolify → Webhooks tab)

---

## ✅ Step 4: Enable Auto-Deployment

The workflow `.github/workflows/deploy-coolify.yml` is already in the repository.

### How It Works:

1. **Trigger:** Runs on every push to `main` branch
2. **Action:** Calls Coolify webhook with your API token
3. **Coolify:** Pulls latest code, builds Docker image, deploys
4. **Result:** Zero-downtime deployment to `https://textblast-api.c8nnect.com`

### Manual Trigger (Optional):

You can also trigger deployment manually:
1. Go to: https://github.com/c8nnect-dev/Textblast-Backend/actions
2. Select **Deploy to Coolify** workflow
3. Click **Run workflow** → **Run workflow**

---

## 🧪 Step 5: Test the Deployment

### 5.1 Push to Main Branch

```bash
# Make a small change (e.g., add a comment)
git add .
git commit -m "test: Trigger Coolify deployment"
git push origin main
```

### 5.2 Watch GitHub Actions

1. Go to: https://github.com/c8nnect-dev/Textblast-Backend/actions
2. Watch the **Deploy to Coolify** workflow run
3. Should see: ✅ Deployment triggered successfully!

### 5.3 Watch Coolify Dashboard

1. Log in to Coolify
2. Go to your resource
3. Watch the **Deployments** tab
4. You'll see: Building → Deploying → Running

### 5.4 Test the API

```bash
# Health check
curl https://textblast-api.c8nnect.com/health

# Expected response:
# {"status":"ok","timestamp":"2024-01-20T..."}

# Test Gateway API
curl https://textblast-api.c8nnect.com/api/v1/devices/me
# Should return 401 (unauthorized) - this is correct without token
```

---

## 🔄 Deployment Flow

```
┌─────────────────┐
│  Developer      │
│  git push main  │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ GitHub Actions  │
│ Deploy workflow │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Coolify Webhook │
│ Trigger build   │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Coolify Server  │
│ 1. Pull code    │
│ 2. Build Docker │
│ 3. Deploy       │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Production Live │
│ textblast-api.  │
│ c8nnect.com     │
└─────────────────┘
```

---

## 📊 Monitoring Deployments

### In GitHub:
- Go to **Actions** tab
- See deployment status and logs
- Get deployment summary

### In Coolify:
- Dashboard shows current status
- **Deployments** tab shows history
- **Logs** tab shows runtime logs
- **Metrics** shows CPU/Memory usage

### Check Logs:
```bash
# In Coolify dashboard:
Resource → Logs → Application Logs

# Or via API:
curl -H "Authorization: Bearer YOUR_TOKEN" \
  https://your-coolify-instance.com/api/v1/resources/{id}/logs
```

---

## 🛠️ Troubleshooting

### Issue 1: "COOLIFY_WEBHOOK_URL secret is not set"

**Solution:**
1. Get webhook URL from Coolify → Resource → Webhooks
2. Add it to GitHub → Settings → Secrets → Actions
3. Re-run workflow

### Issue 2: Deployment triggers but fails

**Check:**
1. Coolify → Resource → Deployments → View logs
2. Look for build errors
3. Common causes:
   - Missing environment variables
   - Database connection failed
   - Docker build errors

### Issue 3: 502 Bad Gateway after deployment

**Check:**
1. Container is running: Coolify → Resource → Status
2. Health check passing: Coolify → Resource → Health
3. Port is correct: Should be 5000
4. Logs: Coolify → Resource → Logs

### Issue 4: SSL certificate error

**Solution:**
1. Coolify → Resource → Domains
2. Click **Generate Certificate**
3. Wait 1-2 minutes for Let's Encrypt
4. Should show: ✅ SSL Active

---

## 🔐 Security Best Practices

### 1. Rotate API Token Regularly
```bash
# In Coolify:
Settings → API Tokens → Revoke old token → Create new token

# Update GitHub secret:
GitHub → Settings → Secrets → COOLIFY_TOKEN → Update
```

### 2. Use Strong JWT Secret
```bash
# Generate new secret:
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"

# Update in Coolify:
Resource → Environment → JWT_SECRET → Update → Redeploy
```

### 3. Restrict CORS Origins
```env
# Only allow your actual frontend domains
CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph
```

### 4. Enable Rate Limiting
```env
# Add to environment variables:
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=100
```

---

## 📦 Database Migrations

### Automatic Migration on Deploy:

Add to Dockerfile (before CMD):
```dockerfile
# Run migrations
RUN npm run db:push
```

### Manual Migration:

```bash
# In Coolify dashboard:
Resource → Terminal → Execute command:
npm run db:push
```

---

## 🚀 Deployment Strategies

### Current Setup: Rolling Deployment
- Zero-downtime
- Gradual traffic shift
- Automatic rollback on failure

### Alternative: Blue-Green (Manual)
1. Deploy to new resource
2. Test on temporary URL
3. Switch domain to new resource
4. Keep old resource as backup

---

## 📊 Performance Optimization

### 1. Enable Docker Build Cache
Already configured in workflow:
```yaml
cache-from: type=gha
cache-to: type=gha,mode=max
```

### 2. Resource Limits in Coolify
Set in: Resource → Resources
- CPU: 2 cores
- Memory: 2GB
- Swap: 1GB

### 3. Health Check Configuration
```yaml
health_check:
  path: /health
  interval: 30s
  timeout: 10s
  retries: 3
```

---

## 📝 Deployment Checklist

Before first deployment:
- [ ] Coolify resource created
- [ ] Domain configured with SSL
- [ ] All environment variables set
- [ ] Database created and accessible
- [ ] GitHub secrets added (COOLIFY_TOKEN, COOLIFY_WEBHOOK_URL)
- [ ] Workflow file committed

After first deployment:
- [ ] Health check passing
- [ ] SSL certificate active
- [ ] API endpoints responding
- [ ] Database migrations completed
- [ ] Logs show no errors

---

## 🎯 Next Steps

1. **Test deployment:** Push a small change to main
2. **Monitor logs:** Watch Coolify deployment logs
3. **Verify API:** Test all Gateway API endpoints
4. **Setup monitoring:** Enable alerts in Coolify
5. **Document:** Share this guide with your team

---

## 📞 Support

### Coolify Documentation:
- https://coolify.io/docs

### GitHub Actions:
- https://docs.github.com/en/actions

### Need Help?
- Coolify Discord: https://discord.gg/coolify
- Check deployment logs in both GitHub Actions and Coolify
- Review DEPLOYMENT_STEPS.md for manual deployment

---

## ✅ Summary

**What you have:**
- ✅ Auto-deployment on every push to main
- ✅ Zero-downtime deployments via Coolify
- ✅ SSL/TLS with automatic renewal
- ✅ Health checks and monitoring
- ✅ Environment variable management
- ✅ Docker build optimization

**Production URL:**
🌐 https://textblast-api.c8nnect.com

**Your deployments are now fully automated!** 🎉

Push to main → GitHub Actions triggers → Coolify deploys → Live in minutes!
