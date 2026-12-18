# Musabe Control Center (MCC)

Developer-only console for Musabe Schools. Separate from the school app (`../frontend`, `../backend`).

- Web: http://localhost:5192 (`npm run dev`, strict port, see `../../PROFF-STANDARDS.md`)
- Planned address: control.musabe.com
- Today it reads only the public health check (`/api/health` on the Musabe API, port 4310).
  Every other module waits for a secure developer-only API, to be added to the backend after the owner agrees.

## Modules

1. Application health and uptime
2. Backend and server
3. PostgreSQL
4. User activity and sessions
5. Logs and errors
6. API monitoring
7. Security and audit
8. Git and deployments
9. Alerts and notifications
10. Guide book comments (table `guide_comments`)
