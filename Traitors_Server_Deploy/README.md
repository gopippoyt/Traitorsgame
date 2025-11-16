# Traitors - Server + Client (Ready for Deploy)
Instructions:
1. Install dependencies:
   npm install
2. Start server:
   npm start
   The server serves the client from /client on port 3000 (or PORT env).
3. Deploy:
   - Deploy the repository to Render, Railway or another Node hosting.
   - Render: create a new Web Service, point to repo, build command `npm install`, start command `npm start`.
4. Access:
   - Open https://<your-deploy-url>/ or https://<your-deploy-url>/client/index.html

Notes:
- This is a simple implementation with in-memory lobbies. For production, add persistent storage (Redis).
- The server uses Socket.IO for realtime sync.
