# Dental deployment setup

A clinic pairs its Android gateway from **Messages → Connect phone** in the dental app. The OpenSMS dashboard remains available for independent clients.

## Configure the deployment

1. Migrate OpenSMS through `0022_dental_connections` and the dental backend through `018_branch_sms`. Build and deploy both APIs and the dental frontend.
2. Generate a random server secret and its SHA-256 digest. Run this in a private administrator terminal. Store the original secret in the dental backend’s Coolify environment as `OPENSMS_SERVICE_KEY`. Set `OPENSMS_URL` to the HTTPS origin of OpenSMS.
   
   ```sh
   node -e "const c=require('node:crypto'),k=c.randomBytes(32).toString('base64url'); console.log(k,c.createHash('sha256').update(k).digest('hex'))"
   ```
3. On OpenSMS set `API_BASE_URL` to its public HTTPS origin and `DENTAL_SERVICES` to JSON of this form. Use a dedicated existing OpenSMS owner UUID and the actual dental branch IDs. OpenSMS creates a workspace when a branch first pairs.
   
   ```json
   {"<sha256 digest>":{"deployment":"production-dental","ownerId":"<OpenSMS owner UUID>","branches":["<dental branch UUID>"]}}
   ```
4. Restart the services. An admin can connect a line. To grant a branch dentist access, an authenticated clinic admin can call `PUT /api/v1/branches/{branchId}/messages/managers/{dentistUserId}` on the dental backend with the session CSRF header and `{"enabled":true}`. Use false to remove that grant.

Store the deployment credential securely. The dental backend uses a derived key to encrypt line credentials at rest. Changing the deployment secret requires re-encrypting stored keys or re-pairing affected branches. Keep the secret and database backups available for recovery.

## Check a clinic line

Open Messages in the active dental branch. Scan the QR in the Android gateway app within ten minutes and grant SMS permissions. With one eligible SIM the dental app completes pairing automatically. If two are eligible, select the dedicated clinic SIM by slot and carrier. A replacement takes over only at completion.

Send an ordinary SMS to the clinic SIM from a test patient number, close the dental browser, and reopen Messages. Select the patient to see the thread. A number with no unique patient match appears in the managers’ unmatched list. Send a reply and verify its originating number on the receiving phone. Send a separate text to the other SIM and confirm it stays out of Dental Messages. A missing SIM slot is reported without disclosing the message content.

The dental server polls in the background. Reply status depends on Android and carrier receipts. Disconnecting revokes the line key. Reconnecting establishes a fresh inbox position.
