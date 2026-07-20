// The backend runs as a separate deployed service (see api.py). Locally it's
// http://localhost:8000; in production NEXT_PUBLIC_API_URL must point at the
// deployed backend (e.g. Railway), since "localhost" on the visitor's machine
// wouldn't reach it.
export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'
