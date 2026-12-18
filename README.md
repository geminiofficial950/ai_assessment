# Stella Assessment Manager

Assessment portal for CHC33021 Certificate III in Individual Support (Ageing and Disability), RTO 41290.
Next.js 16 and MongoDB.

## Setup

1. `npm install`
2. Create `.env` in the project folder:

   | Variable | Required | Purpose |
   |---|---|---|
   | `MONGODB_URI` | Yes | MongoDB connection string, including the database name |
   | `SETTINGS_SECRET` | Yes | Random string of 32+ characters. Encrypts the AI API keys saved in Settings. Keep it secret and do not change it, or saved keys become unreadable |
   | `OPENROUTER_API_KEY` | No | Default AI key (OpenRouter free models) until a model is chosen in Settings |
   | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | No | Optional fallbacks; keys can be saved in Settings instead |
   | `RENDER_SERVICE_URL` | No | Gotenberg URL for rendered document comparison |
   | `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_DRIVE_FOLDER_ID` | No | Sync approved records to Google Drive |

   Generate a `SETTINGS_SECRET` with:
   `node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"`

3. Create the single administrator (there is no sign-up page):
   `npm run create-admin -- <username> "<Full name>"`
   The password is printed once. To reset it: `npm run create-admin -- <username> --reset-password`
4. `npm run dev` and open http://localhost:3000

The administrator creates trainer, student and quality reviewer accounts in the portal, and chooses
the AI provider and model under **Settings**.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Unit and integration tests |
| `npm run lint` | Lint |
| `npm run backup -- <file.json>` | Back up workspace, users and files |
| `npm run restore -- <file.json>` | Restore a backup |
