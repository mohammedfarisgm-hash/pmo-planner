# Verifying Docker (never done yet)

`Dockerfile` and `docker-compose.yml` have **never been run**: the machine this project was built on has no Docker and no
admin rights. They are valid configuration and the migrations step (`scripts/docker-entrypoint.sh`) was fixed on paper, but
nothing has proven that the image builds, starts, migrates a fresh database and serves the app.

`scripts/verify-docker.sh` does that proof, on any machine that has Docker (Docker Desktop on Windows/Mac, Docker Engine on
Linux), with a Bash shell (Git Bash on Windows):

```bash
bash scripts/verify-docker.sh
```

What it does, in order (each line prints PASS or FAIL):

1. builds the image;
2. starts PostgreSQL and the app on a **fresh volume**, under its own compose project name (`pmo-verify`) and with throw-away
   secrets, so it cannot touch the data of a normal `docker compose up`;
3. waits for `/login` to answer 200 (and prints the app's log if it does not);
4. counts the migrations in `prisma/migrations` and checks that the same number are recorded as applied in the database;
5. checks the sign-in page text and `/api/auth/session`;
6. checks that the Arabic PDF font is inside the image (the build must carry `assets/fonts` along, see `next.config.ts`);
7. checks the Arabic sign-in page (`pmo_locale=ar`) is right to left;
8. checks that no test-only switch banner is shown;
9. tears everything down, including the volumes of this check (`KEEP=1` leaves it running at http://localhost:3000).

Exit codes: 0 all checks passed; 1 a check failed; 2 it could not start (no Docker, or port 3000/5432 in use: stop
`npm run dev` and `npm run db:local` first).

## Known things to watch for

- The compose file passes `AUTH_SECRET` and `ENCRYPTION_KEY` through from your environment; if they are empty the app
  refuses to start. The script generates its own; for a real deployment set them yourself (see `.env.example`).
- `AUTH_URL` is `http://localhost:3000` in the compose file; behind another host name it must be changed.
- The database password in the compose file is the development one. Change it before any real use.
- The Ollama service only starts with `docker compose --profile ollama up`.

If a check fails, the first thing to read is the log it prints; then `docs/PROGRESS.md` ("Known bugs", the Docker entry), and
record what you found there.
