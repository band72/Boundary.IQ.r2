# Boundary.IQ Scripts

This directory houses project launcher and standalone orchestration scripts.

## Contents

- **`start.sh`**: Project launcher that boots both the Node.js API server (port 5050) and Vite dev client (port 5174). Can also be invoked from the repository root via `bash start.sh`.
- **`start-api.bat`**: Windows batch launcher for the API server.
- **`start-client.bat`**: Windows batch launcher for the Vite web client.
- **`agent.py`**: Standalone experimental Python agent using the Google Antigravity (AGY) SDK for high-level LLM orchestration.
- **`requirements.txt`**: Python dependencies for `agent.py`.

For server-internal batch processing, DB queries, and headless test runners, see [`server/scripts/`](../server/scripts).
`server/scripts/` and this folder serve distinct purposes (server-internal dev tooling vs. project launchers).
