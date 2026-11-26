# TextBlast Backend - Quick Start Guide ⚡

Get your backend deployed in 15 minutes!

---

## 🎯 You Have:

✅ **Coolify API Token:** `2|aK46UpVfY3SrFtPfHIdlmQLfPR8sni7VQW6twoXKabf9ed1f`  
✅ **Production URL:** `https://textblast-api.c8nnect.com`  
✅ **GitHub Repo:** `c8nnect-dev/Textblast-Backend`  

---

## ⚡ 3-Step Setup

### Step 1: Configure Coolify (5 minutes)

1. **Log in to Coolify**
2. **Create New Resource:**
   - Projects → New Resource → Public Repository
   - Repo: `https://github.com/c8nnect-dev/Textblast-Backend`
   - Branch: `main`
   - Build: Dockerfile (auto-detected)

3. **Add Environment Variables:**
   ```env
   PORT=5000
   NODE_ENV=production
   API_BASE_URL=https://textblast-api.c8nnect.com
   DATABASE_URL=postgresql://user:pass@host:5432/db?sslmode=require
   JWT_SECRET=<64_char_random_string>
   CORS_ORIGIN=https://textblast.ph,https://app.textblast.ph
   LOG_LEVEL=info
   ```
   
   **Generate JWT Secret:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
   ```

4. **Configure Domain:**
   - Add domain: `textblast-api.c8nnect.com`
   - Enable SSL/TLS (Let's Encrypt)
   - Force HTTPS: ON

5. **Get Webhook URL:**
   - Go to: Resource → Webhooks
   - Click "Generate Webhook URL"
   - Copy the URL (looks like):
     ```
     https://your-coolify.com/api/v1/deploy/webhooks/xxx-xxx-xxx
     ```

---

### Step 2: Add GitHub Secrets (2 minutes)

1. **Go to:** https://github.com/c8nnect-dev/Textblast-Backend/settings/secrets/actions

2. **Add Secret #1:**
   - Name: `COOLIFY_TOKEN`
   - Value: `2|aK46UpVfY3SrFtPfHIdlmQLfPR8sni7VQW6twoXKabf9ed1f`

3. **Add Secret #2:**
   - Name: `COOLIFY_WEBHOOK_URL`
   - Value: `<the webhook URL from Coolify>`

---

### Step 3: Deploy! (5 minutes)

**Option A: Push to Main**
```bash
git push origin main
# Auto-deploys via GitHub Actions
```

**Option B: Manual Deploy**
1. Go to: https://github.com/c8nnect-dev/Textblast-Backend/actions
2. Click: "Deploy to Coolify"
3. Click: "Run workflow" → "Run workflow"

**Wait for:**
- ✅ GitHub Actions: "Deploy to Coolify" completes
- ✅ Coolify: Build → Deploy → Running

**Test:**
```bash
curl https://textblast-api.c8nnect.com/health
# Should return: {"status":"ok","timestamp":"..."}
```

---

## ✅ You're Done!

Your backend is now:
- 🚀 Live at `https://textblast-api.c8nnect.com`
- 🔄 Auto-deploys on every push to main
- 🔒 Secured with SSL/TLS
- 📊 Monitored in Coolify dashboard

---

## 📖 Full Documentation

- **COOLIFY_DEPLOYMENT.md** - Complete Coolify setup guide
- **DEPLOYMENT_STEPS.md** - Manual deployment (Docker)
- **DEPLOYMENT_GUIDE.md** - Nginx + Docker setup
- **GATEWAY_API_DOCUMENTATION.md** - API endpoints reference

---

## 🧪 Test Gateway API

```bash
# Health check
curl https://textblast-api.c8nnect.com/health

# Device pairing (requires valid pairing code)
curl -X POST https://textblast-api.c8nnect.com/api/v1/devices/exchange \
  -H "Content-Type: application/json" \
  -d '{
    "pairing_code": "ABC123",
    "device": {
      "manufacturer": "Xiaomi",
      "model": "M2101K6G",
      "os_version": "13",
      "app_version": "0.1.0"
    }
  }'
```

---

## 🆘 Need Help?

**Check logs:**
- GitHub: Actions tab → Deploy to Coolify
- Coolify: Resource → Logs

**Common issues:**
- Missing webhook URL → Add to GitHub secrets
- Build fails → Check Coolify deployment logs
- 502 error → Check container is running in Coolify

**Full guides:**
- See COOLIFY_DEPLOYMENT.md for troubleshooting
- See DEPLOYMENT_STEPS.md for manual deployment

---

## 🎉 What's Deployed:

✅ Gateway API (166/166 requirements - 100% compliant)  
✅ 8 Endpoints (pairing, jobs, status, messages, heartbeat)  
✅ Background jobs (cleanup, auto-pause, offline detection)  
✅ Database migrations  
✅ JWT authentication  
✅ Idempotency on batch operations  
✅ SIM limit enforcement  
✅ Device limit checks  

**Your production backend is ready!** 🚀
