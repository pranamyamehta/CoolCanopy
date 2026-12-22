# Set up Google sign-in

For an existing client, [add the assigned HTTPS origin after deploying](DEPLOY.md#4-authorize-the-exact-live-address). Google requires this change in the client console.

Public data does not require a Google account. Only drive organizers and reviewers sign in. This uses Google Identity Services in the browser, independently of the Earth Engine service account.

## Create the web client

1. Open [Google Cloud Console](https://console.cloud.google.com/) and sign in. Click the project selector at the top. Select your project or click **New project**, enter a name, then click **Create** and select it.
2. Open **☰ → Google Auth Platform → Branding**. If you see **Get started**, click it. For an already configured project, review the existing information before changing anything.
3. Under **App information**, enter **CoolCanopy** and choose your support email. Click **Next**.
4. Under **Audience**, select **External** for public Google accounts. Choose Internal only for a private Workspace deployment. Click **Next**, enter the developer contact email, accept the terms, and click **Create**.
5. Go to **Audience**. If the app is in Testing, choose **Add users** under **Test users**, add the Google emails of the organizer and administrator you will test with, and save.
6. Open **[Clients](https://console.cloud.google.com/auth/clients) → Create client → Web application**. Give the client a recognizable name.
7. Under **Authorized JavaScript origins**, click **Add URI** separately for each origin you use. For local development enter `http://localhost`, `http://localhost:5173` and `http://127.0.0.1:5173`. For hosting, add the exact HTTPS frontend origin. Do not include a path or trailing slash. Use the address shown in the browser, including any nonstandard port.
8. Leave **Authorized redirect URIs** empty. This app uses a popup and JavaScript callback. Click **Create**.
9. Copy the **Client ID** ending in `.apps.googleusercontent.com`. The browser needs only that public ID. Do not put a client secret, service account key or private key in the frontend or send one in chat.

## Configure and verify

1. In the repository root, copy `.env.example` to `.env` only if you do not already have one. Open `.env`.
2. Paste the web client ID after `GOOGLE_CLIENT_ID=`. After `ADMIN_EMAILS=`, enter the verified Google email addresses allowed to approve drives, separated by commas. Leave it blank to grant nobody administrator access. Keep this list on the backend.
3. Keep `DATABASE_URL=` empty for local SQLite. On a hosted backend, set these variables in its environment settings. GitHub Actions secrets are separate.
4. Save the file. Stop any old development process with Ctrl+C, then run `npm run dev` from the repository root. Open [CoolCanopy](http://127.0.0.1:5173).
5. Click **Sign in** or the person icon, then **Sign in with Google**. Choose the test account. The dialog closes after verification. Open **Account** to see **Administrator** for a listed verified email or **Organizer** otherwise. Click **Sign out** before testing another account. This release keeps the credential only in page memory. Reload or sign in again when the Google ID token expires.
6. For public deployment, add the production origin, complete branding and any requested verified domain, privacy policy and terms information. In **Audience**, use **Publish app** when ready and follow Google's verification prompts.

If the dialog says Google sign-in is unavailable, check that the backend was restarted with the client ID. If Google reports an origin mismatch, compare protocol, host and port with step 7 and allow time for propagation. A personal Google account needs an External audience. Keep data access limited to basic sign-in. No Earth Engine or Drive permissions are needed for users.

## Check drive access

1. Under **Drives → Register a drive**, choose the ward, enter the plan and review the public details. A site boundary is optional and stays private. Use a real drive for a live submission.
2. **My drives** shows the organizer’s pending and approved records. Only the owner can change status or record survival. Enter the actual date and count when marking a drive planted. Planted and cancelled are final.
3. Listed administrators can open **Drives → Approvals** and confirm a reviewed drive. Approval publishes the drive and adds it to the ward marker. Selecting the marker opens the ward’s community reports.
4. After planting, record dated checks of original trees. A full check shows the survival rate. Partial checks show the inspected and living counts.

For local automated checks, run `npm test`. The frontend tests simulate Google Identity Services, and backend tests use temporary databases and test identities. The application has no test login option.
