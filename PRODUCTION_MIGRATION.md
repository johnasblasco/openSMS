# Production Database Migration Guide 🗄️

## Issue:
Backend returning 500 errors because database is missing new columns.

---

## 🔧 **Quick Fix - Run Migration in Coolify**

### **Option 1: Run via Coolify Terminal (Easiest)**

1. **Go to:** https://coolify.c8nnect.com
2. **Select:** TextBlast Backend resource
3. **Click:** Terminal tab
4. **Run this command:**
   ```bash
   npm run db:push
   ```

This will apply all missing migrations to production database.

---

### **Option 2: Manual SQL (If npm command fails)**

If the npm command doesn't work, run this SQL directly on your Neon database:

1. **Go to:** https://console.neon.tech/
2. **Select:** Your TextBlast database
3. **Open:** SQL Editor
4. **Run this SQL:**

```sql
-- Migration 0002: Add Gateway API fields
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "queue_status" jsonb DEFAULT '{}'::jsonb;
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "device_timezone" varchar(50);
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "consecutive_failures" integer DEFAULT 0;
```

---

### **Option 3: Run from Local with Production DATABASE_URL**

If you have access to the production `DATABASE_URL`:

```bash
# Export production DATABASE_URL
$env:DATABASE_URL="postgresql://user:pass@host:5432/db?sslmode=require"

# Run migration
npm run db:push
```

---

## ✅ **Verify Migration**

After running migration, check the columns exist:

```sql
-- Check devices table
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'devices' 
AND column_name IN ('queue_status', 'device_timezone');

-- Check sim_limits table
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'sim_limits' 
AND column_name = 'consecutive_failures';
```

Should return:
```
queue_status       | jsonb
device_timezone    | character varying
consecutive_failures | integer
```

---

## 🧪 **Test After Migration**

1. **Refresh frontend:** https://textblast.c8nnect.com
2. **Should see:** Dashboard loads without errors
3. **Check console:** No more 500 errors

---

## 📋 **All Migrations**

The production database should have:

### Migration 0001:
- ✅ All base tables (users, workspaces, devices, etc.)

### Migration 0002 (Missing - needs to run):
- ❌ devices.queue_status
- ❌ devices.device_timezone  
- ❌ sim_limits.consecutive_failures

---

## 🚨 **Important Notes:**

1. **Backup first:** Neon has automatic backups, but verify
2. **Zero downtime:** These are ADD COLUMN operations (safe)
3. **Default values:** All new columns have defaults (won't break existing data)
4. **Run once:** Safe to run multiple times (uses IF NOT EXISTS)

---

## 🎯 **Quick Summary:**

**The Fix:**
```bash
# In Coolify Terminal:
npm run db:push
```

**Or in Neon SQL Editor:**
```sql
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "queue_status" jsonb DEFAULT '{}'::jsonb;
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "device_timezone" varchar(50);
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "consecutive_failures" integer DEFAULT 0;
```

**Then:** Refresh frontend → Should work! ✅
