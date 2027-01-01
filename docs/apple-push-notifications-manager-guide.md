# Apple Push Notifications Setup (Non-Technical Guide)

This guide explains what is needed to make iPhone notifications work, and where to get each item. It is written for a non-technical manager.

## What we need

To send notifications to iPhones, Apple requires our app to have permission to use Apple’s notification service (APNs).

We need **4 things** from our Apple Developer account:

1. **Apple Team ID**  
   This identifies our company’s Apple Developer account.

2. **App Bundle ID**  
   This is the app’s unique Apple ID/name in the Apple system (for example: `com.simplymark.diasporansync`).

3. **APNs Key ID**  
   This is the ID of the special Apple notification key we create.

4. **APNs Key file (.p8 file)**  
   This is the actual notification key file Apple gives us.  
   It can only be downloaded once, so it must be stored safely.

We also need one setting choice:

5. **Production or Test mode**
   - **Test/Sandbox** = for development builds
   - **Production** = for TestFlight/App Store/live app

## Where to find each item

### 1) Apple Team ID
**Where:** Apple Developer account  
**Path:** Apple Developer website → sign in → Account / Membership details → **Team ID**

**Who can usually get this:** the Apple Developer account owner or an admin.

### 2) App Bundle ID
**Where:** Apple Developer account or the app’s Apple setup  
**Path:** Apple Developer website → Certificates, Identifiers & Profiles → **Identifiers** → select the app → **Bundle ID**

**Who can usually get this:** Apple Developer admin, or the mobile app developer.

### 3) APNs Key ID and .p8 key file
**Where:** Apple Developer account  
**Path:** Apple Developer website → Certificates, Identifiers & Profiles → **Keys** → click **+** (add a new key)

**Steps:**
1. Give the key a clear name (example: “Diaspora Sync iPhone Notifications”).
2. Turn on **Apple Push Notifications service (APNs)**.
3. Continue and register the key.
4. Copy the **Key ID** (this is item #3).
5. Download the **.p8 key file** (this is item #4).

**Important:**
- The `.p8` file can be downloaded **only once**.
- Save it in a secure place (password manager/secure company vault).
- Do not share it in chat, email, or screenshots.

**Who can usually get this:** Apple Developer account owner/admin.

## What to send to the technical team

Send these details securely (not by public chat):

- Apple Team ID
- App Bundle ID
- APNs Key ID
- The `.p8` key file (secure file transfer)
- Whether this is for **Test** or **Production**

## Simple checklist

- [ ] Team ID found
- [ ] App Bundle ID confirmed
- [ ] APNs key created in Apple Developer
- [ ] Key ID copied
- [ ] `.p8` file downloaded and stored securely
- [ ] Technical team told if it is Test or Production
- [ ] Technical team confirmed notifications are working on an iPhone

## Important note

We already have some Apple login keys, but **Apple login keys are not the same as iPhone notification setup**.  
For notifications to work, the notification key and the details listed above must be added to the server setup.