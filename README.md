# Stockroom issues

Web page for the Rice Chemistry Stockroom's issue workflow. It runs on GitHub Pages and holds **no data**:
after sign-in, it starts jobs in, and reads data from, a private repo.

- Site: https://cb156rice.github.io/stockroom/
- Sign-in: Google (rice.edu accounts that the private key Sheet is shared with), or a GitHub key.

```
npm install
npm run dev      # http://localhost:5173/stockroom/
npm test
npm run build
```

Every push to `main` deploys through `.github/workflows/deploy.yml`.

**This repo is public.** Never commit data (rosters, forms, workbooks), tokens, or keys here.
