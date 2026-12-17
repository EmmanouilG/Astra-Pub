# Astra-Pub front end

Next.js (React) client of Astra-Pub: one page per pipeline step, plus the
playbook, the step registry (`app/lib/stepRegistry.js`) and the project store
(`app/lib/researchStore.js`, kept in the browser's localStorage).

It talks to the Python back end (`../api.py`). The address is set by
`NEXT_PUBLIC_API_URL`; without it the client uses `http://localhost:8000`.

```
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm run lint     # ESLint
```

Start the back end first (`python api.py` in the folder above).
