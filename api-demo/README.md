# api-demo

This is a demo single-page app (SPA) client for the CityCatalyst API.

It demonstrates the OAuth 2.0 authorization-code flow with PKCE (S256), refresh tokens, and a bearer-token call to `/api/v0/user/whoami/`. CityCatalyst rewrites that legacy API path to `/api/v1/user/whoami/`, which returns the current user in a `data` object.

## Setup

1. Copy `public/config.js.example` to `public/config.js`.
2. Set the `CC_ORIGIN` property of `public/config.js` to the origin (no trailing slash) of the
   CityCatalyst server you're using. Common values: "http://localhost:3000" (developer workstation),
   "https://citycatalyst.openearth.dev" (dev server), "https://citycatalyst-test.openearth.dev" (test server), "https://citycatalyst.io" (prod server)
3. On the CityCatalyst server, go to the admin panel ("Admin" in the user drop down menu in the top right corner), and then select the "OAuth 2.0 Clients" tab.
4. Click the "Add Client" button. Use whatever you want for the "name" and "description". For the redirect URI, use the origin of the demo server followed by `/`. The demo constructs this URI from the current origin, so serve it at the origin root rather than a sub-path. If you're running it locally, put "http://localhost:2000/", including the trailing slash.
5. Copy the client ID from the OAuth client card after creation into the `CLIENT_ID` property of `public/config.js`. This is a public client; no client secret is configured.
6. (Optional) Deploy the `public` sub-directory to whichever server you want. If you want to run
   it locally, and you have Docker, try this command in the `api-demo` directory, which runs an Nginx Docker image listening on port 2000:

```sh
docker run --rm -it \
  -v "$(pwd)/public":/usr/share/nginx/html:ro \
  -p 2000:80 \
  nginx:alpine
```

## Code

The demo logic is in `public/index.html`. It imports the bundled `public/oauth4webapi.min.js` library for OAuth and API requests, and reads settings from `public/config.js`. Tokens and PKCE state are stored in browser `sessionStorage`; Logout clears that storage. Use HTTPS for a hosted demo; the client only enables insecure OAuth requests when `CC_ORIGIN` has hostname `localhost`.

The bind-mount command above serves your manually created `config.js`. If you instead build the included `Dockerfile`, `entrypoint.sh` generates `config.js` from the container environment variables `CC_ORIGIN` and `CLIENT_ID` at startup. Set both explicitly, with no trailing slash on `CC_ORIGIN` (the Dockerfile default currently includes one).
