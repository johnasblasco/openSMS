# QR Code Pairing Flow - Frontend Integration Guide 📱

Complete guide for implementing device pairing in your frontend.

---

## 🎯 **Who Does What:**

| Component | Role |
|-----------|------|
| **Web Frontend** | Generates and displays QR code on screen |
| **Backend API** | Creates pairing codes, validates exchanges |
| **Android App** | Scans QR code and pairs device |

---

## 🔄 **Complete Pairing Flow:**

```
Customer (Web Dashboard)                    Phone (Android App)
        │                                           │
        ├─ 1. Clicks "Add Device"                   │
        ├─ 2. Calls backend API                     │
        │     POST /api/devices/pairing/generate    │
        ├─ 3. Receives pairing code                 │
        ├─ 4. Generates QR code image               │
        ├─ 5. Displays QR on screen ═══════════════>┤
        │                                           ├─ 6. Opens app
        │                                           ├─ 7. Taps "Scan QR"
        │                                           ├─ 8. Camera scans QR
        │                                           ├─ 9. Extracts data
        │                                           ├─ 10. Calls API
        │                                           │    POST /api/v1/devices/exchange
        │<═════════════════════════════════════════┤
        ├─ 11. Shows "Device Paired!"               ├─ 11. Saves tokens
        ├─ 12. Device appears in list               ├─ 12. Starts polling
```

---

## 📋 **Frontend Implementation:**

### **Step 1: Generate Pairing Code (Web Dashboard)**

**API Endpoint:**
```
POST https://textblast-api.c8nnect.com/api/devices/pairing/generate
```

**Request:**
```typescript
const response = await fetch('https://textblast-api.c8nnect.com/api/devices/pairing/generate', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${userAccessToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    workspaceId: currentWorkspace.id
  })
});

const data = await response.json();
```

**Response (200 OK):**
```json
{
  "message": "Pairing code generated",
  "qrData": {
    "v": 1,
    "code": "AB12CD34",
    "api": "https://textblast-api.c8nnect.com"
  },
  "qrString": "{\"v\":1,\"code\":\"AB12CD34\",\"api\":\"https://textblast-api.c8nnect.com\"}",
  "code": "AB12CD34",
  "expiresAt": "2024-01-20T12:10:00.000Z",
  "expiresIn": 600
}
```

---

### **Step 2: Generate QR Code Image**

**Using React + qrcode.react:**

```bash
npm install qrcode.react
```

```tsx
import QRCode from 'qrcode.react';
import { useState, useEffect } from 'react';

function DevicePairingModal() {
  const [qrData, setQrData] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<Date | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(600);

  const generateQRCode = async () => {
    const response = await fetch('https://textblast-api.c8nnect.com/api/devices/pairing/generate', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${userToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        workspaceId: currentWorkspaceId
      })
    });

    const data = await response.json();
    
    // Use qrString for QR code generation
    setQrData(data.qrString);
    setExpiresAt(new Date(data.expiresAt));
    setTimeLeft(data.expiresIn);
    
    // Start polling for pairing status
    startPolling(data.code);
  };

  // Countdown timer
  useEffect(() => {
    if (timeLeft <= 0) return;

    const timer = setInterval(() => {
      setTimeLeft(prev => prev - 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [timeLeft]);

  return (
    <div className="pairing-modal">
      <h2>Pair New Device</h2>
      
      {qrData ? (
        <>
          {/* QR Code */}
          <div className="qr-container">
            <QRCode 
              value={qrData}
              size={256}
              level="H"
              includeMargin={true}
            />
          </div>

          {/* Instructions */}
          <div className="instructions">
            <h3>Scan this QR code with your phone</h3>
            <ol>
              <li>Open the TextBlast app on your phone</li>
              <li>Tap "Scan QR Code"</li>
              <li>Point your camera at this QR code</li>
            </ol>
          </div>

          {/* Countdown */}
          <div className="countdown">
            <p>Code expires in: {Math.floor(timeLeft / 60)}:{(timeLeft % 60).toString().padStart(2, '0')}</p>
          </div>

          {/* Refresh button */}
          {timeLeft <= 0 && (
            <button onClick={generateQRCode}>
              Generate New Code
            </button>
          )}
        </>
      ) : (
        <button onClick={generateQRCode}>
          Generate QR Code
        </button>
      )}
    </div>
  );
}
```

---

### **Step 3: Poll for Pairing Status**

**API Endpoint:**
```
GET https://textblast-api.c8nnect.com/api/devices/pairing/{code}/status
```

```typescript
const startPolling = (code: string) => {
  const pollInterval = setInterval(async () => {
    try {
      const response = await fetch(
        `https://textblast-api.c8nnect.com/api/devices/pairing/${code}/status`,
        {
          headers: {
            'Authorization': `Bearer ${userToken}`
          }
        }
      );

      const data = await response.json();

      if (data.status === 'paired') {
        clearInterval(pollInterval);
        
        // Show success message
        showSuccessMessage('Device paired successfully!');
        
        // Refresh device list
        fetchDevices();
        
        // Close modal
        closeModal();
      }
    } catch (error) {
      console.error('Polling error:', error);
    }
  }, 2000); // Poll every 2 seconds

  // Stop polling after 10 minutes
  setTimeout(() => {
    clearInterval(pollInterval);
  }, 600000);
};
```

**Status Response:**
```json
{
  "status": "pending",  // or "paired" or "expired"
  "code": "AB12CD34",
  "expiresAt": "2024-01-20T12:10:00.000Z",
  "device": null  // or device info when paired
}
```

When `status === "paired"`:
```json
{
  "status": "paired",
  "code": "AB12CD34",
  "device": {
    "id": "dev_123",
    "name": "Xiaomi M2101K6G",
    "manufacturer": "Xiaomi",
    "model": "M2101K6G",
    "status": "online",
    "pairedAt": "2024-01-20T12:05:00.000Z"
  }
}
```

---

## 📱 **QR Code Data Format:**

The QR code contains this JSON string:

```json
{
  "v": 1,
  "code": "AB12CD34",
  "api": "https://textblast-api.c8nnect.com"
}
```

| Field | Description |
|-------|-------------|
| `v` | Version number (always 1) |
| `code` | 8-character pairing code |
| `api` | Backend API base URL (no `/api/v1` path) |

**Important:** Use `data.qrString` from the API response directly - it's already properly formatted JSON.

---

## 🔒 **Security & Best Practices:**

### **1. Code Expiration**
- ✅ Codes expire after 10 minutes
- ✅ Show countdown timer to user
- ✅ Offer "Generate New Code" button when expired

### **2. One-Time Use**
- ✅ Each code can only be used once
- ✅ After pairing, code is marked as used
- ✅ Can't be reused even if not expired

### **3. Workspace Isolation**
- ✅ Device pairs to specific workspace
- ✅ User must have access to that workspace
- ✅ Device only sees jobs from that workspace

### **4. Status Polling**
- ✅ Poll every 2-3 seconds
- ✅ Stop polling after code expires (10 min)
- ✅ Stop polling once paired
- ✅ Handle errors gracefully

---

## 🎨 **UI/UX Recommendations:**

### **Modal/Page Layout:**
```
┌─────────────────────────────────────┐
│  Pair New Device                    │
├─────────────────────────────────────┤
│                                     │
│        ┌─────────────┐              │
│        │             │              │
│        │  QR CODE    │              │
│        │   IMAGE     │              │
│        │             │              │
│        └─────────────┘              │
│                                     │
│  Scan this with your phone          │
│                                     │
│  1. Open TextBlast app              │
│  2. Tap "Scan QR Code"              │
│  3. Point camera at this code       │
│                                     │
│  Code expires in: 9:45              │
│                                     │
│  [Generate New Code]  [Cancel]      │
│                                     │
└─────────────────────────────────────┘
```

### **Loading States:**
1. **Generating:** "Generating QR code..."
2. **Waiting:** Show QR + "Waiting for device to scan..."
3. **Success:** "Device paired successfully! ✓"
4. **Expired:** "Code expired. Generate a new one."
5. **Error:** "Failed to generate code. Try again."

---

## 🧪 **Testing the Flow:**

### **1. Test Code Generation:**
```bash
curl -X POST https://textblast-api.c8nnect.com/api/devices/pairing/generate \
  -H "Authorization: Bearer YOUR_USER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"workspaceId":"ws_123"}'
```

### **2. Test Status Check:**
```bash
curl https://textblast-api.c8nnect.com/api/devices/pairing/AB12CD34/status \
  -H "Authorization: Bearer YOUR_USER_TOKEN"
```

### **3. Test Device Exchange (Android App would call this):**
```bash
curl -X POST https://textblast-api.c8nnect.com/api/v1/devices/exchange \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: unique-key-123" \
  -d '{
    "pairing_code": "AB12CD34",
    "device": {
      "manufacturer": "Xiaomi",
      "model": "M2101K6G",
      "os_version": "13",
      "app_version": "0.1.0"
    }
  }'
```

---

## 📊 **Complete Example Component:**

```typescript
import { useState, useEffect } from 'react';
import QRCode from 'qrcode.react';
import { useAuth } from './hooks/useAuth';
import { useWorkspace } from './hooks/useWorkspace';

interface PairingData {
  qrString: string;
  code: string;
  expiresAt: string;
  expiresIn: number;
}

export function DevicePairingModal({ onClose, onSuccess }: Props) {
  const { userToken } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const [pairingData, setPairingData] = useState<PairingData | null>(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'waiting' | 'success' | 'expired'>('idle');
  const [error, setError] = useState<string | null>(null);

  // Generate QR code
  const generateQR = async () => {
    setStatus('loading');
    setError(null);

    try {
      const response = await fetch('https://textblast-api.c8nnect.com/api/devices/pairing/generate', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${userToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          workspaceId: currentWorkspace.id
        })
      });

      if (!response.ok) {
        throw new Error('Failed to generate pairing code');
      }

      const data = await response.json();
      setPairingData(data);
      setTimeLeft(data.expiresIn);
      setStatus('waiting');
      
      // Start polling
      startPolling(data.code);
    } catch (err) {
      setError(err.message);
      setStatus('idle');
    }
  };

  // Poll for pairing status
  const startPolling = (code: string) => {
    const pollInterval = setInterval(async () => {
      try {
        const response = await fetch(
          `https://textblast-api.c8nnect.com/api/devices/pairing/${code}/status`,
          {
            headers: {
              'Authorization': `Bearer ${userToken}`
            }
          }
        );

        const data = await response.json();

        if (data.status === 'paired') {
          clearInterval(pollInterval);
          setStatus('success');
          setTimeout(() => {
            onSuccess(data.device);
          }, 2000);
        }
      } catch (error) {
        console.error('Polling error:', error);
      }
    }, 2000);

    // Stop after 10 minutes
    setTimeout(() => clearInterval(pollInterval), 600000);
  };

  // Countdown timer
  useEffect(() => {
    if (timeLeft <= 0) {
      setStatus('expired');
      return;
    }

    const timer = setInterval(() => {
      setTimeLeft(prev => prev - 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [timeLeft]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="modal">
      <div className="modal-content">
        <h2>Pair New Device</h2>

        {status === 'idle' && (
          <div className="centered">
            <button onClick={generateQR} className="btn-primary">
              Generate QR Code
            </button>
          </div>
        )}

        {status === 'loading' && (
          <div className="centered">
            <div className="spinner"></div>
            <p>Generating QR code...</p>
          </div>
        )}

        {status === 'waiting' && pairingData && (
          <div className="qr-display">
            <QRCode 
              value={pairingData.qrString}
              size={256}
              level="H"
              includeMargin={true}
            />
            
            <div className="instructions">
              <h3>Scan this QR code with your phone</h3>
              <ol>
                <li>Open the TextBlast app</li>
                <li>Tap "Scan QR Code"</li>
                <li>Point camera at this code</li>
              </ol>
            </div>

            <div className="countdown">
              <p>Expires in: {formatTime(timeLeft)}</p>
            </div>
          </div>
        )}

        {status === 'success' && (
          <div className="success">
            <div className="checkmark">✓</div>
            <h3>Device Paired Successfully!</h3>
          </div>
        )}

        {status === 'expired' && (
          <div className="expired">
            <p>QR code expired</p>
            <button onClick={generateQR} className="btn-primary">
              Generate New Code
            </button>
          </div>
        )}

        {error && (
          <div className="error">
            <p>{error}</p>
            <button onClick={generateQR}>Try Again</button>
          </div>
        )}

        <button onClick={onClose} className="btn-secondary">
          Cancel
        </button>
      </div>
    </div>
  );
}
```

---

## ✅ **Summary:**

**Web Frontend Responsibilities:**
1. ✅ Call `/api/devices/pairing/generate` to get pairing code
2. ✅ Display QR code using the `qrString` from response
3. ✅ Show countdown timer (10 minutes)
4. ✅ Poll `/api/devices/pairing/{code}/status` for pairing confirmation
5. ✅ Show success message when device pairs
6. ✅ Refresh device list

**Android App Responsibilities:**
1. ✅ Open camera to scan QR code
2. ✅ Extract pairing code and API URL from QR
3. ✅ Call `/api/v1/devices/exchange` to pair
4. ✅ Save JWT tokens
5. ✅ Start polling for jobs

**Backend API (Already Done):**
- ✅ `POST /api/devices/pairing/generate` - Create pairing code
- ✅ `GET /api/devices/pairing/{code}/status` - Check pairing status
- ✅ `POST /api/v1/devices/exchange` - Exchange code for tokens

**Your backend is 100% ready!** The frontend just needs to implement the QR code display! 🎉
