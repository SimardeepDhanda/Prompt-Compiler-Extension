# Prompt Compiler - Local Server

Setup

1. cd server
2. npm install
3. Copy `.env.example` to `.env` and set `CEREBRAS_API_KEY`
4. npm start

Test

```bash
curl -X POST http://localhost:8787/compile -H "Content-Type: application/json" -d '{"text":"short"}'
```

The server will return validation errors for invalid input. If `CEREBRAS_API_KEY` is not set, the server returns 500 with instructions.
